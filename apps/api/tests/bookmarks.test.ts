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
import {BookmarkService} from '../src/questions/bookmarks.service.js';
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
 app=await createApiApplication(AppModule.configure({channel:'smtp',environment:'test'},auth,undefined,new BlockService(db,auth,settings.sourceKey,settings.namespace),new QuestionService(db,auth,settings.sourceKey,settings.namespace),undefined,posts,undefined,undefined,undefined,new CommentService(db,auth,posts,settings.sourceKey,settings.namespace),undefined,new QuestionResolutionService(db,auth,posts),new PostLikeService(db,auth,posts),undefined,new BookmarkService(db,auth,posts,settings.sourceKey,settings.namespace)));
 backend=await createApiApplication(AdminModule.configure(admin,undefined,new AdminPostReviewService(db,admin),undefined,undefined,new AdminCommentService(db,admin,posts,adminSettings.signingKey,adminSettings.namespace)),undefined,'api/admin/v1');
 csrf=(await app.inject({method:'GET',url:'/api/v1/auth/config'})).json().data.csrfToken;adminCsrf=(await backend.inject({method:'GET',url:'/api/admin/v1/auth/config'})).json().data.csrfToken;operator=await reviewer();
},30000);
afterAll(async()=>{await backend?.close();await app?.close();});
async function publishedPost(author:Actor){const created=await app.inject({method:'POST',url:'/api/v1/posts',headers:headers(author),payload:{type:'QUESTION',title:'评论测试公开分享',body:'这是供评论测试的公开分享正文。',version:'版本未说明'}});expect(created.statusCode).toBe(201);const id=created.json().data.id;const cases=await db.query('SELECT id FROM post_review_cases WHERE post_id=$1',[id]);const caseId=(cases.rows[0] as {id:string}).id;const approved=await backend.inject({method:'POST',url:`/api/admin/v1/post-reviews/${caseId}/approve`,headers:adminHeaders(operator),payload:{expectedVersion:1,reason:'隔离审核'}});expect(approved.statusCode).toBe(200);return {id,caseId};}


