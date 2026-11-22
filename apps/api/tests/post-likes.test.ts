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
 app=await createApiApplication(AppModule.configure({channel:'smtp',environment:'test'},auth,undefined,new BlockService(db,auth,settings.sourceKey,settings.namespace),new QuestionService(db,auth,settings.sourceKey,settings.namespace),undefined,posts,undefined,undefined,undefined,new CommentService(db,auth,posts,settings.sourceKey,settings.namespace),undefined,new QuestionResolutionService(db,auth,posts),new PostLikeService(db,auth,posts)));
 backend=await createApiApplication(AdminModule.configure(admin,undefined,new AdminPostReviewService(db,admin),undefined,undefined,new AdminCommentService(db,admin,posts,adminSettings.signingKey,adminSettings.namespace)),undefined,'api/admin/v1');
 csrf=(await app.inject({method:'GET',url:'/api/v1/auth/config'})).json().data.csrfToken;adminCsrf=(await backend.inject({method:'GET',url:'/api/admin/v1/auth/config'})).json().data.csrfToken;operator=await reviewer();
},30000);
afterAll(async()=>{await backend?.close();await app?.close();});
async function publishedPost(author:Actor){const created=await app.inject({method:'POST',url:'/api/v1/posts',headers:headers(author),payload:{type:'QUESTION',title:'评论测试公开分享',body:'这是供评论测试的公开分享正文。',version:'版本未说明'}});expect(created.statusCode).toBe(201);const id=created.json().data.id;const cases=await db.query('SELECT id FROM post_review_cases WHERE post_id=$1',[id]);const caseId=(cases.rows[0] as {id:string}).id;const approved=await backend.inject({method:'POST',url:`/api/admin/v1/post-reviews/${caseId}/approve`,headers:adminHeaders(operator),payload:{expectedVersion:1,reason:'隔离审核'}});expect(approved.statusCode).toBe(200);return {id,caseId};}

