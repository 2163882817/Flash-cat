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
import {NotificationService} from '../src/notifications/notification.service.js';
// @ts-expect-error Worker uses native JavaScript.
import {consumeReplyNotification} from '../../worker/src/reply-notifications.mjs';
import {QuestionResolutionService} from '../src/questions/resolution.service.js';
import {CommentService} from '../src/comments/comment.service.js';
import {AdminAuthService,provisionAdmin} from '../src/admin/admin-service.js';
import {AdminPostReviewService} from '../src/admin/admin-post-review.js';
import {AdminCommentService} from '../src/admin/admin-comments.js';
import {AdminModule} from '../src/admin/admin-module.js';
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
 app=await createApiApplication(AppModule.configure({channel:'smtp',environment:'test'},auth,undefined,new BlockService(db,auth,settings.sourceKey,settings.namespace),new QuestionService(db,auth,settings.sourceKey,settings.namespace),undefined,posts,undefined,undefined,undefined,new CommentService(db,auth,posts,settings.sourceKey,settings.namespace),undefined,new QuestionResolutionService(db,auth,posts),undefined,undefined,undefined,undefined,new NotificationService(db,auth,settings.sourceKey,settings.namespace)));
 backend=await createApiApplication(AdminModule.configure(admin,undefined,new AdminPostReviewService(db,admin),undefined,undefined,new AdminCommentService(db,admin,posts,adminSettings.signingKey,adminSettings.namespace)),undefined,'api/admin/v1');
 csrf=(await app.inject({method:'GET',url:'/api/v1/auth/config'})).json().data.csrfToken;adminCsrf=(await backend.inject({method:'GET',url:'/api/admin/v1/auth/config'})).json().data.csrfToken;operator=await reviewer();
},30000);
afterAll(async()=>{await backend?.close();await app?.close();await db?.close();});
async function publishedPost(author:Actor){const created=await app.inject({method:'POST',url:'/api/v1/posts',headers:headers(author),payload:{type:'QUESTION',title:'评论测试公开分享',body:'这是供评论测试的公开分享正文。',version:'版本未说明'}});expect(created.statusCode).toBe(201);const id=created.json().data.id;const cases=await db.query('SELECT id FROM post_review_cases WHERE post_id=$1',[id]);const caseId=(cases.rows[0] as {id:string}).id;const approved=await backend.inject({method:'POST',url:`/api/admin/v1/post-reviews/${caseId}/approve`,headers:adminHeaders(operator),payload:{expectedVersion:1,reason:'隔离审核'}});expect(approved.statusCode).toBe(200);return {id,caseId};}
const send=(a:Actor,postId:string,body:string,parentId?:string,key=randomUUID())=>app.inject({method:'POST',url:`/api/v1/posts/${postId}/comments`,headers:headers(a,key),payload:{body,...(parentId?{parentId}:{})}});
const review=(who:Reviewer,id:string,action:string,expectedVersion=1)=>backend.inject({method:'POST',url:`/api/admin/v1/comment-reviews/${id}/${action}`,headers:adminHeaders(who),payload:{expectedVersion,reason:'隔离审核评论'}});
async function submitted(a:Actor,postId:string,body:string,parentId?:string){const r=await send(a,postId,body,parentId);expect(r.statusCode).toBe(201);return r.json().data.id as string;}
async function approved(a:Actor,postId:string,body:string,parentId?:string){const id=await submitted(a,postId,body,parentId);expect((await review(operator,id,'approve')).statusCode).toBe(200);return id;}


const list=(a:Actor,query='')=>app.inject({method:'GET',url:'/api/v1/me/notifications'+query,headers:{cookie:a.cookie,'x-expected-account':a.id}});
const target=(a:Actor,id:string)=>app.inject({method:'GET',url:`/api/v1/me/notifications/${id}/target`,headers:{cookie:a.cookie,'x-expected-account':a.id}});
const summary=(a:Actor)=>app.inject({method:'GET',url:'/api/v1/me/notifications/summary',headers:{cookie:a.cookie,'x-expected-account':a.id}});
const action=(a:Actor,id:string,act:'read'|'open')=>app.inject({method:'POST',url:`/api/v1/me/notifications/${id}/${act}`,headers:headers(a),payload:{}});
async function drain(){for(let i=0;i<100&&await consumeReplyNotification(db);i++);}

