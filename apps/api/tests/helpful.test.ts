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
import {HelpfulService} from '../src/questions/helpful.service.js';
import {PostLikeService} from '../src/questions/likes.service.js';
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
 app=await createApiApplication(AppModule.configure({channel:'smtp',environment:'test'},auth,undefined,new BlockService(db,auth,settings.sourceKey,settings.namespace),new QuestionService(db,auth,settings.sourceKey,settings.namespace),undefined,posts,undefined,undefined,undefined,new CommentService(db,auth,posts,settings.sourceKey,settings.namespace),undefined,new QuestionResolutionService(db,auth,posts),new PostLikeService(db,auth,posts),new HelpfulService(db,auth,posts)));
 backend=await createApiApplication(AdminModule.configure(admin,undefined,new AdminPostReviewService(db,admin),undefined,undefined,new AdminCommentService(db,admin,posts,adminSettings.signingKey,adminSettings.namespace)),undefined,'api/admin/v1');
 csrf=(await app.inject({method:'GET',url:'/api/v1/auth/config'})).json().data.csrfToken;adminCsrf=(await backend.inject({method:'GET',url:'/api/admin/v1/auth/config'})).json().data.csrfToken;operator=await reviewer();
},30000);
afterAll(async()=>{await backend?.close();await app?.close();});
async function publishedPost(author:Actor,type:'QUESTION'|'GUIDE'|'CHAT'='QUESTION'){const created=await app.inject({method:'POST',url:'/api/v1/posts',headers:headers(author),payload:{type,title:'评论测试公开分享',body:type==='GUIDE'?'攻略'.repeat(100):'这是供评论测试的公开分享正文。',version:type==='GUIDE'?'1.0':'版本未说明',...(type==='GUIDE'?{gameplay:'探险'}:{})}});expect(created.statusCode).toBe(201);const id=created.json().data.id;const cases=await db.query('SELECT id FROM post_review_cases WHERE post_id=$1',[id]);const caseId=(cases.rows[0] as {id:string}).id;const approved=await backend.inject({method:'POST',url:`/api/admin/v1/post-reviews/${caseId}/approve`,headers:adminHeaders(operator),payload:{expectedVersion:1,reason:'隔离审核'}});expect(approved.statusCode).toBe(200);return {id,caseId};}


