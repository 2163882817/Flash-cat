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
import {BlockService} from '../src/relationships/block.service.js';
import {QuestionResolutionService} from '../src/questions/resolution.service.js';
import {CommentService} from '../src/comments/comment.service.js';
import {AdminAuthService,provisionAdmin} from '../src/admin/admin-service.js';
import {AdminPostReviewService} from '../src/admin/admin-post-review.js';
import {AdminCommentService} from '../src/admin/admin-comments.js';
import {AdminModule} from '../src/admin/admin-module.js';
import {ClientInteractionService} from '../src/analytics/client-interaction.service.js';
import {AppModule} from '../src/app.module.js';
import {createApiApplication} from '../src/application.js';

const settings:AuthSettings={channel:'smtp',namespace:'local',environment:'test',secureCookie:false,origins:['http://127.0.0.1:5173'],policy:{userAgreementVersion:'v1',privacyPolicyVersion:'v1',userAgreementUrl:'/terms',privacyPolicyUrl:'/privacy'},encryptionKey:randomBytes(32),lookupKey:randomBytes(32),credentialKey:randomBytes(32),otpKey:randomBytes(32),sourceKey:randomBytes(32),csrfKey:randomBytes(32)};
const adminSettings:AdminSettings={enabled:true,origin:'http://127.0.0.1:5174',namespace:'local',secureCookie:false,sessionKey:randomBytes(32),signingKey:randomBytes(32)};
const issuer=createCredentialIssuer({namespace:'local',activeKeyId:'v1',keys:[{id:'v1',secret:settings.credentialKey}]}),password='IsolatedReview#2026pass';
let db:AuthDatabase,app:Awaited<ReturnType<typeof createApiApplication>>,backend:typeof app,csrf:string,adminCsrf:string,operator:Reviewer;
async function account(nickname='营地冒险家'){const id=randomUUID();await db.query('INSERT INTO users(id) VALUES($1)',[id]);await db.query('INSERT INTO profiles(user_id,nickname) VALUES($1,$2)',[id,nickname]);const credential=issuer.issue('WEB_SESSION');await createStoredSession(db,{userId:id,deviceId:randomUUID(),refreshHash:credential.storageHash(),lifetimeSeconds:3600});return {id,cookie:'lumi_session='+credential.reveal()};}
type Actor=Awaited<ReturnType<typeof account>>;
let serial=0;
async function reviewer(role:'OPERATOR'|'DATA_EDITOR'='OPERATOR'){const u=await account(),login='comment-op-'+(++serial);await recordRoleGrant(db,{userId:u.id,grantedById:u.id,roleCode:role,scope:'GLOBAL',grantReason:'隔离测试'});const provisioned=await provisionAdmin(db,{userId:u.id,loginName:login,password,reason:'隔离测试'});const res=await backend.inject({method:'POST',url:'/api/admin/v1/auth/login',headers:{origin:adminSettings.origin,'x-csrf-token':adminCsrf,cookie:'lumi_admin_csrf='+adminCsrf},payload:{loginName:login,password}});expect(res.statusCode).toBe(200);const h=res.headers['set-cookie'],cookies=Array.isArray(h)?h:[String(h)];return {id:provisioned.id,login,cookie:cookies.find(x=>x.startsWith('lumi_admin_session='))!.split(';')[0]};}
type Reviewer=Awaited<ReturnType<typeof reviewer>>;
const headers=(a:Actor,key=randomUUID())=>({origin:settings.origins[0],'x-csrf-token':csrf,cookie:a.cookie+'; lumi_csrf='+csrf,'idempotency-key':key,'x-expected-account':a.id});
const adminHeaders=(a:Reviewer)=>({origin:adminSettings.origin,'x-csrf-token':adminCsrf,cookie:a.cookie+'; lumi_admin_csrf='+adminCsrf,'x-expected-admin':a.login});
beforeAll(async()=>{
 db=await createAuthDatabase({driver:'pglite',environment:'test'});const auth=new EmailAuthService(db,{async send(){throw Error('external mail forbidden');}},settings),posts=new PublicQuestionService(db,settings.sourceKey,settings.namespace),admin=new AdminAuthService(db,adminSettings);
 app=await createApiApplication(AppModule.configure({channel:'smtp',environment:'test'},auth,undefined,new BlockService(db,auth,settings.sourceKey,settings.namespace),new QuestionService(db,auth,settings.sourceKey,settings.namespace),undefined,posts,undefined,undefined,undefined,new CommentService(db,auth,posts,settings.sourceKey,settings.namespace),undefined,new QuestionResolutionService(db,auth,posts),undefined,undefined,undefined,undefined,undefined,undefined,new ClientInteractionService(db,auth,posts)));
 backend=await createApiApplication(AdminModule.configure(admin,undefined,new AdminPostReviewService(db,admin),undefined,undefined,new AdminCommentService(db,admin,posts,adminSettings.signingKey,adminSettings.namespace)),undefined,'api/admin/v1');
 csrf=(await app.inject({method:'GET',url:'/api/v1/auth/config'})).json().data.csrfToken;adminCsrf=(await backend.inject({method:'GET',url:'/api/admin/v1/auth/config'})).json().data.csrfToken;operator=await reviewer();
},30000);
afterAll(async()=>{await backend?.close();await app?.close();await db?.close();});
async function publishedPost(author:Actor){const created=await app.inject({method:'POST',url:'/api/v1/posts',headers:headers(author),payload:{type:'QUESTION',title:'评论测试公开分享',body:'这是供评论测试的公开分享正文。',version:'版本未说明'}});expect(created.statusCode).toBe(201);const id=created.json().data.id;const cases=await db.query('SELECT id FROM post_review_cases WHERE post_id=$1',[id]);const caseId=(cases.rows[0] as {id:string}).id;const approved=await backend.inject({method:'POST',url:`/api/admin/v1/post-reviews/${caseId}/approve`,headers:adminHeaders(operator),payload:{expectedVersion:1,reason:'隔离审核'}});expect(approved.statusCode).toBe(200);return {id,caseId};}
const interaction=(a:Actor,payload:Record<string,unknown>)=>app.inject({method:'POST',url:'/api/v1/me/client-interactions',headers:headers(a),payload});
const rows=async(id:string)=> (await db.query('SELECT * FROM analytics_client_events WHERE event_id=$1',[id])).rows;
const current=async(id:string)=> (await db.query('SELECT * FROM analytics_current_client_events WHERE event_id=$1',[id])).rows;
describe('client interaction events',()=>{
 it('enforces identity, CSRF, strict whitelist and atomic deduplication',async()=>{
  const a=await account(),b=await account(),eventId=randomUUID(),payload={eventId,kind:'FEED_VIEWED'};
  expect((await app.inject({method:'POST',url:'/api/v1/me/client-interactions',headers:{origin:settings.origins[0],'x-csrf-token':csrf,cookie:'lumi_csrf='+csrf,'x-expected-account':a.id},payload})).statusCode).toBe(401);
  expect((await app.inject({method:'POST',url:'/api/v1/me/client-interactions',headers:{...headers(a),'x-csrf-token':'invalid'},payload})).statusCode).toBe(403);
  expect((await app.inject({method:'POST',url:'/api/v1/me/client-interactions',headers:{...headers(a),'x-expected-account':b.id},payload})).statusCode).toBe(412);
  for(const field of ['userId','url','query','body','time','device','serverFactType'])expect((await interaction(a,{...payload,[field]:'private'})).statusCode).toBe(400);
  const result=await Promise.all([interaction(a,payload),interaction(a,payload)]);expect(result.map(r=>r.statusCode)).toEqual([200,200]);expect(result[0].json().data).toEqual({eventId,accepted:true});expect(await rows(eventId)).toHaveLength(1);
  expect((await interaction(a,{eventId,kind:'POST_VIEWED',postId:randomUUID()})).statusCode).toBe(409);
  expect((await interaction(b,payload)).statusCode).toBe(200);expect(await rows(eventId)).toHaveLength(2);
  await expect(db.query('UPDATE analytics_client_events SET kind=$2 WHERE event_id=$1',[eventId,'FEED_VIEWED'])).rejects.toThrow();await expect(db.query('DELETE FROM analytics_client_events WHERE event_id=$1',[eventId])).rejects.toThrow();
 });
 it('limits fresh events while allowing retries',async()=>{
  const a=await account(),first={eventId:randomUUID(),kind:'FEED_VIEWED'};expect((await interaction(a,first)).statusCode).toBe(200);
  for(let i=1;i<60;i++)expect((await interaction(a,{eventId:randomUUID(),kind:'FEED_VIEWED'})).statusCode).toBe(200);
  const extra=randomUUID();expect((await interaction(a,{eventId:extra,kind:'FEED_VIEWED'})).statusCode).toBe(429);expect(await rows(extra)).toHaveLength(0);expect((await interaction(a,first)).statusCode).toBe(200);
 });
 it('hides inaccessible posts, preserves old receipts, and filters current events',async()=>{
  const author=await account(),viewer=await account(),post=await publishedPost(author),eventId=randomUUID(),payload={eventId,kind:'POST_VIEWED',postId:post.id};
  expect((await interaction(viewer,payload)).statusCode).toBe(200);expect(await current(eventId)).toHaveLength(1);
  expect((await app.inject({method:'PUT',url:'/api/v1/me/blocks/'+author.id,headers:headers(viewer),payload:{}})).statusCode).toBe(200);expect(await current(eventId)).toHaveLength(0);
  const blocked=randomUUID();expect((await interaction(viewer,{...payload,eventId:blocked})).statusCode).toBe(404);expect(await rows(blocked)).toHaveLength(0);expect((await interaction(viewer,payload)).json().data).toEqual({eventId,accepted:true});
  expect((await backend.inject({method:'POST',url:`/api/admin/v1/post-reviews/${post.caseId}/hide`,headers:adminHeaders(operator),payload:{expectedVersion:2,reason:'隐藏原帖'}})).statusCode).toBe(200);
  const hidden=randomUUID();expect((await interaction(author,{eventId:hidden,kind:'POST_VIEWED',postId:post.id})).statusCode).toBe(404);expect(await rows(hidden)).toHaveLength(0);
 });
 it('excludes either participant without exposing classifications or reviving excluded events',async()=>{
  const author=await account(),viewer=await account(),post=await publishedPost(author);
  for(const user of [author,viewer])for(const category of ['TEST','BOT','ABUSE']){
   await db.query('INSERT INTO analytics_account_exclusions(user_id,category) VALUES($1,$2)',[user.id,category]);const eventId=randomUUID();const result=await interaction(viewer,{eventId,kind:'POST_VIEWED',postId:post.id});expect(result.statusCode).toBe(200);expect(result.json().data).toEqual({eventId,accepted:true});expect(await rows(eventId)).toMatchObject([{outcome:'EXCLUDED'}]);expect(await current(eventId)).toHaveLength(0);
   await db.query('DELETE FROM analytics_account_exclusions WHERE user_id=$1',[user.id]);expect(await current(eventId)).toHaveLength(0);
  }
 });
});
