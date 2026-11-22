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
 app=await createApiApplication(AppModule.configure({channel:'smtp',environment:'test'},auth,undefined,new BlockService(db,auth,settings.sourceKey,settings.namespace),new QuestionService(db,auth,settings.sourceKey,settings.namespace),undefined,posts,undefined,undefined,undefined,new CommentService(db,auth,posts,settings.sourceKey,settings.namespace)));
 backend=await createApiApplication(AdminModule.configure(admin,undefined,new AdminPostReviewService(db,admin),undefined,undefined,new AdminCommentService(db,admin,posts,adminSettings.signingKey,adminSettings.namespace)),undefined,'api/admin/v1');
 csrf=(await app.inject({method:'GET',url:'/api/v1/auth/config'})).json().data.csrfToken;adminCsrf=(await backend.inject({method:'GET',url:'/api/admin/v1/auth/config'})).json().data.csrfToken;operator=await reviewer();
},30000);
afterAll(async()=>{await backend?.close();await app?.close();});
async function publishedPost(author:Actor){const created=await app.inject({method:'POST',url:'/api/v1/posts',headers:headers(author),payload:{type:'QUESTION',title:'评论测试公开分享',body:'这是供评论测试的公开分享正文。',version:'版本未说明'}});expect(created.statusCode).toBe(201);const id=created.json().data.id;const cases=await db.query('SELECT id FROM post_review_cases WHERE post_id=$1',[id]);const caseId=(cases.rows[0] as {id:string}).id;const approved=await backend.inject({method:'POST',url:`/api/admin/v1/post-reviews/${caseId}/approve`,headers:adminHeaders(operator),payload:{expectedVersion:1,reason:'隔离审核'}});expect(approved.statusCode).toBe(200);return {id,caseId};}
const send=(a:Actor,postId:string,body:string,parentId?:string,key=randomUUID())=>app.inject({method:'POST',url:`/api/v1/posts/${postId}/comments`,headers:headers(a,key),payload:{body,...(parentId?{parentId}:{})}});
const read=(postId:string,root?:string)=>app.inject({method:'GET',url:`/api/v1/posts/${postId}/comments`+(root?'?root='+root:'')});
const mine=(a:Actor,postId:string)=>app.inject({method:'GET',url:`/api/v1/me/posts/${postId}/comments/mine`,headers:{cookie:a.cookie,'x-expected-account':a.id}});
const personal=(a:Actor,postId:string)=>app.inject({method:'GET',url:`/api/v1/me/posts/${postId}/comments`,headers:{cookie:a.cookie,'x-expected-account':a.id}});
const review=(who:Reviewer,id:string,action:string,expectedVersion=1)=>backend.inject({method:'POST',url:`/api/admin/v1/comment-reviews/${id}/${action}`,headers:adminHeaders(who),payload:{expectedVersion,reason:'隔离审核评论'}});
const withdraw=(a:Actor,id:string,expectedVersion:number)=>app.inject({method:'POST',url:`/api/v1/me/comments/${id}/withdraw`,headers:headers(a),payload:{expectedVersion}});
async function submitted(a:Actor,postId:string,body:string,parentId?:string){const r=await send(a,postId,body,parentId);expect(r.statusCode).toBe(201);return r.json().data.id as string;}
async function approved(a:Actor,postId:string,body:string,parentId?:string){const id=await submitted(a,postId,body,parentId);expect((await review(operator,id,'approve')).statusCode).toBe(200);return id;}