const read=(id:string)=>app.inject({method:'GET',url:`/api/v1/posts/${id}/likes`});
const mine=(a:Actor,id:string)=>app.inject({method:'GET',url:`/api/v1/me/posts/${id}/likes`,headers:{cookie:a.cookie,'x-expected-account':a.id}});
const write=(a:Actor,id:string,liked:boolean,expectedVersion:number,key=randomUUID())=>app.inject({method:'POST',url:`/api/v1/me/posts/${id}/likes`,headers:headers(a,key),payload:{liked,expectedVersion}});
describe('真实帖子点赞',()=>{
 it('公开计数、按账号点赞和取消，并对重试与版本冲突保持稳定',async()=>{
  const author=await account(),a=await account(),b=await account(),post=await publishedPost(author),key=randomUUID();
  expect((await read(post.id)).json().data).toMatchObject({postId:post.id,count:0});
  expect((await mine(a,post.id)).json().data).toMatchObject({liked:false,version:0,count:0});
  const liked=await write(a,post.id,true,0,key);expect(liked.statusCode).toBe(200);expect(liked.json().data).toMatchObject({liked:true,version:1,count:1});
  expect((await write(b,post.id,true,0)).json().data).toMatchObject({liked:true,version:1,count:2});
  expect((await write(a,post.id,false,1)).json().data).toMatchObject({liked:false,version:2,count:1});
  const replay=await write(a,post.id,true,0,key);expect(replay.statusCode).toBe(200);expect(replay.json().data).toMatchObject({liked:false,version:2,count:1});
  expect((await write(a,post.id,false,0,key)).statusCode).toBe(409);
  expect((await write(a,post.id,true,0)).statusCode).toBe(409);
  expect((await read(post.id)).json().data.count).toBe(1);
 });
 it('写入需要有效会话、预期账号、Origin 与 CSRF',async()=>{
  const author=await account(),a=await account(),other=await account(),post=await publishedPost(author),payload={liked:true,expectedVersion:0},valid=headers(a),url=`/api/v1/me/posts/${post.id}/likes`;
  expect((await app.inject({method:'POST',url,headers:{...valid,origin:'https://evil.example'},payload})).statusCode).toBe(403);
  expect((await app.inject({method:'POST',url,headers:{...valid,'x-csrf-token':'invalid'},payload})).statusCode).toBe(403);
  expect((await app.inject({method:'POST',url,headers:{...valid,cookie:'lumi_csrf='+csrf},payload})).statusCode).toBe(401);
  expect((await app.inject({method:'POST',url,headers:{...valid,'x-expected-account':other.id},payload})).statusCode).toBe(412);
  expect((await read(post.id)).json().data.count).toBe(0);
 });
 it('隐藏帖子后读取和写入均拒绝',async()=>{
  const author=await account(),a=await account(),post=await publishedPost(author);expect((await write(a,post.id,true,0)).statusCode).toBe(200);
  expect((await backend.inject({method:'POST',url:`/api/admin/v1/post-reviews/${post.caseId}/hide`,headers:adminHeaders(operator),payload:{expectedVersion:2,reason:'隔离隐藏'}})).statusCode).toBe(200);
  expect((await read(post.id)).statusCode).toBe(404);expect((await write(a,post.id,false,1)).statusCode).toBe(404);
 });
 it('双方拉黑清除点赞，解除不恢复，停用账号同样清除',async()=>{
  const author=await account(),a=await account(),b=await account(),post=await publishedPost(author);expect((await write(a,post.id,true,0)).statusCode).toBe(200);expect((await write(b,post.id,true,0)).statusCode).toBe(200);
  const relation=(method:'PUT'|'DELETE')=>app.inject({method,url:'/api/v1/me/blocks/'+a.id,headers:headers(author),payload:{}});
  expect((await relation('PUT')).statusCode).toBe(200);expect((await read(post.id)).json().data.count).toBe(1);expect((await write(a,post.id,true,1)).statusCode).toBe(403);
  expect((await relation('DELETE')).statusCode).toBe(200);expect((await mine(a,post.id)).json().data).toMatchObject({liked:false,version:2,count:1});
  await db.query("UPDATE users SET status='DELETION_PENDING' WHERE id=$1",[b.id]);expect((await read(post.id)).json().data.count).toBe(0);
  await db.query("UPDATE users SET status='ACTIVE' WHERE id=$1",[b.id]);const credential=issuer.issue('WEB_SESSION');await createStoredSession(db,{userId:b.id,deviceId:randomUUID(),refreshHash:credential.storageHash(),lifetimeSeconds:3600});const restored={id:b.id,cookie:'lumi_session='+credential.reveal()};expect((await mine(restored,post.id)).json().data).toMatchObject({liked:false,version:2,count:0});
 });
 it('作者停用使收到的点赞失效；恢复后不复活，最大版本失效不阻止停用',async()=>{
  const author=await account(),a=await account(),post=await publishedPost(author);expect((await write(a,post.id,true,0)).statusCode).toBe(200);
  await db.query('UPDATE post_likes SET version=2147483646 WHERE post_id=$1 AND owner_id=$2',[post.id,a.id]);
  await db.query("UPDATE users SET status='DELETION_PENDING' WHERE id=$1",[author.id]);
  expect((await read(post.id)).statusCode).toBe(404);
  const stored=await db.query('SELECT liked,version FROM post_likes WHERE post_id=$1 AND owner_id=$2',[post.id,a.id]);expect(stored.rows[0]).toMatchObject({liked:false,version:2147483646});
  await db.query("UPDATE users SET status='ACTIVE' WHERE id=$1",[author.id]);
  expect((await mine(a,post.id)).json().data).toMatchObject({liked:false,version:2147483646,count:0});
  expect((await write(a,post.id,true,2147483646)).statusCode).toBe(400);
 });

 it('作者不能点赞自己的帖子，且历史自赞不计数并允许取消',async()=>{
  const author=await account(),post=await publishedPost(author);expect((await mine(author,post.id)).json().data).toMatchObject({canLike:false,liked:false,count:0});
  expect((await write(author,post.id,true,0)).statusCode).toBe(403);expect((await read(post.id)).json().data.count).toBe(0);
  await db.query('INSERT INTO post_likes(post_id,owner_id,liked,version) VALUES($1,$2,true,1)',[post.id,author.id]);
  expect((await read(post.id)).json().data.count).toBe(0);expect((await write(author,post.id,false,1)).json().data).toMatchObject({liked:false,count:0,version:2});
 });

});
