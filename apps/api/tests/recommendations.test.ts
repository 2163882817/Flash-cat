import {afterAll,beforeAll,describe,expect,it} from 'vitest';
import {randomBytes,randomUUID} from 'node:crypto';
import {blockUser,createStoredSession,recordRoleGrant} from '@lumi/database';
import {publishQuestion} from '../../worker/src/publication.mjs';
import {createAuthDatabase} from '../src/identity/auth-database.js';
import type {AuthDatabase,AuthSettings} from '../src/identity/auth-types.js';
import type {AdminSettings} from '../src/admin/admin-config.js';
import {createCredentialIssuer} from '../src/identity/credentials.js';
import {EmailAuthService} from '../src/identity/email-auth.js';
import {AdminAuthService,provisionAdmin} from '../src/admin/admin-service.js';
import {AdminRecommendationService} from '../src/admin/admin-recommendation.js';
import {FollowService} from '../src/relationships/follow.service.js';
import {PublicQuestionService} from '../src/questions/public-question.service.js';
import {AppModule} from '../src/app.module.js';
import {AdminModule} from '../src/admin/admin-module.js';
import {createApiApplication} from '../src/application.js';

const settings:AuthSettings={channel:'smtp',namespace:'local',environment:'test',secureCookie:false,origins:['http://127.0.0.1:5173'],policy:{userAgreementVersion:'v1',privacyPolicyVersion:'v1',userAgreementUrl:'/terms',privacyPolicyUrl:'/privacy'},encryptionKey:randomBytes(32),lookupKey:randomBytes(32),credentialKey:randomBytes(32),otpKey:randomBytes(32),sourceKey:randomBytes(32),csrfKey:randomBytes(32)};
const adminSettings:AdminSettings={enabled:true,origin:'http://127.0.0.1:5174',namespace:'local',secureCookie:false,sessionKey:randomBytes(32),signingKey:randomBytes(32)};
const issuer=createCredentialIssuer({namespace:'local',activeKeyId:'v1',keys:[{id:'v1',secret:settings.credentialKey}]});
const password='IsolatedReview#2026pass',weights={completeness:20,featured:120,decayPerDay:5};
let db:AuthDatabase,app:Awaited<ReturnType<typeof createApiApplication>>,backend:typeof app,auth:EmailAuthService,admin:AdminAuthService,adminCsrf:string,author:Actor,operator:AdminActor,editor:AdminActor,moderatorId:string,plain:string[]=[],complete:string,baseTime:string;
async function account(){const id=randomUUID();await db.query('INSERT INTO users(id) VALUES($1)',[id]);await db.query('INSERT INTO profiles(user_id,nickname) VALUES($1,$2)',[id,'营地冒险家']);const credential=issuer.issue('WEB_SESSION');await createStoredSession(db,{userId:id,deviceId:randomUUID(),refreshHash:credential.storageHash(),lifetimeSeconds:3600});return {id,cookie:'lumi_session='+credential.reveal()};}
type Actor=Awaited<ReturnType<typeof account>>;
async function adminAccount(login:string,role:'OPERATOR'|'DATA_EDITOR'){
 const a=await account();await recordRoleGrant(db,{userId:a.id,grantedById:a.id,roleCode:role,scope:'GLOBAL',grantReason:'隔离测试角色'});
 const {id}=await provisionAdmin(db,{userId:a.id,loginName:login,password,reason:'隔离测试'});
 const response=await backend.inject({method:'POST',url:'/api/admin/v1/auth/login',headers:{origin:adminSettings.origin,'x-csrf-token':adminCsrf,cookie:'lumi_admin_csrf='+adminCsrf},payload:{loginName:login,password}});expect(response.statusCode).toBe(200);
 const header=response.headers['set-cookie'],cookies=Array.isArray(header)?header:[String(header)];return {id,login,cookie:cookies.find(x=>x.startsWith('lumi_admin_session='))!.split(';')[0]};
}
type AdminActor=Awaited<ReturnType<typeof adminAccount>>;
const readHeaders=(a:AdminActor)=>({cookie:a.cookie,'x-expected-admin':a.login});
const writeHeaders=(a:AdminActor)=>({...readHeaders(a),origin:adminSettings.origin,'x-csrf-token':adminCsrf,cookie:a.cookie+'; lumi_admin_csrf='+adminCsrf});
const adminGet=(a:AdminActor,path='/api/admin/v1/recommendation')=>backend.inject({method:'GET',url:path,headers:readHeaders(a)});
const adminPut=(a:AdminActor,payload:Record<string,unknown>)=>backend.inject({method:'POST',url:'/api/admin/v1/recommendation',headers:writeHeaders(a),payload});
const publicFeed=(query='sort=recommended')=>app.inject({method:'GET',url:'/api/v1/posts?'+query});
const privateFeed=(a:Actor,query='sort=recommended')=>app.inject({method:'GET',url:'/api/v1/me/feed?'+query,headers:{cookie:a.cookie,'x-expected-account':a.id}});
async function post(a:Actor,high=false,publish=true){
 const id=randomUUID(),body='规则推荐隔离测试的真实公开正文。';
 await db.transaction(async tx=>{
  await tx.query('INSERT INTO posts(id,author_id) VALUES($1,$2)',[id,a.id]);
  await tx.query('INSERT INTO post_revisions(post_id,title,plain_text,body_json,version_label,template_data) VALUES($1,$2,$3,$4,$5,$6)',[id,'隔离推荐分享',body,JSON.stringify({type:'plain-text',text:body}),high?'测试版本':'版本未说明',JSON.stringify(high?{gameplay:'测试玩法'}:{})]);
  if(publish){const caseId=((await tx.query('SELECT id FROM post_review_cases WHERE post_id=$1',[id])).rows[0] as {id:string}).id;
   await tx.query("UPDATE post_review_cases SET version=2,state='APPROVED',last_reason='测试',last_admin_id=$2 WHERE id=$1",[caseId,moderatorId]);
   await tx.query("INSERT INTO post_review_events(case_id,version,action,from_state,to_state,reason,admin_id) VALUES($1,2,'approve','PENDING_REVIEW','APPROVED','测试',$2)",[caseId,moderatorId]);await publishQuestion(tx,id);}
 });return id;
}
beforeAll(async()=>{
 db=await createAuthDatabase({driver:'pglite',environment:'test'});auth=new EmailAuthService(db,{async send(){throw Error('external mail forbidden');}},settings);admin=new AdminAuthService(db,adminSettings);
 const publicPosts=new PublicQuestionService(db,settings.sourceKey,settings.namespace),follows=new FollowService(db,auth,publicPosts);
 app=await createApiApplication(AppModule.configure({channel:'smtp',environment:'test'},auth,undefined,undefined,undefined,undefined,publicPosts,undefined,undefined,follows));
 backend=await createApiApplication(AdminModule.configure(admin,undefined,undefined,undefined,new AdminRecommendationService(db,admin,publicPosts)),undefined,'api/admin/v1');
 adminCsrf=(await backend.inject({method:'GET',url:'/api/admin/v1/auth/config'})).json().data.csrfToken;
 operator=await adminAccount('recommend-op','OPERATOR');editor=await adminAccount('recommend-editor','DATA_EDITOR');moderatorId=operator.id;author=await account();
 for(let i=0;i<24;i++)plain.push(await post(author));complete=await post(author,true);
 // Force identical publication times to isolate scoring and UUID tie-breaks.
 await db.query('ALTER TABLE post_publications DISABLE TRIGGER publication_immutable',[]);
 baseTime=new Date(Date.now()-7*86400000).toISOString();
 try{for(const id of [...plain,complete])await db.query('UPDATE post_publications SET published_at=$2::timestamptz WHERE post_id=$1',[id,baseTime]);}
 finally{await db.query('ALTER TABLE post_publications ENABLE TRIGGER publication_immutable',[]);}
},60000);
afterAll(async()=>{await backend?.close();await app?.close();});

