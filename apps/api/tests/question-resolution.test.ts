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
 app=await createApiApplication(AppModule.configure({channel:'smtp',environment:'test'},auth,undefined,new BlockService(db,auth,settings.sourceKey,settings.namespace),new QuestionService(db,auth,settings.sourceKey,settings.namespace),undefined,posts,undefined,undefined,undefined,new CommentService(db,auth,posts,settings.sourceKey,settings.namespace),undefined,new QuestionResolutionService(db,auth,posts)));
 backend=await createApiApplication(AdminModule.configure(admin,undefined,new AdminPostReviewService(db,admin),undefined,undefined,new AdminCommentService(db,admin,posts,adminSettings.signingKey,adminSettings.namespace)),undefined,'api/admin/v1');
 csrf=(await app.inject({method:'GET',url:'/api/v1/auth/config'})).json().data.csrfToken;adminCsrf=(await backend.inject({method:'GET',url:'/api/admin/v1/auth/config'})).json().data.csrfToken;operator=await reviewer();
},30000);
afterAll(async()=>{await backend?.close();await app?.close();});
async function publishedPost(author:Actor){const created=await app.inject({method:'POST',url:'/api/v1/posts',headers:headers(author),payload:{type:'QUESTION',title:'评论测试公开分享',body:'这是供评论测试的公开分享正文。',version:'版本未说明'}});expect(created.statusCode).toBe(201);const id=created.json().data.id;const cases=await db.query('SELECT id FROM post_review_cases WHERE post_id=$1',[id]);const caseId=(cases.rows[0] as {id:string}).id;const approved=await backend.inject({method:'POST',url:`/api/admin/v1/post-reviews/${caseId}/approve`,headers:adminHeaders(operator),payload:{expectedVersion:1,reason:'隔离审核'}});expect(approved.statusCode).toBe(200);return {id,caseId};}
const send=(a:Actor,postId:string,body:string,parentId?:string,key=randomUUID())=>app.inject({method:'POST',url:`/api/v1/posts/${postId}/comments`,headers:headers(a,key),payload:{body,...(parentId?{parentId}:{})}});
const read=(postId:string,root?:string)=>app.inject({method:'GET',url:`/api/v1/posts/${postId}/comments`+(root?'?root='+root:'')});
const review=(who:Reviewer,id:string,action:string,expectedVersion=1)=>backend.inject({method:'POST',url:`/api/admin/v1/comment-reviews/${id}/${action}`,headers:adminHeaders(who),payload:{expectedVersion,reason:'隔离审核评论'}});
const withdraw=(a:Actor,id:string,expectedVersion:number)=>app.inject({method:'POST',url:`/api/v1/me/comments/${id}/withdraw`,headers:headers(a),payload:{expectedVersion}});
async function submitted(a:Actor,postId:string,body:string,parentId?:string){const r=await send(a,postId,body,parentId);expect(r.statusCode).toBe(201);return r.json().data.id as string;}
async function approved(a:Actor,postId:string,body:string,parentId?:string){const id=await submitted(a,postId,body,parentId);expect((await review(operator,id,'approve')).statusCode).toBe(200);return id;}

const publicResolution=(postId:string)=>app.inject({method:'GET',url:`/api/v1/posts/${postId}/resolution`});
const myResolution=(a:Actor,postId:string)=>app.inject({method:'GET',url:`/api/v1/me/posts/${postId}/resolution`,headers:{cookie:a.cookie,'x-expected-account':a.id}});
const decideResolution=(a:Actor,postId:string,expectedVersion:number,action:'ACCEPT'|'CLEAR'|'RESOLVE',commentId?:string,key=randomUUID())=>app.inject({method:'POST',url:`/api/v1/me/posts/${postId}/resolution`,headers:headers(a,key),payload:{expectedVersion,action,...(commentId?{commentId}:{})}});