describe('评论隔离与审核',()=>{
 it('创建需有效 Origin、CSRF、当前账号和幂等键，无权请求不产生评论',async()=>{
  const author=await account(),user=await account(),post=await publishedPost(author),valid=headers(user),payload={body:'不应创建的评论'};
  for(const h of [{...valid,origin:'https://evil.example'},{...valid,'x-csrf-token':'invalid'}])expect((await app.inject({method:'POST',url:`/api/v1/posts/${post.id}/comments`,headers:h,payload})).statusCode).toBe(403);
  expect((await app.inject({method:'POST',url:`/api/v1/posts/${post.id}/comments`,headers:{...valid,cookie:'lumi_csrf='+csrf},payload})).statusCode).toBe(401);
  expect((await app.inject({method:'POST',url:`/api/v1/posts/${post.id}/comments`,headers:{...valid,'x-expected-account':author.id},payload})).statusCode).toBe(412);
  expect((await app.inject({method:'POST',url:`/api/v1/posts/${post.id}/comments`,headers:{...valid,'idempotency-key':'bad'},payload})).statusCode).toBe(400);
  expect((await db.query('SELECT id FROM comments WHERE post_id=$1',[post.id])).rows).toEqual([]);
 });
 it('待审仅本人可见，批准公开后保留真实父级和根，跨帖子父级不能回复',async()=>{
  const author=await account(),user=await account(),other=await account(),post=await publishedPost(author),post2=await publishedPost(author);
  const root=await submitted(user,post.id,'待审根评论');expect((await read(post.id)).body).not.toContain('待审根评论');expect((await mine(user,post.id)).body).toContain('待审根评论');expect((await mine(other,post.id)).body).not.toContain('待审根评论');
  expect((await review(operator,root,'approve')).statusCode).toBe(200);expect((await read(post.id)).body).toContain('待审根评论');
  const child=await approved(other,post.id,'第一条回复',root),deep=await approved(user,post.id,'深层回复',child),data=(await read(post.id,root)).json().data;
  expect(data.items).toEqual(expect.arrayContaining([expect.objectContaining({id:child,parentId:root,rootId:root}),expect.objectContaining({id:deep,parentId:child,rootId:root})]));
  expect((await send(other,post2.id,'跨帖子错误回复',root)).statusCode).toBeGreaterThanOrEqual(400);
 });
 it('重复幂等键同体返回同一评论，异体冲突；撤回后不能被审核复活',async()=>{
  const author=await account(),user=await account(),post=await publishedPost(author),key=randomUUID();
  const first=await send(user,post.id,'需要撤回的评论',undefined,key);expect(first.statusCode).toBe(201);const id=first.json().data.id;
  expect((await send(user,post.id,'需要撤回的评论',undefined,key)).json().data.id).toBe(id);expect((await send(user,post.id,'不同评论内容',undefined,key)).statusCode).toBe(409);
  expect((await withdraw(user,id,1)).statusCode).toBe(200);expect((await review(operator,id,'approve',2)).statusCode).toBe(409);expect((await read(post.id)).body).not.toContain('需要撤回的评论');
 });
 it('审核权限、版本冲突与隐藏后的根占位',async()=>{
  const author=await account(),user=await account(),post=await publishedPost(author),noPermission=await reviewer('DATA_EDITOR');
  const root=await submitted(user,post.id,'待隐藏根正文');expect((await review(noPermission,root,'approve')).statusCode).toBe(403);expect((await review(operator,root,'approve')).statusCode).toBe(200);expect((await review(operator,root,'reject')).statusCode).toBe(409);
  const child=await approved(author,post.id,'需要保留的回复',root);expect((await review(operator,root,'hide',2)).statusCode).toBe(200);
  const list=await read(post.id);expect(list.statusCode).toBe(200);expect(list.body).not.toContain('待隐藏根正文');expect(list.json().data.items).toEqual(expect.arrayContaining([expect.objectContaining({id:root,status:'UNAVAILABLE'})]));expect((await read(post.id,root)).body).toContain('需要保留的回复');
  expect((await review(operator,root,'restore',3)).statusCode).toBe(200);expect((await read(post.id)).body).not.toContain('待隐藏根正文');expect((await read(post.id,root)).body).toContain(child);
 });
 it('隐藏帖子拒绝评论读取和新写，停用评论作者不泄露原文',async()=>{
  const author=await account(),user=await account(),post=await publishedPost(author),root=await approved(user,post.id,'停用作者内容');
  await db.query("UPDATE users SET status='DELETION_PENDING' WHERE id=$1",[user.id]);expect((await read(post.id)).body).not.toContain('停用作者内容');
  expect((await backend.inject({method:'POST',url:`/api/admin/v1/post-reviews/${post.caseId}/hide`,headers:adminHeaders(operator),payload:{expectedVersion:2,reason:'隔离隐藏'}})).statusCode).toBe(200);
  expect((await read(post.id)).statusCode).toBe(404);expect((await read(post.id,root)).statusCode).toBe(404);expect((await send(author,post.id,'隐藏后不能评论')).statusCode).toBe(404);
 });
 it('双方拉黑禁止向帖子作者和回复目标发评论，登录读取折叠被拉黑作者',async()=>{
  const author=await account('分享作者'),speaker=await account('评论作者'),viewer=await account('另一玩家'),post=await publishedPost(author),root=await approved(speaker,post.id,'只向未屏蔽者公开的评论');
  const block=(a:Actor,b:Actor)=>app.inject({method:'PUT',url:'/api/v1/me/blocks/'+b.id,headers:headers(a),payload:{}});
  expect((await block(viewer,speaker)).statusCode).toBe(200);expect((await send(viewer,post.id,'不能回复被拉黑的人',root)).statusCode).toBe(403);
  const own=await personal(viewer,post.id);expect(own.statusCode).toBe(200);expect(own.body).not.toContain('只向未屏蔽者公开的评论');expect(own.body).not.toContain(speaker.id);expect(own.json().data.items).toEqual(expect.arrayContaining([expect.objectContaining({id:root,status:'UNAVAILABLE'})]));
  expect((await read(post.id)).body).toContain('只向未屏蔽者公开的评论');
  expect((await block(author,viewer)).statusCode).toBe(200);expect((await send(viewer,post.id,'被帖子作者拉黑后不能评论')).statusCode).toBe(403);
 });
 it('根评论每页20条，游标与帖子、根及账号绑定，匿名不能访问私人记录',async()=>{
  const author=await account(),actors=[await account(),await account(),await account()],post=await publishedPost(author),other=await publishedPost(author);
  for(let i=0;i<21;i++)await approved(actors[i%actors.length],post.id,'分页评论 '+i);
  const first=await read(post.id);expect(first.statusCode).toBe(200);const data=first.json().data;expect(data.items).toHaveLength(20);expect(data.nextCursor).toBeTruthy();
  expect((await app.inject({method:'GET',url:`/api/v1/posts/${post.id}/comments?cursor=${data.nextCursor}`})).json().data.items).toHaveLength(1);
  expect((await app.inject({method:'GET',url:`/api/v1/posts/${other.id}/comments?cursor=${data.nextCursor}`})).statusCode).toBe(400);
  expect((await app.inject({method:'GET',url:`/api/v1/posts/${post.id}/comments?cursor=${data.nextCursor}&root=${data.items[0].id}`})).statusCode).toBe(400);
  expect((await app.inject({method:'GET',url:`/api/v1/me/posts/${post.id}/comments/mine`,headers:{'x-expected-account':actors[0].id}})).statusCode).toBe(401);
 },60000);
});