describe('推荐规则、运营管理与读取边界',()=>{
 it('默认配置展示完整度优先，同分按发布时间/UUID稳定分页',async()=>{
  const settingsResult=await adminGet(operator);expect(settingsResult.statusCode).toBe(200);expect(settingsResult.json().data.current.weights).toEqual(weights);
  const first=await publicFeed();expect(first.statusCode).toBe(200);const a=first.json().data;expect(a.items).toHaveLength(20);expect(a.hasMore).toBe(true);expect(a.items[0].id).toBe(complete);
  const second=await publicFeed('sort=recommended&cursor='+encodeURIComponent(a.nextCursor));expect(second.statusCode).toBe(200);
  const ids=[...a.items,...second.json().data.items].map((x:{id:string})=>x.id);expect(ids).toEqual([complete,...[...plain].sort().reverse()]);expect(new Set(ids).size).toBe(25);
  expect((await publicFeed('sort=latest')).statusCode).toBe(200);
 });
 it('时间衰减可让条件更完整但显著较旧的分享排到新内容之后',async()=>{
  await db.query('ALTER TABLE post_publications DISABLE TRIGGER publication_immutable',[]);
  try{
   await db.query('UPDATE post_publications SET published_at=$2::timestamptz WHERE post_id=$1',[complete,new Date(Date.parse(baseTime)-31*86400000).toISOString()]);
   const page=await publicFeed();expect(page.statusCode).toBe(200);expect(page.json().data.items.some((x:{id:string})=>x.id===complete)).toBe(false);
  }finally{
   await db.query('UPDATE post_publications SET published_at=$2::timestamptz WHERE post_id=$1',[complete,baseTime]);
   await db.query('ALTER TABLE post_publications ENABLE TRIGGER publication_immutable',[]);
  }
 });
 it('管理员权限、CSRF、预期账号和版本条件约束配置修改并原子写审计',async()=>{
  const current=(await adminGet(operator)).json().data.current,first=(await publicFeed()).json().data;
  expect((await adminGet(editor)).statusCode).toBe(403);
  const payload={expectedRevision:current.revision,weights,featured:[{id:plain[0],revision:1}],reason:'精选核对'};
  expect((await adminPut(editor,payload)).statusCode).toBe(403);
  expect((await backend.inject({method:'POST',url:'/api/admin/v1/recommendation',headers:{...writeHeaders(operator),origin:'https://evil.example'},payload})).statusCode).toBe(403);
  expect((await backend.inject({method:'GET',url:'/api/admin/v1/recommendation',headers:{cookie:operator.cookie,'x-expected-admin':editor.login}})).statusCode).toBe(412);
  expect((await adminPut(operator,{...payload,featured:[{id:randomUUID(),revision:1}]})).statusCode).not.toBe(200);
  expect((await adminPut(operator,{...payload,featured:[{id:plain[0],revision:2}]})).statusCode).not.toBe(200);
  const update=await adminPut(operator,payload);expect(update.statusCode).toBe(200);const now=(await adminGet(operator)).json().data;
  expect(now.current.revision).toBe(current.revision+1);expect(now.current.featured).toEqual([{id:plain[0],revision:1}]);expect(now.history.length).toBeGreaterThan(0);
  expect((await adminPut(operator,payload)).statusCode).toBe(409);
  expect((await publicFeed()).json().data.items[0].id).toBe(plain[0]);
  expect((await publicFeed('sort=recommended&cursor='+encodeURIComponent(first.nextCursor))).statusCode).toBe(400);
  const audit=await db.query("SELECT id FROM admin_audit_events WHERE admin_id=$1 AND action='RECOMMENDATION_UPDATED'",[operator.id]);expect(audit.rows).toHaveLength(1);
 });
 it('预览和配置只接收仍公开的精确修订',async()=>{
  const pending=await post(author,false,false);
  expect((await adminGet(operator,'/api/admin/v1/recommendation/preview/'+complete)).statusCode).toBe(200);
  expect((await adminGet(operator,'/api/admin/v1/recommendation/preview/'+pending)).statusCode).toBe(404);
  const current=(await adminGet(operator)).json().data.current;
  const reject=await adminPut(operator,{expectedRevision:current.revision,weights,featured:[{id:pending,revision:1}],reason:'待审不得精选'});expect(reject.statusCode).not.toBe(200);
  expect((await adminGet(operator)).json().data.current.revision).toBe(current.revision);
 });
 it('已精选帖切换公开修订后，旧修订精选权重不自动延续',async()=>{
  const id=plain[0],body='这是已批准的下一份公开修订正文。';
  await db.transaction(async tx=>{
   await tx.query('INSERT INTO post_revisions(post_id,revision_no,title,plain_text,body_json,version_label,template_data) VALUES($1,2,$2,$3,$4,$5,$6)',[id,'公开第二版',body,JSON.stringify({type:'plain-text',text:body}),'版本未说明','{}']);
   await tx.query('UPDATE posts SET revision=2 WHERE id=$1',[id]);
   const caseId=((await tx.query('SELECT id FROM post_review_cases WHERE post_id=$1 AND revision_no=2',[id])).rows[0] as {id:string}).id;
   await tx.query("UPDATE post_review_cases SET version=2,state='APPROVED',last_reason='测试',last_admin_id=$2 WHERE id=$1",[caseId,moderatorId]);
   await tx.query("INSERT INTO post_review_events(case_id,version,action,from_state,to_state,reason,admin_id) VALUES($1,2,'approve','PENDING_REVIEW','APPROVED','测试',$2)",[caseId,moderatorId]);await publishQuestion(tx,id);
  });
  await db.query('ALTER TABLE post_publications DISABLE TRIGGER publication_immutable',[]);
  try{await db.query('UPDATE post_publications SET published_at=$2::timestamptz WHERE post_id=$1 AND revision_no=2',[id,baseTime]);}
  finally{await db.query('ALTER TABLE post_publications ENABLE TRIGGER publication_immutable',[]);}
  const response=await publicFeed();expect(response.statusCode).toBe(200);expect(response.json().data.items[0].id).toBe(complete);
  expect((await adminGet(operator)).json().data.current.featured).toEqual([{id,revision:1}]);
 });
 it('本人推荐不依赖关注，但双向拉黑与跨账号游标隔离',async()=>{
  const viewer=await account(),other=await account();const first=await privateFeed(viewer);expect(first.statusCode).toBe(200);expect(first.json().data.items.length).toBeGreaterThan(0);
  const cursor=first.json().data.nextCursor;expect(cursor).toBeTruthy();expect((await privateFeed(other,'sort=recommended&cursor='+encodeURIComponent(cursor))).statusCode).toBe(400);
  expect((await app.inject({method:'GET',url:'/api/v1/me/feed?sort=recommended',headers:{cookie:viewer.cookie,'x-expected-account':other.id}})).statusCode).toBe(412);
  await blockUser(db,{actorId:author.id,targetId:viewer.id});expect((await privateFeed(viewer)).json().data.items).toEqual([]);
  expect((await publicFeed()).json().data.items.length).toBeGreaterThan(0);
 });
});
