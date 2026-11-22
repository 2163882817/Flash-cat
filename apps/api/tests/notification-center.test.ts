import {afterAll,beforeAll,describe,expect,it} from 'vitest';
import {randomBytes,randomUUID} from 'node:crypto';
import {createStoredSession,recordRoleGrant} from '@lumi/database';
import {createAuthDatabase} from '../src/identity/auth-database.js';
import type {AuthDatabase,AuthSettings} from '../src/identity/auth-types.js';
import type {AdminSettings} from '../src/admin/admin-config.js';
import {createCredentialIssuer} from '../src/identity/credentials.js';
import {EmailAuthService} from '../src/identity/email-auth.js';
import {QuestionService} from '../src/questions/question.service.js';
import {PublicQuestionService} from '../src/questions/public-question.service.js';
import {PostLikeService} from '../src/questions/likes.service.js';
import {NotificationService} from '../src/notifications/notification.service.js';
import {AdminAuthService,provisionAdmin} from '../src/admin/admin-service.js';
import {AdminPostReviewService} from '../src/admin/admin-post-review.js';
import {AdminModule} from '../src/admin/admin-module.js';
import {AppModule} from '../src/app.module.js';
import {createApiApplication} from '../src/application.js';

const settings:AuthSettings={channel:'smtp',namespace:'local',environment:'test',secureCookie:false,origins:['http://127.0.0.1:5173'],policy:{userAgreementVersion:'v1',privacyPolicyVersion:'v1',userAgreementUrl:'/terms',privacyPolicyUrl:'/privacy'},encryptionKey:randomBytes(32),lookupKey:randomBytes(32),credentialKey:randomBytes(32),otpKey:randomBytes(32),sourceKey:randomBytes(32),csrfKey:randomBytes(32)};
const adminSettings:AdminSettings={enabled:true,origin:'http://127.0.0.1:5174',namespace:'local',secureCookie:false,sessionKey:randomBytes(32),signingKey:randomBytes(32)};
const issuer=createCredentialIssuer({namespace:'local',activeKeyId:'v1',keys:[{id:'v1',secret:settings.credentialKey}]});
let db:AuthDatabase,app:Awaited<ReturnType<typeof createApiApplication>>,backend:typeof app,csrf:string,adminHeaders:Record<string,string>;
async function account(){
 const id=randomUUID();await db.query('INSERT INTO users(id) VALUES($1)',[id]);
 await db.query("INSERT INTO profiles(user_id,nickname) VALUES($1,'营地玩家')",[id]);
 const credential=issuer.issue('WEB_SESSION');
 await createStoredSession(db,{userId:id,deviceId:randomUUID(),refreshHash:credential.storageHash(),lifetimeSeconds:3600});
 return {id,cookie:'lumi_session='+credential.reveal()};
}
type Actor=Awaited<ReturnType<typeof account>>;
const headers=(user:Actor)=>({origin:settings.origins[0],'x-csrf-token':csrf,cookie:user.cookie+'; lumi_csrf='+csrf,'x-expected-account':user.id,'idempotency-key':randomUUID()});
const list=(user:Actor,category:string)=>app.inject({method:'GET',url:'/api/v1/me/notifications?category='+category,headers:headers(user)});
const like=(user:Actor,id:string)=>app.inject({method:'POST',url:`/api/v1/me/posts/${id}/likes`,headers:headers(user),payload:{liked:true,expectedVersion:0}});
const decide=(id:string,action:string,version:number)=>backend.inject({method:'POST',url:`/api/admin/v1/post-reviews/${id}/${action}`,headers:adminHeaders,payload:{expectedVersion:version,reason:'隔离审核'}});
async function post(user:Actor,decision:'approve'|'reject'='approve'){
 const created=await app.inject({method:'POST',url:'/api/v1/posts',headers:headers(user),payload:{type:'QUESTION',title:'通知中心测试',body:'这是用于测试通知中心的正文。',version:'版本未说明'}});
 expect(created.statusCode).toBe(201);const id=created.json().data.id;
 const row=await db.query('SELECT id FROM post_review_cases WHERE post_id=$1',[id]);
 const caseId=(row.rows[0] as {id:string}).id;
 expect((await decide(caseId,decision,1)).statusCode).toBe(200);
 return {id,caseId};
}
beforeAll(async()=>{
 const url=process.env.LUMI_RECRUITMENT_TEST_DATABASE_URL;
 if(url){const parsed=new URL(url);if(!['127.0.0.1','localhost','[::1]'].includes(parsed.hostname)||parsed.pathname!=='/lumi_s6_test')throw Error('需使用本机独立测试库');}
 db=url?await createAuthDatabase({driver:'postgres',url,environment:'test'}):await createAuthDatabase({driver:'pglite',environment:'test'});
 const auth=new EmailAuthService(db,{async send(){throw Error('external mail forbidden');}},settings),posts=new PublicQuestionService(db,settings.sourceKey,settings.namespace),admin=new AdminAuthService(db,adminSettings);
 app=await createApiApplication(AppModule.configure({channel:'smtp',environment:'test'},auth,undefined,undefined,new QuestionService(db,auth,settings.sourceKey,settings.namespace),undefined,posts,undefined,undefined,undefined,undefined,undefined,undefined,new PostLikeService(db,auth,posts),undefined,undefined,undefined,new NotificationService(db,auth,settings.sourceKey,settings.namespace)));
 backend=await createApiApplication(AdminModule.configure(admin,undefined,new AdminPostReviewService(db,admin)),undefined,'api/admin/v1');
 csrf=auth.configuration().csrfToken;
 const user=await account(),login='center-'+user.id.slice(0,8);
 await recordRoleGrant(db,{userId:user.id,grantedById:user.id,roleCode:'OPERATOR',scope:'GLOBAL',grantReason:'隔离测试'});
 await provisionAdmin(db,{userId:user.id,loginName:login,password:'IsolatedReview#2026pass',reason:'隔离测试'});
 const session=await admin.login({loginName:login,password:'IsolatedReview#2026pass'},'127.0.0.1','isolated-test');
 const token=admin.configuration().csrfToken;
 adminHeaders={origin:adminSettings.origin,'x-csrf-token':token,cookie:`lumi_admin_csrf=${token}; lumi_admin_session=${session.credential}`,'x-expected-admin':login};
},120000);
afterAll(async()=>{await backend?.close();await app?.close();});

