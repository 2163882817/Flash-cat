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

const updates=(user:Actor,since:string,extra:Record<string,string>={})=>app.inject({method:'GET',
 url:'/api/v1/me/notifications/updates?'+new URLSearchParams({since,...extra}),headers:headers(user)});
describe('通知增量同步',()=>{
 it('超过 20 条按升序翻页且游标绑定账号与筛选',async()=>{
  const owner=await account(),other=await account();
  const initial=(await list(owner,'SYSTEM')).json().data;
  expect(initial.syncCursor).toBeTypeOf('string');
  expect((await updates(other,initial.syncCursor,{category:'SYSTEM'})).statusCode).toBe(400);
  expect((await updates(owner,initial.syncCursor,{category:'INTERACTION'})).statusCode).toBe(400);
  expect((await updates(owner,initial.syncCursor,{category:'SYSTEM',unread:'true'})).statusCode).toBe(400);
  for(let i=0;i<25;i++)await post(owner);
  let cursor=initial.syncCursor,more=true,pages=0;
  const seen:{id:string;syncPosition:string}[]=[];
  while(more && pages<10){
   const result=await updates(owner,cursor,{category:'SYSTEM'});expect(result.statusCode).toBe(200);
   const page=result.json().data;
   seen.push(...page.items);cursor=page.syncCursor;more=page.hasMore;pages++;
   expect(page.readThrough).toBeTypeOf('string');expect(page.categoryUnread).toBe(true);
  }
  expect(more).toBe(false);expect(pages).toBe(2);expect(seen).toHaveLength(25);
  expect(new Set(seen.map(item=>item.id)).size).toBe(25);
  expect(seen.every((item,index)=>index===0||BigInt(item.syncPosition)>BigInt(seen[index-1].syncPosition))).toBe(true);
 });
 it('复核已加载点赞聚合在新点赞、已读及帖子隐藏后的状态',async()=>{
  const owner=await account(),a=await account(),b=await account(),item=await post(owner);
  expect((await like(a,item.id)).statusCode).toBe(200);
  const initial=(await list(owner,'INTERACTION')).json().data,known=initial.items[0];
  expect(known).toMatchObject({kind:'POST_LIKES',likeCount:1,unread:true});
  expect((await like(b,item.id)).statusCode).toBe(200);
  const next=await updates(owner,initial.syncCursor,{category:'INTERACTION',known:known.id});
  expect(next.statusCode).toBe(200);
  const refreshed=next.json().data.refreshed;
  expect(refreshed).toEqual(expect.arrayContaining([expect.objectContaining({kind:'POST_LIKES',likeCount:2,unread:true})]));
  const newest=refreshed.find((row:{kind:string})=>row.kind==='POST_LIKES');
  const mark=await app.inject({method:'POST',url:`/api/v1/me/notifications/${newest.id}/read`,headers:headers(owner),payload:{}});
  expect(mark.statusCode).toBe(200);
  const read=await updates(owner,next.json().data.syncCursor,{category:'INTERACTION',known:newest.id});
  expect(read.json().data.refreshed).toEqual(expect.arrayContaining([expect.objectContaining({kind:'POST_LIKES',unread:false})]));
  expect((await decide(item.caseId,'hide',2)).statusCode).toBe(200);
  const hidden=await updates(owner,read.json().data.syncCursor,{category:'INTERACTION',known:newest.id});
  expect(hidden.json().data.refreshed).toEqual(expect.arrayContaining([expect.objectContaining({kind:'POST_LIKES',available:false})]));
  expect(hidden.json().data.refreshed.find((row:{kind:string})=>row.kind==='POST_LIKES')).not.toHaveProperty('likeCount');
 });
});

