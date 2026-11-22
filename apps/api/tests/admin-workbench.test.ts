import {afterAll,beforeAll,describe,expect,it} from 'vitest';
import {randomBytes,randomUUID} from 'node:crypto';
import {recordRoleGrant} from '@lumi/database';
import {ADMIN_WORKBENCH_QUEUES} from '@lumi/contracts';
import {createAuthDatabase} from '../src/identity/auth-database.js';
import type {AuthDatabase} from '../src/identity/auth-types.js';
import type {AdminSettings} from '../src/admin/admin-config.js';
import {AdminAuthService,provisionAdmin} from '../src/admin/admin-service.js';
import {AdminWorkbenchModule} from '../src/admin/admin-workbench.js';
import {createApiApplication} from '../src/application.js';

const settings:AdminSettings={enabled:true,origin:'http://127.0.0.1:5174',namespace:'local',secureCookie:false,sessionKey:randomBytes(32),signingKey:randomBytes(32)};
let db:AuthDatabase,auth:AdminAuthService,app:Awaited<ReturnType<typeof createApiApplication>>;
let operator:Admin,editor:Admin,superAdmin:Admin,moderator:Admin;
type Admin={login:string;cookie:string;id:string;userId:string};
async function makeAdmin(role:'OPERATOR'|'SUPER_ADMIN'|'DATA_EDITOR'|'BOARD_MODERATOR'):Promise<Admin>{
 const userId=randomUUID(),login='workbench-'+userId.slice(0,8),boardId=role==='BOARD_MODERATOR'?randomUUID():null;
 await db.query('INSERT INTO users(id) VALUES($1)',[userId]);
 if(boardId)await db.query('INSERT INTO boards(id,slug,name) VALUES($1,$2,$3)',[boardId,'workbench-'+boardId.slice(0,8),'测试板块']);
 await recordRoleGrant(db,{userId,grantedById:userId,roleCode:role,scope:boardId?'BOARD':'GLOBAL',boardId,grantReason:'隔离测试'});
 const admin=await provisionAdmin(db,{userId,loginName:login,password:'TestEvents#2026Pass',reason:'隔离测试'});
 const session=await auth.login({loginName:login,password:'TestEvents#2026Pass'},'127.0.0.1','test');
 return {id:admin.id,userId,login,cookie:'lumi_admin_session='+session.credential};
}
const read=(who:Admin,expected=who.login)=>app.inject({method:'GET',url:'/api/admin/v1/workbench',headers:{cookie:who.cookie,'x-expected-admin':expected}});
beforeAll(async()=>{
 const url=process.env.LUMI_RECRUITMENT_TEST_DATABASE_URL;
 if(url){const parsed=new URL(url);if(!['127.0.0.1','localhost','[::1]'].includes(parsed.hostname)||parsed.pathname!=='/lumi_s6_test')throw Error('需使用本机独立测试库');}
 db=url?await createAuthDatabase({driver:'postgres',url,environment:'test'}):await createAuthDatabase({driver:'pglite',environment:'test'});
 auth=new AdminAuthService(db,settings);
 app=await createApiApplication(AdminWorkbenchModule.configure(auth,ADMIN_WORKBENCH_QUEUES),undefined,'api/admin/v1');
 operator=await makeAdmin('OPERATOR');editor=await makeAdmin('DATA_EDITOR');superAdmin=await makeAdmin('SUPER_ADMIN');moderator=await makeAdmin('BOARD_MODERATOR');
},120000);
afterAll(async()=>{await app?.close();await db?.close();});