describe('提问解决与采纳',()=>{
 it('仅提问作者可以管理，写操作受身份、Origin与CSRF保护',async()=>{
  const author=await account(),answerer=await account(),outsider=await account(),post=await publishedPost(author),id=await approved(answerer,post.id,'有效回答');
  const initial=await publicResolution(post.id);expect(initial.statusCode).toBe(200);expect(initial.json().data).toMatchObject({postId:post.id,version:0,resolved:false,acceptedCommentId:null});expect(initial.json().data).not.toHaveProperty('canManage');
  expect((await myResolution(author,post.id)).json().data.canManage).toBe(true);expect((await myResolution(outsider,post.id)).json().data.canManage).toBe(false);
  expect((await decideResolution(outsider,post.id,0,'ACCEPT',id)).statusCode).toBe(403);
  const body={expectedVersion:0,action:'ACCEPT',commentId:id},valid=headers(author);
  expect((await app.inject({method:'POST',url:`/api/v1/me/posts/${post.id}/resolution`,headers:{...valid,origin:'https://evil.example'},payload:body})).statusCode).toBe(403);
  expect((await app.inject({method:'POST',url:`/api/v1/me/posts/${post.id}/resolution`,headers:{...valid,'x-csrf-token':'invalid'},payload:body})).statusCode).toBe(403);
  expect((await app.inject({method:'POST',url:`/api/v1/me/posts/${post.id}/resolution`,headers:{...valid,cookie:'lumi_csrf='+csrf},payload:body})).statusCode).toBe(401);
  expect((await app.inject({method:'POST',url:`/api/v1/me/posts/${post.id}/resolution`,headers:{...valid,'x-expected-account':outsider.id},payload:body})).statusCode).toBe(412);
  expect((await publicResolution(post.id)).json().data).toMatchObject({version:0,resolved:false,acceptedCommentId:null});
 });
 it('采纳、取消采纳和自行解决有条件更新；自答仅标记解决不作为采纳',async()=>{
  const author=await account(),answerer=await account(),post=await publishedPost(author),answer=await approved(answerer,post.id,'有用回答'),own=await approved(author,post.id,'作者自答');
  const accepted=await decideResolution(author,post.id,0,'ACCEPT',answer);expect(accepted.statusCode).toBe(200);expect(accepted.json().data).toMatchObject({version:1,resolved:true,acceptedCommentId:answer});
  expect((await decideResolution(author,post.id,0,'CLEAR')).statusCode).toBe(409);expect((await decideResolution(author,post.id,1,'CLEAR')).json().data).toMatchObject({version:2,resolved:false,acceptedCommentId:null});
  expect((await decideResolution(author,post.id,2,'RESOLVE')).json().data).toMatchObject({version:3,resolved:true,acceptedCommentId:null});expect((await publicResolution(post.id)).json().data).toMatchObject({version:3,resolved:true,acceptedCommentId:null});
  expect((await decideResolution(author,post.id,3,'CLEAR')).statusCode).toBe(200);expect((await decideResolution(author,post.id,4,'ACCEPT',own)).json().data).toMatchObject({version:5,resolved:true,acceptedCommentId:null});
 });
 it('不能采纳跨题、待审、已停用或拉黑回答，也不能绕过版本冲突',async()=>{
  const author=await account(),answerer=await account(),other=await account(),post=await publishedPost(author),otherPost=await publishedPost(author);
  const foreign=await approved(answerer,otherPost.id,'另一题的回答'),pending=await submitted(answerer,post.id,'待审核回答');expect((await decideResolution(author,post.id,0,'ACCEPT',foreign)).statusCode).toBeGreaterThanOrEqual(400);expect((await decideResolution(author,post.id,0,'ACCEPT',pending)).statusCode).toBeGreaterThanOrEqual(400);
  const id=await approved(other,post.id,'拉黑作者回答');expect((await app.inject({method:'PUT',url:'/api/v1/me/blocks/'+author.id,headers:headers(other),payload:{}})).statusCode).toBe(200);expect((await decideResolution(author,post.id,0,'ACCEPT',id)).statusCode).toBeGreaterThanOrEqual(400);
  expect((await review(operator,pending,'approve')).statusCode).toBe(200);await db.query("UPDATE users SET status='DELETION_PENDING' WHERE id=$1",[answerer.id]);expect((await decideResolution(author,post.id,0,'ACCEPT',pending)).statusCode).toBeGreaterThanOrEqual(400);
  expect((await publicResolution(post.id)).json().data).toMatchObject({version:0,resolved:false,acceptedCommentId:null});
 });
 it('同版本竞争只有一个结果，幂等同体重放，异体冲突',async()=>{
  const author=await account(),a=await account(),b=await account(),post=await publishedPost(author),one=await approved(a,post.id,'候选回答一'),two=await approved(b,post.id,'候选回答二');
  const results=await Promise.all([decideResolution(author,post.id,0,'ACCEPT',one),decideResolution(author,post.id,0,'ACCEPT',two)]);expect(results.map(r=>r.statusCode).sort()).toEqual([200,409]);
  const key=randomUUID(),cleared=await decideResolution(author,post.id,1,'CLEAR',undefined,key);expect(cleared.statusCode).toBe(200);expect((await decideResolution(author,post.id,1,'CLEAR',undefined,key)).statusCode).toBe(200);expect((await decideResolution(author,post.id,1,'RESOLVE',undefined,key)).statusCode).toBe(409);
 });
 it('采纳后评论撤回或隐藏立即失效，恢复审核不自动恢复采纳',async()=>{
  const author=await account(),a=await account(),b=await account(),post=await publishedPost(author),one=await approved(a,post.id,'准备隐藏的回答'),two=await approved(b,post.id,'准备撤回的回答');
  const key=randomUUID();expect((await decideResolution(author,post.id,0,'ACCEPT',one,key)).statusCode).toBe(200);expect((await review(operator,one,'hide',2)).statusCode).toBe(200);
  let state=(await publicResolution(post.id)).json().data;expect(state).toMatchObject({resolved:false,acceptedCommentId:null});expect(state.version).toBeGreaterThan(1);
  expect((await db.query('SELECT action FROM question_resolution_events WHERE post_id=$1 ORDER BY version',[post.id])).rows).toEqual([{action:'ACCEPT'},{action:'INVALIDATE'}]);
  expect((await decideResolution(author,post.id,0,'ACCEPT',one,key)).json().data).toMatchObject({resolved:false,acceptedCommentId:null});
  expect((await review(operator,one,'restore',3)).statusCode).toBe(200);expect((await review(operator,one,'approve',4)).statusCode).toBe(200);expect((await publicResolution(post.id)).json().data).toMatchObject({resolved:false,acceptedCommentId:null});
  expect((await decideResolution(author,post.id,state.version,'ACCEPT',two)).statusCode).toBe(200);expect((await withdraw(b,two,2)).statusCode).toBe(200);state=(await publicResolution(post.id)).json().data;expect(state).toMatchObject({resolved:false,acceptedCommentId:null});
  expect((await read(post.id)).body).not.toContain('准备撤回的回答');
 });
 it('采纳回答作者停用、帖子隐藏后不泄漏有效采纳，恢复帖子不自动复活',async()=>{
  const author=await account(),answerer=await account(),post=await publishedPost(author),id=await approved(answerer,post.id,'停用作者回答');
  expect((await decideResolution(author,post.id,0,'ACCEPT',id)).statusCode).toBe(200);await db.query("UPDATE users SET status='DELETION_PENDING' WHERE id=$1",[answerer.id]);expect((await publicResolution(post.id)).json().data).toMatchObject({resolved:false,acceptedCommentId:null});
  expect((await backend.inject({method:'POST',url:`/api/admin/v1/post-reviews/${post.caseId}/hide`,headers:adminHeaders(operator),payload:{expectedVersion:2,reason:'隔离隐藏'}})).statusCode).toBe(200);expect((await publicResolution(post.id)).statusCode).toBe(404);expect((await decideResolution(author,post.id,1,'RESOLVE')).statusCode).toBe(404);
 });
 it('非提问类型不提供提问解决状态',async()=>{
  const author=await account(),created=await app.inject({method:'POST',url:'/api/v1/posts',headers:headers(author),payload:{type:'CHAT',title:'闲聊',body:'一条用于类型检查的闲聊。',version:'版本未说明'}});expect(created.statusCode).toBe(201);const id=created.json().data.id,cases=await db.query('SELECT id FROM post_review_cases WHERE post_id=$1',[id]),caseId=(cases.rows[0] as {id:string}).id;
  expect((await backend.inject({method:'POST',url:`/api/admin/v1/post-reviews/${caseId}/approve`,headers:adminHeaders(operator),payload:{expectedVersion:1,reason:'隔离审核'}})).statusCode).toBe(200);
  expect((await publicResolution(id)).statusCode).toBeGreaterThanOrEqual(400);expect((await decideResolution(author,id,0,'RESOLVE')).statusCode).toBeGreaterThanOrEqual(400);
 });
 it('拉黑答案作者或隐藏帖子产生失效事件，解除拉黑及重审批准不复活',async()=>{
  const author=await account(),answerer=await account(),post=await publishedPost(author),id=await approved(answerer,post.id,'拉黑后的采纳回答');
  expect((await decideResolution(author,post.id,0,'ACCEPT',id)).statusCode).toBe(200);
  const relation=(method:'PUT'|'DELETE')=>app.inject({method,url:'/api/v1/me/blocks/'+answerer.id,headers:headers(author),payload:{}});
  expect((await relation('PUT')).statusCode).toBe(200);expect((await publicResolution(post.id)).json().data).toMatchObject({version:2,resolved:false,acceptedCommentId:null});expect((await relation('DELETE')).statusCode).toBe(200);expect((await publicResolution(post.id)).json().data).toMatchObject({version:2,resolved:false,acceptedCommentId:null});
  expect((await decideResolution(author,post.id,2,'ACCEPT',id)).statusCode).toBe(200);
  const moderate=(action:string,version:number)=>backend.inject({method:'POST',url:`/api/admin/v1/post-reviews/${post.caseId}/${action}`,headers:adminHeaders(operator),payload:{expectedVersion:version,reason:'隔离审核'}});
  expect((await moderate('hide',2)).statusCode).toBe(200);expect((await publicResolution(post.id)).statusCode).toBe(404);expect((await moderate('restore',3)).statusCode).toBe(200);expect((await moderate('approve',4)).statusCode).toBe(200);
  expect((await publicResolution(post.id)).json().data).toMatchObject({version:4,resolved:false,acceptedCommentId:null});expect((await db.query('SELECT action FROM question_resolution_events WHERE post_id=$1 ORDER BY version',[post.id])).rows).toEqual([{action:'ACCEPT'},{action:'INVALIDATE'},{action:'ACCEPT'},{action:'INVALIDATE'}]);
 });
});