type Kind='GUIDE'|'ANSWER';
const read=(kind:Kind,id:string)=>app.inject({method:'GET',url:`/api/v1/helpful/${kind}/${id}`});
const mine=(a:Actor,kind:Kind,id:string)=>app.inject({method:'GET',url:`/api/v1/me/helpful/${kind}/${id}`,headers:{cookie:a.cookie,'x-expected-account':a.id}});
const mark=(a:Actor,kind:Kind,id:string,expectedVersion=0,key=randomUUID())=>app.inject({method:'POST',url:`/api/v1/me/helpful/${kind}/${id}`,headers:headers(a,key),payload:{expectedVersion}});
const moderate=(id:string,action:string,expectedVersion:number)=>backend.inject({method:'POST',url:`/api/admin/v1/post-reviews/${id}/${action}`,headers:adminHeaders(operator),payload:{expectedVersion,reason:'隔离审核'}});
const reviewComment=(id:string,action:string,expectedVersion:number)=>backend.inject({method:'POST',url:`/api/admin/v1/comment-reviews/${id}/${action}`,headers:adminHeaders(operator),payload:{expectedVersion,reason:'隔离审核'}});
async function comment(a:Actor,post:string,parentId?:string,approve=true){const r=await app.inject({method:'POST',url:`/api/v1/posts/${post}/comments`,headers:headers(a),payload:{body:'一条隔离测试回答',...(parentId?{parentId}:{})}});expect(r.statusCode).toBe(201);const id=r.json().data.id;if(approve)expect((await reviewComment(id,'approve',1)).statusCode).toBe(200);return id as string;}
describe('有帮助反馈',()=>{
 it('攻略一次标记、幂等重放、版本冲突以及作者不得自评',async()=>{
  const author=await account(),a=await account(),b=await account(),post=await publishedPost(author,'GUIDE'),key=randomUUID();
  expect((await read('GUIDE',post.id)).json().data).toMatchObject({count:0,marked:false,canMark:false});
  expect((await mark(author,'GUIDE',post.id)).statusCode).toBe(403);expect((await mine(a,'GUIDE',post.id)).json().data).toMatchObject({count:0,canMark:true,version:0});
  expect((await mark(a,'GUIDE',post.id,0,key)).json().data).toMatchObject({count:1,marked:true,canMark:false,version:1});
  expect((await mark(a,'GUIDE',post.id,0,key)).statusCode).toBe(200);expect((await mark(a,'GUIDE',post.id,1,key)).statusCode).toBe(409);expect((await mark(a,'GUIDE',post.id,1)).statusCode).toBe(409);
  expect((await mark(b,'GUIDE',post.id,1)).statusCode).toBe(409);expect((await mark(b,'GUIDE',post.id)).statusCode).toBe(200);expect((await read('GUIDE',post.id)).json().data.count).toBe(2);
 });
 it('仅真实公开攻略及提问内公开评论和二级回复可评价',async()=>{
  const author=await account(),a=await account(),question=await publishedPost(author),chat=await publishedPost(author,'CHAT'),root=await comment(a,question.id),reply=await comment(author,question.id,root),pending=await comment(a,question.id,undefined,false);
  expect((await mark(author,'ANSWER',root)).statusCode).toBe(200);expect((await mark(a,'ANSWER',reply)).statusCode).toBe(200);expect((await mark(a,'ANSWER',root)).statusCode).toBe(403);
  expect((await read('ANSWER',pending)).statusCode).toBe(404);expect((await read('GUIDE',question.id)).statusCode).toBe(404);expect((await read('GUIDE',chat.id)).statusCode).toBe(404);expect((await read('ANSWER',question.id)).statusCode).toBe(404);
 });
 it('会话、账号、Origin 和 CSRF 受约束',async()=>{
  const author=await account(),a=await account(),other=await account(),post=await publishedPost(author,'GUIDE'),url=`/api/v1/me/helpful/GUIDE/${post.id}`,payload={expectedVersion:0},h=headers(a);
  expect((await app.inject({method:'POST',url,headers:{...h,origin:'https://evil.example'},payload})).statusCode).toBe(403);expect((await app.inject({method:'POST',url,headers:{...h,'x-csrf-token':'bad'},payload})).statusCode).toBe(403);
  expect((await app.inject({method:'POST',url,headers:{...h,cookie:'lumi_csrf='+csrf},payload})).statusCode).toBe(401);expect((await app.inject({method:'POST',url,headers:{...h,'x-expected-account':other.id},payload})).statusCode).toBe(412);
 });
 it('答案隐藏恢复和撤回终止反馈，恢复不能再次标记',async()=>{
  const author=await account(),answerer=await account(),viewer=await account(),post=await publishedPost(author),id=await comment(answerer,post.id),key=randomUUID();expect((await mark(viewer,'ANSWER',id,0,key)).statusCode).toBe(200);
  expect((await reviewComment(id,'hide',2)).statusCode).toBe(200);expect((await read('ANSWER',id)).statusCode).toBe(404);expect((await reviewComment(id,'restore',3)).statusCode).toBe(200);expect((await reviewComment(id,'approve',4)).statusCode).toBe(200);
  expect((await mine(viewer,'ANSWER',id)).json().data).toMatchObject({marked:false,canMark:false,version:2,count:0});expect((await mark(viewer,'ANSWER',id,0,key)).json().data).toMatchObject({marked:false,count:0});expect((await mark(viewer,'ANSWER',id,2)).statusCode).toBe(409);
  const second=await comment(answerer,post.id);expect((await mark(viewer,'ANSWER',second)).statusCode).toBe(200);expect((await app.inject({method:'POST',url:`/api/v1/me/comments/${second}/withdraw`,headers:headers(answerer),payload:{expectedVersion:2}})).statusCode).toBe(200);expect((await read('ANSWER',second)).statusCode).toBe(404);expect((await db.query('SELECT active FROM helpful_votes WHERE target_id=$1',[second])).rows[0]).toMatchObject({active:false});
 });
 it('双向拉黑及作者/投票者停用使反馈失效且不复活',async()=>{
  const author=await account(),a=await account(),b=await account(),post=await publishedPost(author,'GUIDE');expect((await mark(a,'GUIDE',post.id)).statusCode).toBe(200);expect((await mark(b,'GUIDE',post.id)).statusCode).toBe(200);
  const block=(method:'PUT'|'DELETE')=>app.inject({method,url:'/api/v1/me/blocks/'+a.id,headers:headers(author),payload:{}});expect((await block('PUT')).statusCode).toBe(200);expect((await read('GUIDE',post.id)).json().data.count).toBe(1);expect((await block('DELETE')).statusCode).toBe(200);expect((await mine(a,'GUIDE',post.id)).json().data).toMatchObject({count:1,marked:false,canMark:false});
  await db.query("UPDATE users SET status='DELETION_PENDING' WHERE id=$1",[b.id]);expect((await read('GUIDE',post.id)).json().data.count).toBe(0);await db.query("UPDATE users SET status='ACTIVE' WHERE id=$1",[b.id]);expect((await db.query('SELECT active FROM helpful_votes WHERE target_id=$1 AND owner_id=$2',[post.id,b.id])).rows[0]).toMatchObject({active:false});
  const c=await account();expect((await mark(c,'GUIDE',post.id)).statusCode).toBe(200);await db.query("UPDATE users SET status='DELETION_PENDING' WHERE id=$1",[author.id]);expect((await read('GUIDE',post.id)).statusCode).toBe(404);await db.query("UPDATE users SET status='ACTIVE' WHERE id=$1",[author.id]);expect((await mine(c,'GUIDE',post.id)).json().data).toMatchObject({count:0,marked:false,canMark:false});
 });
 it('帖子隐藏及公开版本切换使反馈失效，重审不复活',async()=>{
  const author=await account(),a=await account(),post=await publishedPost(author,'GUIDE');expect((await mark(a,'GUIDE',post.id)).statusCode).toBe(200);
  const revised=await app.inject({method:'POST',url:`/api/v1/me/posts/${post.id}/revisions`,headers:{...headers(author),'if-match':'"1"'},payload:{title:'新版攻略',body:'攻略'.repeat(100),gameplay:'探险',version:'版本二'}});expect(revised.statusCode).toBe(201);
  expect((await read('GUIDE',post.id)).json().data.count).toBe(1);const cases=await db.query('SELECT id FROM post_review_cases WHERE post_id=$1 AND revision_no=2',[post.id]);expect((await moderate((cases.rows[0] as {id:string}).id,'approve',1)).statusCode).toBe(200);expect((await mine(a,'GUIDE',post.id)).json().data).toMatchObject({marked:false,canMark:false,count:0});
  const b=await account();expect((await mark(b,'GUIDE',post.id)).statusCode).toBe(200);expect((await moderate((cases.rows[0] as {id:string}).id,'hide',2)).statusCode).toBe(200);expect((await read('GUIDE',post.id)).statusCode).toBe(404);expect((await db.query('SELECT active FROM helpful_votes WHERE target_id=$1 AND owner_id=$2',[post.id,b.id])).rows[0]).toMatchObject({active:false});
 });
});