describe('后台工作台',()=>{
 it('校验会话、预期账号及全局角色，按角色限制可见队列',async()=>{
  expect((await app.inject({method:'GET',url:'/api/admin/v1/workbench',headers:{'x-expected-admin':operator.login}})).statusCode).toBe(401);
  expect((await read(operator,editor.login)).statusCode).toBe(412);
  expect((await read(moderator)).statusCode).toBe(403);
  const op=await read(operator),ed=await read(editor),all=await read(superAdmin);
  expect(op.statusCode).toBe(200);expect(ed.statusCode).toBe(200);expect(all.statusCode).toBe(200);
  expect(op.headers['cache-control']).toContain('no-store');
  const a=op.json().data,b=ed.json().data,c=all.json().data;
  expect(a.counts).toHaveProperty('postReviews');expect(a.counts).toHaveProperty('profileReviews');
  expect(a.counts).not.toHaveProperty('catalogReviews');expect(a.counts).not.toHaveProperty('catalogCorrections');
  expect(b.counts).toHaveProperty('profileReviews');expect(b.counts).toHaveProperty('catalogReviews');
  expect(b.counts).not.toHaveProperty('postReviews');expect(b.counts).not.toHaveProperty('endedEvents');
  expect(Object.keys(c.counts).sort()).toEqual([...ADMIN_WORKBENCH_QUEUES].sort());
  expect(Object.keys(c).sort()).toEqual(['capturedAt','counts']);
  expect(Number.isFinite(Date.parse(c.capturedAt))).toBe(true);
  expect(JSON.stringify(c)).not.toContain(operator.userId);expect(JSON.stringify(c)).not.toContain(operator.login);
 });

 it('统计真实待审、到期活动和待重试任务，忽略终结和未知截止',async()=>{
  const before=(await read(superAdmin)).json().data.counts;
  const owner=randomUUID(),postId=randomUUID(),doneId=randomUUID();
  await db.query('INSERT INTO users(id) VALUES($1)',[owner]);
  for(const id of [postId,doneId]){
   await db.transaction(async tx=>{
    await tx.query('INSERT INTO posts(id,author_id) VALUES($1,$2)',[id,owner]);
    await tx.query('INSERT INTO post_revisions(post_id,title,plain_text,body_json,version_label,template_data) VALUES($1,$2,$3,$4,$5,$6)',
     [id,'待审测试','这是足够长度的隔离测试正文。',JSON.stringify({type:'plain-text',text:'这是足够长度的隔离测试正文。'}),'v1',JSON.stringify({gameplay:'测试'})]);
   });
  }
  const doneCase=await db.query('SELECT id FROM post_review_cases WHERE post_id=$1',[doneId]);
  const caseId=(doneCase.rows[0] as {id:string}).id;
  await db.transaction(async tx=>{
   await tx.query("UPDATE post_review_cases SET version=2,state='REJECTED',last_reason='测试',last_admin_id=$2 WHERE id=$1",[caseId,superAdmin.id]);
   await tx.query("INSERT INTO post_review_events(case_id,version,action,from_state,to_state,reason,admin_id) VALUES($1,2,'reject','PENDING_REVIEW','REJECTED','测试',$2)",[caseId,superAdmin.id]);
  });
  await db.query("INSERT INTO outbox_events(post_id,review_version,event_type,state,last_error) VALUES($1,2,'POST_PUBLISHED','PENDING','TEST_ERROR')",[postId]);
  await db.query("INSERT INTO outbox_events(post_id,review_version,event_type,state,last_error,completed_at) VALUES($1,2,'POST_PUBLISHED','DONE','TEST_ERROR',statement_timestamp())",[doneId]);
  const target=randomUUID();
  await db.query("INSERT INTO search_index_objects(kind,target_id,last_error) VALUES('posts',$1,'TEST_ERROR')",[target]);
  const base={title:'工作台活动',sourceUrl:'https://example.com/event',sourceKind:'OFFICIAL',gameVersion:'1',
   platform:null,server:null,sourceTimeZone:'UTC',startsAt:'2000-01-01T00:00:00.000Z',checkedAt:'2000-01-01T00:00:00.000Z',participation:'参与'};
  for(const [endsAt,cancelled] of [['2000-01-02T00:00:00.000Z',false],[null,false],['2000-01-02T00:00:00.000Z',true]] as const){
   const id=randomUUID(),payload=JSON.stringify({...base,endsAt});
   await db.query(`INSERT INTO community_events(id,draft,publication,published_version,published_at,cancelled_at,cancellation_reason)
     VALUES($1,$2::jsonb,$2::jsonb,1,statement_timestamp(),CASE WHEN $3 THEN statement_timestamp() ELSE NULL END,CASE WHEN $3 THEN '已取消' ELSE NULL END)`,[id,payload,cancelled]);
  }
  const after=(await read(superAdmin)).json().data.counts;
  expect(after.postReviews-before.postReviews).toBe(1);
  expect(after.endedEvents-before.endedEvents).toBe(1);
  expect(after.publicationFailures-before.publicationFailures).toBe(1);
  expect(after.searchFailures-before.searchFailures).toBe(1);
 });
});
