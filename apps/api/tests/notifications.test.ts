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


const list=(a:Actor,query='')=>app.inject({method:'GET',url:'/api/v1/me/notifications?category=INTERACTION'+(query?'&'+query.slice(1):''),headers:{cookie:a.cookie,'x-expected-account':a.id}});
const target=(a:Actor,id:string)=>app.inject({method:'GET',url:`/api/v1/me/notifications/${id}/target`,headers:{cookie:a.cookie,'x-expected-account':a.id}});
const summary=(a:Actor)=>app.inject({method:'GET',url:'/api/v1/me/notifications/summary',headers:{cookie:a.cookie,'x-expected-account':a.id}});
const action=(a:Actor,id:string,act:'read'|'open')=>app.inject({method:'POST',url:`/api/v1/me/notifications/${id}/${act}`,headers:headers(a),payload:{}});
async function events(){return (await db.query('SELECT * FROM reply_notification_events ORDER BY id',[])).rows as {id:string;comment_id:string;recipient_id:string;state:string}[];}
async function drain(){for(let i=0;i<100&&await consumeReplyNotification(db);i++);}
describe('回复站内通知',()=>{
 it('待审无通知，批准事务入队，worker去重并返回通用通知与打开跳转',async()=>{
  const author=await account(),a=await account(),other=await account(),post=await publishedPost(author),id=await submitted(a,post.id,'隔离回复正文');expect((await events()).filter(e=>e.comment_id===id)).toHaveLength(0);
  expect((await review(operator,id,'approve')).statusCode).toBe(200);expect((await events()).filter(e=>e.comment_id===id)).toMatchObject([{recipient_id:author.id,state:'PENDING'}]);await drain();await drain();
  const page=(await list(author)).json().data;expect(page.items).toHaveLength(1);const notice=page.items[0];expect(notice).toMatchObject({kind:'REPLY',available:true,unread:true});expect(Object.keys(notice).sort()).toEqual(['available','createdAt','id','kind','syncPosition','unread']);expect((await summary(author)).json().data.unreadCount).toBe(2);expect((await list(other)).json().data.items).toHaveLength(0);expect((await action(other,notice.id,'open')).statusCode).toBe(404);expect((await target(other,notice.id)).statusCode).toBe(404);expect((await target(author,notice.id)).json().data).toMatchObject({id,postId:post.id,body:'隔离回复正文'});
  expect((await action(author,notice.id,'open')).json().data).toEqual({available:true,postId:post.id,commentId:id});expect((await summary(author)).json().data.unreadCount).toBe(1);expect((await action(author,notice.id,'read')).json().data.unread).toBe(false);expect((await action(author,notice.id,'read')).json().data.unread).toBe(false);await expect(db.query('UPDATE inbox_notifications SET read_at=NULL WHERE id=$1',[notice.id])).rejects.toThrow();
 });
 it('二级回复发给准确父作者，自评不发，重复审核不重复',async()=>{
  const author=await account(),a=await account(),b=await account(),post=await publishedPost(author),root=await approved(a,post.id,'主评论');await drain();const before=(await list(author)).json().data.items.length;
  const child=await approved(b,post.id,'回复主评论',root);await drain();expect((await events()).filter(e=>e.comment_id===child)).toMatchObject([{recipient_id:a.id,state:'DONE'}]);const childNotice=(await list(a)).json().data.items;expect(childNotice).toHaveLength(1);expect((await target(a,childNotice[0].id)).json().data).toMatchObject({id:child,postId:post.id,body:'回复主评论',parentId:root});expect((await list(author)).json().data.items).toHaveLength(before);
  const self=await approved(a,post.id,'回复自己',root);expect((await events()).filter(e=>e.comment_id===self)).toHaveLength(0);
  expect((await review(operator,child,'hide',2)).statusCode).toBe(200);expect((await review(operator,child,'restore',3)).statusCode).toBe(200);expect((await review(operator,child,'approve',4)).statusCode).toBe(200);await drain();expect((await events()).filter(e=>e.comment_id===child)).toHaveLength(1);expect((await list(a)).json().data.items).toHaveLength(1);
 });
 it('隐藏、拉黑、停用使通知失效，不泄漏目标、不计未读，旧事件跳过',async()=>{
  const author=await account(),a=await account(),post=await publishedPost(author),id=await approved(a,post.id,'将被隐藏的评论');await drain();let notice=(await list(author)).json().data.items[0];expect((await review(operator,id,'hide',2)).statusCode).toBe(200);notice=(await list(author)).json().data.items[0];expect(notice).toMatchObject({available:false,unread:false});expect((await summary(author)).json().data.unreadCount).toBe(1);expect((await list(author,'?unread=true')).json().data.items).toHaveLength(0);expect((await action(author,notice.id,'open')).json().data).toEqual({available:false});expect((await target(author,notice.id)).statusCode).toBe(404);
  const old=await approved(a,post.id,'旧事件待消费');expect((await review(operator,old,'hide',2)).statusCode).toBe(200);await drain();expect((await events()).filter(e=>e.comment_id===old)).toMatchObject([{state:'SKIPPED'}]);
  const active=await approved(a,post.id,'拉黑前回复');await drain();expect((await app.inject({method:'PUT',url:'/api/v1/me/blocks/'+a.id,headers:headers(author),payload:{}})).statusCode).toBe(200);expect((await summary(author)).json().data.unreadCount).toBe(1);expect((await list(author)).json().data.items.every((x:{available:boolean})=>!x.available)).toBe(true);expect((await app.inject({method:'DELETE',url:'/api/v1/me/blocks/'+a.id,headers:headers(author),payload:{}})).statusCode).toBe(200);expect((await list(author)).json().data.items.every((x:{available:boolean})=>!x.available)).toBe(true);
  await db.query("UPDATE users SET status='DELETION_PENDING' WHERE id=$1",[a.id]);expect((await list(author)).json().data.items.every((x:{available:boolean})=>!x.available)).toBe(true);expect((await events()).some(e=>e.comment_id===active)).toBe(true);
 });
 it('私有接口验证账号和CSRF，游标签名绑定账号与未读筛选',async()=>{
  const author=await account(),a=await account(),other=await account(),post=await publishedPost(author),actors=[a,await account(),await account()];for(let i=0;i<21;i++)await approved(actors[i%3],post.id,'分页评论'+i);await drain();const first=(await list(author)).json().data;expect(first.items).toHaveLength(20);expect(first.hasMore).toBe(true);expect((await list(author,'?cursor='+encodeURIComponent(first.nextCursor))).json().data.items).toHaveLength(1);expect((await list(other,'?cursor='+encodeURIComponent(first.nextCursor))).statusCode).toBe(400);expect((await list(author,'?unread=true&cursor='+encodeURIComponent(first.nextCursor))).statusCode).toBe(400);expect((await list(author,'?cursor='+encodeURIComponent(first.nextCursor+'0'))).statusCode).toBe(400);
  const url=`/api/v1/me/notifications/${first.items[0].id}/read`,h=headers(author),payload={};expect((await app.inject({method:'POST',url,headers:{...h,origin:'https://evil.example'},payload})).statusCode).toBe(403);expect((await app.inject({method:'POST',url,headers:{...h,'x-csrf-token':'invalid'},payload})).statusCode).toBe(403);expect((await app.inject({method:'POST',url,headers:{...h,'x-expected-account':other.id},payload})).statusCode).toBe(412);
 },30000);
 it('暂停通知使待投递事件跳过，恢复后不复活；数据库拒绝伪造/篡改通知',async()=>{
  const author=await account(),actor=await account(),other=await account(),post=await publishedPost(author),id=await approved(actor,post.id,'等待投递');let event=(await events()).find(e=>e.comment_id===id)!;
  await db.query('UPDATE users SET notifications_suspended=true WHERE id=$1',[author.id]);event=(await events()).find(e=>e.comment_id===id)!;expect(event.state).toBe('SKIPPED');await db.query('UPDATE users SET notifications_suspended=false WHERE id=$1',[author.id]);await drain();expect((await list(author)).json().data.items).toHaveLength(0);
  await expect(db.query('UPDATE reply_notification_events SET invalidated=false WHERE id=$1',[event.id])).rejects.toThrow();await expect(db.query('UPDATE reply_notification_events SET recipient_id=$2 WHERE id=$1',[event.id,other.id])).rejects.toThrow();
  const live=await approved(actor,post.id,'正常投递');await drain();const row=(await events()).find(e=>e.comment_id===live)!;await expect(db.query('INSERT INTO inbox_notifications(event_id,owner_id) VALUES($1,$2)',[row.id,other.id])).rejects.toThrow();
 });

 it('帖子隐藏后重审不使旧消息复活',async()=>{
  const author=await account(),actor=await account(),post=await publishedPost(author),id=await approved(actor,post.id,'父帖隐藏检查');await drain();const notice=(await list(author)).json().data.items[0];
  const moderate=(action:string,expectedVersion:number)=>backend.inject({method:'POST',url:`/api/admin/v1/post-reviews/${post.caseId}/${action}`,headers:adminHeaders(operator),payload:{expectedVersion,reason:'隔离审核'}});
  expect((await moderate('hide',2)).statusCode).toBe(200);expect((await target(author,notice.id)).statusCode).toBe(404);expect((await moderate('restore',3)).statusCode).toBe(200);expect((await moderate('approve',4)).statusCode).toBe(200);expect((await list(author)).json().data.items[0]).toMatchObject({available:false,unread:false});expect((await target(author,notice.id)).statusCode).toBe(404);expect((await events()).find(e=>e.comment_id===id)).toMatchObject({invalidated:true});
 });

 it('互动批量已读覆盖未加载分页与两种通知，重试不影响后到消息',async()=>{
  const owner=await account(),actor=await account(),other=await account(),post=await publishedPost(owner);
  const actors=[actor,await account(),await account()];const replies:string[]=[];for(let i=0;i<21;i++)replies.push(await approved(actors[i%3],post.id,'批量已读评论'+i));await drain();
  const otherPost=await publishedPost(actor),answer=await approved(owner,otherPost.id,'可被采纳的答案');await drain();
  const accept=await app.inject({method:'POST',url:`/api/v1/me/posts/${otherPost.id}/resolution`,headers:headers(actor),payload:{expectedVersion:0,action:'ACCEPT',commentId:answer}});expect(accept.statusCode).toBe(200);await drain();
  expect((await review(operator,replies[0],'hide',2)).statusCode).toBe(200);
  const page=(await list(owner)).json().data;expect(page.items).toHaveLength(20);expect(page.hasMore).toBe(true);expect(page.items.some((v:{kind:string})=>v.kind==='ACCEPTED')).toBe(true);expect(typeof page.readThrough).toBe('string');
  const otherBefore=(await list(actor)).json().data;expect(otherBefore.items.some((v:{unread:boolean})=>v.unread)).toBe(true);
  await approved(other,post.id,'快照之后的新评论');await drain();
  const payload={category:'INTERACTION',readThrough:page.readThrough},url='/api/v1/me/notifications/read-all';
  const result=await app.inject({method:'POST',url,headers:headers(owner),payload});expect(result.statusCode).toBe(200);expect(result.json().data.markedCount).toBe(22);
  const rows=await db.query('SELECT id,read_at FROM inbox_notifications WHERE owner_id=$1 AND event_id IS NOT NULL ORDER BY sequence',[owner.id]);expect(rows.rows).toHaveLength(23);
  expect(rows.rows.slice(0,22).every((v:any)=>v.read_at!==null)).toBe(true);expect((rows.rows[22] as {read_at:Date|null}).read_at).toBeNull();
  const before=rows.rows.map((v:any)=>v.read_at===null?null:new Date(v.read_at).toISOString());
  const retry=await app.inject({method:'POST',url,headers:headers(owner),payload});expect(retry.statusCode).toBe(200);expect(retry.json().data.markedCount).toBe(0);
  const after=await db.query('SELECT read_at FROM inbox_notifications WHERE owner_id=$1 AND event_id IS NOT NULL ORDER BY sequence',[owner.id]);expect(after.rows.map((v:any)=>v.read_at===null?null:new Date(v.read_at).toISOString())).toEqual(before);
  expect((await summary(owner)).json().data.unreadCount).toBe(2);expect((await list(actor)).json().data.items).toEqual(otherBefore.items);
 },30000);

 it('批量已读校验账号、来源、CSRF、请求结构和签名快照',async()=>{
  const owner=await account(),other=await account(),post=await publishedPost(owner);await approved(other,post.id,'认证边界');await drain();
  const token=(await list(owner)).json().data.readThrough,url='/api/v1/me/notifications/read-all',h=headers(owner),payload={category:'INTERACTION',readThrough:token};
  const sendAll=(input:Record<string,unknown>,extra:Record<string,string>={})=>app.inject({method:'POST',url,headers:{...h,...extra},payload:input});
  expect((await sendAll(payload,{origin:'https://evil.example'})).statusCode).toBe(403);expect((await sendAll(payload,{'x-csrf-token':'invalid'})).statusCode).toBe(403);expect((await sendAll(payload,{'x-expected-account':other.id})).statusCode).toBe(412);
  expect((await app.inject({method:'POST',url,headers:headers(other),payload})).statusCode).toBe(400);
  for(const invalid of [{},{...payload,category:'SYSTEM'},{...payload,extra:true},{...payload,readThrough:token+'0'},{...payload,readThrough:''},{...payload,readThrough:123}])expect((await sendAll(invalid)).statusCode).toBe(400);
  expect((await sendAll(payload,{cookie:'lumi_csrf='+csrf})).statusCode).toBe(401);expect((await summary(owner)).json().data.unreadCount).toBe(2);
 });

});


