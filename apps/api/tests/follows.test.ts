import {afterAll,beforeAll,describe,expect,it} from 'vitest';
import {randomBytes,randomUUID} from 'node:crypto';
import {blockUser,createStoredSession,recordRoleGrant,unblockUser} from '@lumi/database';
import {publishQuestion} from '../../worker/src/publication.mjs';
import {createAuthDatabase} from '../src/identity/auth-database.js';
import type {AuthDatabase,AuthSettings} from '../src/identity/auth-types.js';
import {createCredentialIssuer} from '../src/identity/credentials.js';
import {EmailAuthService} from '../src/identity/email-auth.js';
import {provisionAdmin} from '../src/admin/admin-service.js';
import {BlockService} from '../src/relationships/block.service.js';
import {FollowService} from '../src/relationships/follow.service.js';
import {PublicQuestionService} from '../src/questions/public-question.service.js';
import {AppModule} from '../src/app.module.js';
import {createApiApplication} from '../src/application.js';

const settings:AuthSettings={channel:'smtp',namespace:'local',environment:'test',secureCookie:false,origins:['http://127.0.0.1:5173'],policy:{userAgreementVersion:'v1',privacyPolicyVersion:'v1',userAgreementUrl:'/terms',privacyPolicyUrl:'/privacy'},encryptionKey:randomBytes(32),lookupKey:randomBytes(32),credentialKey:randomBytes(32),otpKey:randomBytes(32),sourceKey:randomBytes(32),csrfKey:randomBytes(32)};
const issuer=createCredentialIssuer({namespace:'local',activeKeyId:'v1',keys:[{id:'v1',secret:settings.credentialKey}]});
let db:AuthDatabase,auth:EmailAuthService,app:Awaited<ReturnType<typeof createApiApplication>>,csrf:string,author:Actor,adminId:string,published:string[]=[];

async function account(nickname='营地冒险家'){
 const id=randomUUID();await db.query('INSERT INTO users(id) VALUES($1)',[id]);await db.query('INSERT INTO profiles(user_id,nickname) VALUES($1,$2)',[id,nickname]);
 const credential=issuer.issue('WEB_SESSION'),session=await createStoredSession(db,{userId:id,deviceId:randomUUID(),refreshHash:credential.storageHash(),lifetimeSeconds:3600});
 return {id,cookie:'lumi_session='+credential.reveal(),session};
}
type Actor=Awaited<ReturnType<typeof account>>;
const headers=(actor:Actor)=>({cookie:actor.cookie,'x-expected-account':actor.id});
const writeHeaders=(actor:Actor)=>({...headers(actor),cookie:actor.cookie+'; lumi_csrf='+csrf,origin:settings.origins[0],'x-csrf-token':csrf});
const follow=(actor:Actor,target:string,method:'GET'|'PUT'|'DELETE'='GET')=>app.inject({method,url:'/api/v1/me/follows/'+target,headers:method==='GET'?headers(actor):writeHeaders(actor),...(method==='GET'?{}:{payload:{}})});
const feed=(actor:Actor,query='')=>app.inject({method:'GET',url:'/api/v1/me/feed'+(query?'?'+query:''),headers:headers(actor)});
async function post(owner:Actor,publish=true){
 const id=randomUUID(),body='关注流隔离测试正文符合最少字数。';
 await db.transaction(async tx=>{
  await tx.query('INSERT INTO posts(id,author_id) VALUES($1,$2)',[id,owner.id]);
  await tx.query('INSERT INTO post_revisions(post_id,title,plain_text,body_json,version_label,template_data) VALUES($1,$2,$3,$4,$5,$6)',[id,'关注流测试分享',body,JSON.stringify({type:'plain-text',text:body}),'关注版本',JSON.stringify({gameplay:'关注玩法'})]);
  if(publish){const caseId=((await tx.query('SELECT id FROM post_review_cases WHERE post_id=$1',[id])).rows[0] as {id:string}).id;
   await tx.query("UPDATE post_review_cases SET version=2,state='APPROVED',last_reason='测试',last_admin_id=$2 WHERE id=$1",[caseId,adminId]);
   await tx.query("INSERT INTO post_review_events(case_id,version,action,from_state,to_state,reason,admin_id) VALUES($1,2,'approve','PENDING_REVIEW','APPROVED','测试',$2)",[caseId,adminId]);await publishQuestion(tx,id);}
 });return id;
}
beforeAll(async()=>{
 db=await createAuthDatabase({driver:'pglite',environment:'test'});auth=new EmailAuthService(db,{async send(){throw Error('external mail forbidden');}},settings);
 const publicQuestions=new PublicQuestionService(db,settings.sourceKey,settings.namespace),blocks=new BlockService(db,auth,settings.sourceKey,settings.namespace),follows=new FollowService(db,auth,publicQuestions);
 app=await createApiApplication(AppModule.configure({channel:'smtp',environment:'test'},auth,undefined,blocks,undefined,undefined,publicQuestions,undefined,undefined,follows));
 csrf=(await app.inject({method:'GET',url:'/api/v1/auth/config'})).json().data.csrfToken;
 author=await account();const moderator=await account();await recordRoleGrant(db,{userId:moderator.id,grantedById:moderator.id,roleCode:'OPERATOR',scope:'GLOBAL',grantReason:'隔离测试'});
 adminId=(await provisionAdmin(db,{userId:moderator.id,loginName:'follow-review',password:'IsolatedReview#2026pass',reason:'隔离测试'})).id;
 for(let i=0;i<23;i++)published.push(await post(author));
 await db.query('ALTER TABLE post_publications DISABLE TRIGGER publication_immutable',[]);
 try{for(let i=0;i<published.length;i++)await db.query('UPDATE post_publications SET published_at=$2::timestamptz WHERE post_id=$1',[published[i],i<4?'2026-11-08T10:00:00.123457Z':'2026-11-08T10:00:00.123456Z']);}
 finally{await db.query('ALTER TABLE post_publications ENABLE TRIGGER publication_immutable',[]);}
},60000);
afterAll(async()=>{await app?.close();});