const read=(a:Actor,id:string)=>app.inject({method:'GET',url:`/api/v1/me/posts/${id}/bookmark`,headers:{cookie:a.cookie,'x-expected-account':a.id}});
const save=(a:Actor,id:string,saved:boolean,expectedVersion:number,key=randomUUID())=>app.inject({method:'POST',url:`/api/v1/me/posts/${id}/bookmark`,headers:headers(a,key),payload:{saved,expectedVersion}});
const list=(a:Actor,cursor?:string)=>app.inject({method:'GET',url:'/api/v1/me/bookmarks'+(cursor?'?cursor='+encodeURIComponent(cursor):''),headers:{cookie:a.cookie,'x-expected-account':a.id}});
const moderate=(id:string,action:string,expectedVersion:number)=>backend.inject({method:'POST',url:`/api/admin/v1/post-reviews/${id}/${action}`,headers:adminHeaders(operator),payload:{expectedVersion,reason:'隔离审核'}});
describe('帖子收藏',()=>{
 it('收藏、取消、自收藏、幂等与版本冲突',async()=>{
  const author=await account(),a=await account(),post=await publishedPost(author),key=randomUUID();expect((await read(a,post.id)).json().data).toMatchObject({saved:false,version:0});
  expect((await save(a,post.id,true,0,key)).json().data).toMatchObject({saved:true,version:1});expect((await save(a,post.id,false,1)).json().data).toMatchObject({saved:false,version:2});expect((await save(a,post.id,true,0,key)).json().data).toMatchObject({saved:false,version:2});expect((await save(a,post.id,false,0,key)).statusCode).toBe(409);expect((await save(a,post.id,true,0)).statusCode).toBe(409);expect((await save(author,post.id,true,0)).statusCode).toBe(200);
 });
 it('所有私人接口验证账号，写入验证会话、Origin、CSRF',async()=>{
  const author=await account(),a=await account(),other=await account(),post=await publishedPost(author),url=`/api/v1/me/posts/${post.id}/bookmark`,payload={saved:true,expectedVersion:0},h=headers(a);
  expect((await app.inject({method:'GET',url:'/api/v1/me/bookmarks'})).statusCode).toBeGreaterThanOrEqual(400);
  expect((await app.inject({method:'POST',url,headers:{...h,origin:'https://evil.example'},payload})).statusCode).toBe(403);expect((await app.inject({method:'POST',url,headers:{...h,'x-csrf-token':'bad'},payload})).statusCode).toBe(403);expect((await app.inject({method:'POST',url,headers:{...h,cookie:'lumi_csrf='+csrf},payload})).statusCode).toBe(401);expect((await app.inject({method:'POST',url,headers:{...h,'x-expected-account':other.id},payload})).statusCode).toBe(412);expect((await list(a)).json().data.items).toHaveLength(0);
 });
 it('隐藏与拉黑后只显示无敏感字段占位，允许取消且不能新收藏',async()=>{
  const author=await account(),a=await account(),b=await account(),post=await publishedPost(author),key=randomUUID();expect((await save(a,post.id,true,0,key)).statusCode).toBe(200);expect((await moderate(post.caseId,'hide',2)).statusCode).toBe(200);const replay=await save(a,post.id,true,0,key);expect(replay.statusCode).toBe(200);expect(replay.json().data).toEqual({postId:post.id,saved:true,version:1});
  const item=(await list(a)).json().data.items[0];expect(item).toMatchObject({postId:post.id,version:1,available:false});expect(item).not.toHaveProperty('title');expect(item).not.toHaveProperty('type');expect(item).not.toHaveProperty('postVersion');expect((await save(b,post.id,true,0)).statusCode).toBe(404);expect((await save(a,post.id,false,1)).statusCode).toBe(200);expect((await save(a,post.id,true,0,key)).json().data).toEqual({postId:post.id,saved:false,version:2});expect((await list(a)).json().data.items).toHaveLength(0);
  expect((await moderate(post.caseId,'restore',3)).statusCode).toBe(200);expect((await moderate(post.caseId,'approve',4)).statusCode).toBe(200);expect((await save(a,post.id,true,2)).statusCode).toBe(200);
  const rel=(method:'PUT'|'DELETE')=>app.inject({method,url:'/api/v1/me/blocks/'+a.id,headers:headers(author),payload:{}});expect((await rel('PUT')).statusCode).toBe(200);expect((await list(a)).json().data.items[0]).toMatchObject({postId:post.id,available:false});expect((await save(a,post.id,true,3)).statusCode).toBe(403);expect((await rel('DELETE')).statusCode).toBe(200);expect((await list(a)).json().data.items[0]).toMatchObject({postId:post.id,available:true,title:'评论测试公开分享'});
 });
 it('分页绑定账号，篡改游标拒绝，重新收藏移至首位',async()=>{
  const author=await account(),a=await account(),b=await account(),ids:string[]=[];for(let i=0;i<21;i++){const p=await publishedPost(author);ids.push(p.id);expect((await save(a,p.id,true,0)).statusCode).toBe(200);}
  const first=(await list(a)).json().data;expect(first.items).toHaveLength(20);expect(first.hasMore).toBe(true);expect(first.items[0].postId).toBe(ids[20]);expect((await list(a,first.nextCursor)).json().data.items[0].postId).toBe(ids[0]);expect((await list(b,first.nextCursor)).statusCode).toBe(400);expect((await list(a,first.nextCursor+'0')).statusCode).toBe(400);
  expect((await save(a,ids[0],false,1)).statusCode).toBe(200);expect((await save(a,ids[0],true,2)).statusCode).toBe(200);expect((await list(a)).json().data.items[0].postId).toBe(ids[0]);
 },30000);
});