const decide=(a:Actor,postId:string,expectedVersion:number,action:'ACCEPT'|'CLEAR'|'RESOLVE',commentId?:string,key=randomUUID())=>app.inject({method:'POST',url:`/api/v1/me/posts/${postId}/resolution`,headers:headers(a,key),payload:{expectedVersion,action,...commentId?{commentId}:{}}});
async function acceptanceEvents(postId:string){return (await db.query("SELECT * FROM reply_notification_events WHERE kind='ACCEPTED' AND post_id=$1 ORDER BY comment_version,id",[postId])).rows as {id:string;comment_id:string;recipient_id:string;invalidated:boolean;state:string}[];}
describe('采纳站内通知',()=>{
 it('采纳入队答主，投递幂等，准确读取答案，撤销后旧通知失效',async()=>{
  const author=await account(),answerer=await account(),other=await account(),post=await publishedPost(author),id=await approved(answerer,post.id,'有效答案'),key=randomUUID();await drain();expect((await decide(author,post.id,0,'ACCEPT',id,key)).statusCode).toBe(200);expect(await acceptanceEvents(post.id)).toMatchObject([{comment_id:id,recipient_id:answerer.id,state:'PENDING'}]);await drain();await drain();const page=(await list(answerer)).json().data;expect(page.items).toHaveLength(1);const item=page.items[0];expect(item).toMatchObject({kind:'ACCEPTED',available:true,unread:true});expect((await target(answerer,item.id)).json().data).toMatchObject({id,postId:post.id,body:'有效答案'});expect((await target(other,item.id)).statusCode).toBe(404);expect((await action(answerer,item.id,'open')).json().data).toEqual({available:true,postId:post.id,commentId:id});
  expect((await decide(author,post.id,1,'CLEAR')).statusCode).toBe(200);expect((await list(answerer)).json().data.items[0]).toMatchObject({kind:'ACCEPTED',available:false,unread:false});expect((await summary(answerer)).json().data.unreadCount).toBe(0);expect((await target(answerer,item.id)).statusCode).toBe(404);expect((await action(answerer,item.id,'open')).json().data).toEqual({available:false});
  expect((await decide(author,post.id,0,'ACCEPT',id,key)).statusCode).toBe(200);await drain();expect(await acceptanceEvents(post.id)).toHaveLength(1);
 });
 it('撤销前未消费的旧事件跳过，同一答案再采纳或改选产生新通知',async()=>{
  const author=await account(),a=await account(),b=await account(),post=await publishedPost(author),one=await approved(a,post.id,'候选一'),two=await approved(b,post.id,'候选二');await drain();
  expect((await decide(author,post.id,0,'ACCEPT',one)).statusCode).toBe(200);expect((await decide(author,post.id,1,'CLEAR')).statusCode).toBe(200);await drain();expect(await acceptanceEvents(post.id)).toMatchObject([{state:'SKIPPED',invalidated:true}]);expect((await list(a)).json().data.items).toHaveLength(0);
  expect((await decide(author,post.id,2,'ACCEPT',one)).statusCode).toBe(200);await drain();expect((await list(a)).json().data.items).toMatchObject([{kind:'ACCEPTED',available:true}]);expect((await decide(author,post.id,3,'CLEAR')).statusCode).toBe(200);expect((await decide(author,post.id,4,'ACCEPT',two)).statusCode).toBe(200);await drain();expect((await list(a)).json().data.items[0]).toMatchObject({available:false,unread:false});expect((await list(b)).json().data.items[0]).toMatchObject({kind:'ACCEPTED',available:true});expect(await acceptanceEvents(post.id)).toHaveLength(3);
 });
 it('自答与直接标记解决不生成采纳通知',async()=>{
  const author=await account(),post=await publishedPost(author),own=await approved(author,post.id,'自己的回答');await drain();expect((await decide(author,post.id,0,'ACCEPT',own)).statusCode).toBe(200);expect((await decide(author,post.id,1,'CLEAR')).statusCode).toBe(200);expect((await decide(author,post.id,2,'RESOLVE')).statusCode).toBe(200);await drain();expect(await acceptanceEvents(post.id)).toHaveLength(0);
 });
 it('答案隐藏/撤回、双方拉黑及停用会使采纳通知失效',async()=>{
  for(const mode of ['hide','withdraw','block','inactive'] as const){const author=await account(),answerer=await account(),post=await publishedPost(author),id=await approved(answerer,post.id,'待失效答案');await drain();expect((await decide(author,post.id,0,'ACCEPT',id)).statusCode).toBe(200);await drain();const note=(await list(answerer)).json().data.items[0];expect(note).toMatchObject({kind:'ACCEPTED',available:true});
   if(mode==='hide')expect((await review(operator,id,'hide',2)).statusCode).toBe(200);if(mode==='withdraw')expect((await app.inject({method:'POST',url:`/api/v1/me/comments/${id}/withdraw`,headers:headers(answerer),payload:{expectedVersion:2}})).statusCode).toBe(200);if(mode==='block')expect((await app.inject({method:'PUT',url:'/api/v1/me/blocks/'+author.id,headers:headers(answerer),payload:{}})).statusCode).toBe(200);if(mode==='inactive')await db.query("UPDATE users SET status='DELETION_PENDING' WHERE id=$1",[author.id]);
   expect((await list(answerer)).json().data.items[0]).toMatchObject({available:false,unread:false});expect((await target(answerer,note.id)).statusCode).toBe(404);expect((await summary(answerer)).json().data.unreadCount).toBe(0);
  }
 });
 it('答主暂停通知期间不入队，待投递暂停后不复活',async()=>{
  const author=await account(),a=await account(),post=await publishedPost(author),id=await approved(a,post.id,'暂停接收答案');await drain();await db.query('UPDATE users SET notifications_suspended=true WHERE id=$1',[a.id]);expect((await decide(author,post.id,0,'ACCEPT',id)).statusCode).toBe(200);expect(await acceptanceEvents(post.id)).toHaveLength(0);await db.query('UPDATE users SET notifications_suspended=false WHERE id=$1',[a.id]);expect((await decide(author,post.id,1,'CLEAR')).statusCode).toBe(200);expect((await decide(author,post.id,2,'ACCEPT',id)).statusCode).toBe(200);await db.query('UPDATE users SET notifications_suspended=true WHERE id=$1',[a.id]);await db.query('UPDATE users SET notifications_suspended=false WHERE id=$1',[a.id]);await drain();expect(await acceptanceEvents(post.id)).toMatchObject([{invalidated:true,state:'SKIPPED'}]);expect((await list(a)).json().data.items).toHaveLength(0);
 });
});