describe('互动通知类型设置',()=>{
 const url='/api/v1/me/notifications/preferences';
 const preferences=(actor:Actor)=>app.inject({method:'GET',url,headers:{cookie:actor.cookie,'x-expected-account':actor.id}});
 const change=(actor:Actor,payload:Record<string,unknown>,extra:Record<string,string>={})=>app.inject({method:'PUT',url,headers:{...headers(actor),...extra},payload});
 const decide=(actor:Actor,postId:string,expectedVersion:number,commentId:string)=>app.inject({method:'POST',url:`/api/v1/me/posts/${postId}/resolution`,headers:headers(actor),payload:{expectedVersion,action:'ACCEPT',commentId}});

 it('默认开启，按账号保存，重复请求安全且并发冲突被拒绝',async()=>{
  const owner=await account(),other=await account();
  expect((await preferences(owner)).json().data).toEqual({replyEnabled:true,acceptedEnabled:true,version:0});
  const noChange={replyEnabled:true,acceptedEnabled:true,expectedVersion:0};
  expect((await change(owner,noChange)).json().data).toEqual({replyEnabled:true,acceptedEnabled:true,version:0});
  const replyOff={replyEnabled:false,acceptedEnabled:true,expectedVersion:0};
  expect((await change(owner,replyOff)).json().data).toEqual({replyEnabled:false,acceptedEnabled:true,version:1});
  expect((await change(owner,replyOff)).json().data).toEqual({replyEnabled:false,acceptedEnabled:true,version:1});
  expect((await preferences(owner)).json().data).toEqual({replyEnabled:false,acceptedEnabled:true,version:1});
  expect((await preferences(other)).json().data).toEqual({replyEnabled:true,acceptedEnabled:true,version:0});
  expect((await change(owner,{replyEnabled:true,acceptedEnabled:false,expectedVersion:0})).statusCode).toBe(409);
  expect((await change(owner,{replyEnabled:false,acceptedEnabled:false,expectedVersion:1})).json().data).toEqual({replyEnabled:false,acceptedEnabled:false,version:2});
  expect((await change(owner,replyOff)).statusCode).toBe(409);
 });

 it('请求校验会话、预期账号、来源和字段',async()=>{
  const owner=await account(),other=await account(),payload={replyEnabled:false,acceptedEnabled:true,expectedVersion:0};
  expect((await change(owner,payload,{origin:'https://evil.example'})).statusCode).toBe(403);
  expect((await change(owner,payload,{'x-csrf-token':'invalid'})).statusCode).toBe(403);
  expect((await change(owner,payload,{'x-expected-account':other.id})).statusCode).toBe(412);
  expect((await change(owner,payload,{cookie:'lumi_csrf='+csrf})).statusCode).toBe(401);
  expect((await app.inject({method:'GET',url,headers:{cookie:owner.cookie,'x-expected-account':other.id}})).statusCode).toBe(412);
  for(const invalid of [{},{...payload,replyEnabled:'false'},{...payload,acceptedEnabled:null},{...payload,expectedVersion:-1},{...payload,expectedVersion:0.1},{...payload,expectedVersion:2147483648},{...payload,other:true}]){
   expect((await change(owner,invalid)).statusCode).toBe(400);
  }
  expect((await preferences(owner)).json().data).toEqual({replyEnabled:true,acceptedEnabled:true,version:0});
 });

 it('关闭回复后跳过待投递与关闭期间事件，重新开启不补发，并保留旧通知和采纳通知',async()=>{
  const owner=await account(),a=await account(),b=await account(),post=await publishedPost(owner);
  const old=await approved(a,post.id,'已投递回复');await drain();
  const oldNotice=(await list(owner)).json().data.items[0];
  expect(oldNotice).toMatchObject({kind:'REPLY',available:true,unread:true});
  const pending=await approved(b,post.id,'关闭前待投递回复');
  expect((await events()).find(e=>e.comment_id===pending)?.state).toBe('PENDING');
  expect((await change(owner,{replyEnabled:false,acceptedEnabled:true,expectedVersion:0})).statusCode).toBe(200);
  expect((await events()).find(e=>e.comment_id===pending)?.state).toBe('SKIPPED');
  const suppressed=await approved(a,post.id,'关闭期间回复');
  expect((await events()).find(e=>e.comment_id===suppressed)?.state).toBe('SKIPPED');

  const anotherPost=await publishedPost(b),answer=await approved(owner,anotherPost.id,'仍接收采纳的答案');
  expect((await decide(b,anotherPost.id,0,answer)).statusCode).toBe(200);await drain();
  expect((await list(owner)).json().data.items).toMatchObject([{kind:'ACCEPTED',available:true,unread:true},{id:oldNotice.id,kind:'REPLY',available:true,unread:true}]);
  expect((await target(owner,oldNotice.id)).json().data.id).toBe(old);

  expect((await change(owner,{replyEnabled:true,acceptedEnabled:true,expectedVersion:1})).statusCode).toBe(200);
  await drain();expect((await events()).find(e=>e.comment_id===pending)?.state).toBe('SKIPPED');
  expect((await events()).find(e=>e.comment_id===suppressed)?.state).toBe('SKIPPED');
  const later=await approved(b,post.id,'重新开启后的回复');await drain();
  expect((await events()).find(e=>e.comment_id===later)?.state).toBe('DONE');
  expect((await list(owner)).json().data.items).toHaveLength(3);
 },30000);

 it('关闭采纳独立于回复，关闭前和关闭期间的采纳不在重新开启后补发',async()=>{
  const owner=await account(),a=await account(),b=await account(),c=await account();
  const firstPost=await publishedPost(a),firstAnswer=await approved(owner,firstPost.id,'关闭前采纳答案');
  expect((await decide(a,firstPost.id,0,firstAnswer)).statusCode).toBe(200);
  const firstEvent=(await events()).find(e=>e.comment_id===firstAnswer&&e.recipient_id===owner.id)!;
  expect(firstEvent.state).toBe('PENDING');
  expect((await change(owner,{replyEnabled:true,acceptedEnabled:false,expectedVersion:0})).statusCode).toBe(200);
  expect((await events()).find(e=>e.id===firstEvent.id)?.state).toBe('SKIPPED');
  const secondPost=await publishedPost(b),secondAnswer=await approved(owner,secondPost.id,'关闭期间采纳答案');
  expect((await decide(b,secondPost.id,0,secondAnswer)).statusCode).toBe(200);
  const suppressed=(await events()).find(e=>e.comment_id===secondAnswer&&e.recipient_id===owner.id)!;
  expect(suppressed.state).toBe('SKIPPED');
  const ownPost=await publishedPost(owner),reply=await approved(c,ownPost.id,'采纳关闭但回复开启');await drain();
  expect((await events()).find(e=>e.comment_id===reply)?.state).toBe('DONE');
  expect((await list(owner)).json().data.items).toMatchObject([{kind:'REPLY',available:true,unread:true}]);
  expect((await change(owner,{replyEnabled:true,acceptedEnabled:true,expectedVersion:1})).statusCode).toBe(200);await drain();
  expect((await events()).find(e=>e.id===firstEvent.id)?.state).toBe('SKIPPED');
  expect((await events()).find(e=>e.id===suppressed.id)?.state).toBe('SKIPPED');
  const thirdPost=await publishedPost(c),thirdAnswer=await approved(owner,thirdPost.id,'重新开启后的采纳答案');
  expect((await decide(c,thirdPost.id,0,thirdAnswer)).statusCode).toBe(200);await drain();
  expect((await list(owner)).json().data.items).toMatchObject([{kind:'ACCEPTED',available:true,unread:true},{kind:'REPLY',available:true,unread:true}]);
 },30000);
});