describe('本人关注及私有关注流',()=>{
 it('必须本人会话及预期账号，写操作验证Origin/CSRF且不得注入字段',async()=>{
  const a=await account(),b=await account();
  for(const path of ['/api/v1/me/feed','/api/v1/me/follows/'+b.id])expect((await app.inject({method:'GET',url:path,headers:{'x-expected-account':a.id}})).statusCode).toBe(401);
  expect((await app.inject({method:'GET',url:'/api/v1/me/feed',headers:{cookie:a.cookie,'x-expected-account':b.id}})).statusCode).toBe(412);
  expect((await app.inject({method:'GET',url:'/api/v1/me/follows/'+b.id,headers:{cookie:a.cookie,'x-expected-account':b.id}})).statusCode).toBe(412);
  for(const h of [{...headers(a)}, {...writeHeaders(a),origin:'https://evil.example'}])expect((await app.inject({method:'PUT',url:'/api/v1/me/follows/'+b.id,headers:h,payload:{}})).statusCode).toBe(403);
  expect((await app.inject({method:'PUT',url:'/api/v1/me/follows/'+b.id,headers:writeHeaders(a),payload:{actorId:b.id}})).statusCode).toBe(400);
  expect((await follow(a,b.id)).json().data).toEqual({following:false});
 });
 it('关注/取消幂等，自身、无效及不可用目标拒绝，目标停用后允许清除关系',async()=>{
  const a=await account(),b=await account(),unpublished=await account('未公开昵称');
  for(let i=0;i<2;i++)expect((await follow(a,b.id,'PUT')).json().data).toEqual({following:true});
  expect((await follow(a,b.id)).json().data).toEqual({following:true});
  expect((await follow(a,a.id,'PUT')).statusCode).toBe(400);expect((await follow(a,'bad','PUT')).statusCode).toBe(400);
  expect((await follow(a,randomUUID(),'PUT')).statusCode).toBe(404);expect((await follow(a,unpublished.id,'PUT')).statusCode).toBe(404);
  await db.query("UPDATE users SET status='RESTRICTED' WHERE id=$1",[b.id]);
  expect((await follow(a,b.id,'PUT')).statusCode).toBe(404);
  for(let i=0;i<2;i++)expect((await follow(a,b.id,'DELETE')).json().data).toEqual({following:false});
 });
 it('双向拉黑都阻止关注，不暴露反向拉黑，解除后不恢复关注',async()=>{
  const a=await account(),b=await account();expect((await follow(a,b.id,'PUT')).statusCode).toBe(200);expect((await follow(b,a.id,'PUT')).statusCode).toBe(200);
  await blockUser(db,{actorId:b.id,targetId:a.id});expect((await follow(a,b.id)).json().data).toEqual({following:false});
  expect((await follow(a,b.id,'PUT')).statusCode).toBe(403);expect((await follow(b,a.id,'PUT')).statusCode).toBe(403);
  expect((await db.query('SELECT id FROM follows WHERE follower_id IN ($1,$2)',[a.id,b.id])).rows).toHaveLength(0);
  await unblockUser(db,{actorId:b.id,targetId:a.id});expect((await follow(a,b.id)).json().data).toEqual({following:false});
 });
 it('关注流仅含关注作者的公开合规内容，微秒游标签名绑定本人及筛选',async()=>{
  const a=await account(),b=await account(),other=await account();const pending=await post(author,false),unfollowed=await post(other);
  expect((await follow(a,author.id,'PUT')).statusCode).toBe(200);expect((await follow(b,author.id,'PUT')).statusCode).toBe(200);
  const q=new URLSearchParams({sort:'following',type:'QUESTION',version:'关注版本',gameplay:'关注玩法'});
  const first=await feed(a,q.toString());expect(first.statusCode).toBe(200);const p=first.json().data;expect(p.items).toHaveLength(20);expect(p.hasMore).toBe(true);
  q.set('cursor',p.nextCursor);const second=await feed(a,q.toString());expect(second.statusCode).toBe(200);const ids=[...p.items,...second.json().data.items].map((x:{id:string})=>x.id);
  expect(ids).toEqual([...published.slice(0,4).sort().reverse(),...published.slice(4).sort().reverse()]);expect(ids).not.toContain(pending);expect(ids).not.toContain(unfollowed);expect(new Set(ids).size).toBe(23);
  expect((await feed(b,q.toString())).statusCode).toBe(400);q.set('version','另一版本');expect((await feed(a,q.toString())).statusCode).toBe(400);
  expect((await app.inject({method:'GET',url:'/api/v1/posts?sort=following'})).statusCode).toBe(400);
 });
 it('拉黑后关注流移除，解除不恢复；会话失效不能读或写',async()=>{
  const a=await account();expect((await follow(a,author.id,'PUT')).statusCode).toBe(200);expect((await feed(a)).json().data.items.length).toBeGreaterThan(0);
  await blockUser(db,{actorId:author.id,targetId:a.id});expect((await feed(a)).json().data.items).toEqual([]);
  await unblockUser(db,{actorId:author.id,targetId:a.id});expect((await feed(a)).json().data.items).toEqual([]);
  await db.query('UPDATE sessions SET revoked_at=clock_timestamp() WHERE id=$1',[a.session.id]);expect((await feed(a)).statusCode).toBe(401);expect((await follow(a,author.id,'PUT')).statusCode).toBe(401);
 });
});