describe('通知中心',()=>{
 it('分类过滤、分类快照不能跨类使用且后来点赞保留未读',async()=>{
  const owner=await account(),a=await account(),b=await account(),item=await post(owner);
  expect((await like(a,item.id)).statusCode).toBe(200);
  const interaction=(await list(owner,'INTERACTION')).json().data;
  expect(interaction.items).toMatchObject([{kind:'POST_LIKES',likeCount:1}]);
  expect((await list(owner,'SYSTEM')).json().data.items).toMatchObject([{kind:'SYSTEM_POST_APPROVED'}]);
  expect((await list(owner,'RECRUITMENT')).json().data.items).toEqual([]);
  expect((await list(owner,'SUBSCRIPTION')).json().data.items).toEqual([]);
  const readAll=(category:string)=>app.inject({method:'POST',url:'/api/v1/me/notifications/read-all',headers:headers(owner),payload:{category,readThrough:interaction.readThrough}});
  expect((await readAll('SYSTEM')).statusCode).toBe(400);
  expect((await like(b,item.id)).statusCode).toBe(200);
  expect((await readAll('INTERACTION')).statusCode).toBe(200);
  const remaining=(await list(owner,'INTERACTION')).json().data.items;
  expect(remaining.filter((row:{unread:boolean})=>row.unread)).toMatchObject([{kind:'POST_LIKES',likeCount:1}]);
  expect((await list(owner,'SYSTEM')).json().data.items[0].unread).toBe(true);
 });
 it('点赞聚合隐藏后不返回身份与计数，审核结果可跳转本人帖子',async()=>{
  const owner=await account(),a=await account(),b=await account(),item=await post(owner);
  expect((await like(a,item.id)).statusCode).toBe(200);expect((await like(b,item.id)).statusCode).toBe(200);
  const before=(await list(owner,'INTERACTION')).json().data.items;
  expect(before).toMatchObject([{kind:'POST_LIKES',likeCount:2,available:true}]);
  expect(JSON.stringify(before)).not.toContain(a.id);expect(JSON.stringify(before)).not.toContain(b.id);
  const system=(await list(owner,'SYSTEM')).json().data.items[0];
  const opened=await app.inject({method:'POST',url:`/api/v1/me/notifications/${system.id}/open`,headers:headers(owner),payload:{}});
  expect(opened.json().data).toEqual({available:true,ownPostId:item.id});
  expect((await decide(item.caseId,'hide',2)).statusCode).toBe(200);
  const hidden=(await list(owner,'INTERACTION')).json().data.items;
  expect(hidden[0]).toMatchObject({available:false,unread:false});
  expect(hidden[0]).not.toHaveProperty('likeCount');
  expect(JSON.stringify(hidden)).not.toContain(a.id);expect(JSON.stringify(hidden)).not.toContain(b.id);
  const rejected=await post(owner,'reject');
  const systems=(await list(owner,'SYSTEM')).json().data.items;
  expect(systems).toEqual(expect.arrayContaining([expect.objectContaining({kind:'SYSTEM_POST_REJECTED',available:true})]));
  const reject=systems.find((row:{kind:string})=>row.kind==='SYSTEM_POST_REJECTED');
  const target=await app.inject({method:'POST',url:`/api/v1/me/notifications/${reject.id}/open`,headers:headers(owner),payload:{}});
  expect(target.json().data).toEqual({available:true,ownPostId:rejected.id});
 });
 it('调整偏好与免打扰保留已有站内消息',async()=>{
  const owner=await account(),a=await account(),item=await post(owner);
  expect((await like(a,item.id)).statusCode).toBe(200);
  const prefs={replyEnabled:true,acceptedEnabled:true,likeEnabled:false,recruitmentEnabled:false,systemEnabled:false,
   quietHours:{enabled:true,start:'22:00',end:'08:00',timeZone:'Asia/Shanghai'},expectedVersion:0};
  const saved=await app.inject({method:'PUT',url:'/api/v1/me/notifications/preferences',headers:headers(owner),payload:prefs});
  expect(saved.statusCode).toBe(200);
  expect((await list(owner,'INTERACTION')).json().data.items).toMatchObject([{kind:'POST_LIKES',unread:true}]);
  expect((await list(owner,'SYSTEM')).json().data.items).toMatchObject([{kind:'SYSTEM_POST_APPROVED',unread:true}]);
 });
});
