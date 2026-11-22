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
const review=(id:string,action:string,expectedVersion=1)=>backend.inject({method:'POST',url:`/api/admin/v1/comment-reviews/${id}/${action}`,headers:adminHeaders(operator),payload:{expectedVersion,reason:'隔离审核评论'}});
const write=(actor:Actor,id:string,reason='请求重新审核',version=2,extra:Record<string,string>={})=>app.inject({method:'POST',url:`/api/v1/me/comments/${id}/appeals`,headers:{...headers(actor),...extra},payload:{expectedVersion:version,reason}});
const target=(actor:Actor,id:string)=>app.inject({method:'GET',url:`/api/v1/me/comments/${id}/appeal-target`,headers:{cookie:actor.cookie,'x-expected-account':actor.id}});
const list=(actor:Actor,cursor?:string)=>app.inject({method:'GET',url:'/api/v1/me/comment-appeals'+(cursor?'?cursor='+encodeURIComponent(cursor):''),headers:{cookie:actor.cookie,'x-expected-account':actor.id}});
async function submitted(actor:Actor,postId:string){const r=await send(actor,postId,'等待审核的评论');expect(r.statusCode).toBe(201);return r.json().data.id as string;}

describe('评论申诉',()=>{
 it('作者可对拒绝提交申诉，重试只返回同一回执；隐私和登录校验生效',async()=>{
  const author=await account(),other=await account(),post=await publishedPost(other),id=await submitted(author,post.id);
  expect((await write(author,id)).statusCode).toBe(409);
  expect((await review(id,'reject')).statusCode).toBe(200);
  expect((await write(author,id,'申请说明',2,{origin:'https://attacker.example'})).statusCode).toBe(403);
  expect((await write(author,id,'申请说明',2,{'x-csrf-token':'invalid'})).statusCode).toBe(403);
  expect((await write(author,id,'申请说明',2,{cookie:'lumi_csrf='+csrf})).statusCode).toBe(401);
  expect((await write(author,id,'申请说明',2,{'x-expected-account':other.id})).statusCode).toBe(412);
  expect((await write(other,id)).statusCode).toBe(404);
  expect((await target(other,id)).statusCode).toBe(404);
  expect((await write(author,id,'')).statusCode).toBe(400);
  await expect(db.query("INSERT INTO comment_appeals(comment_id,author_id,decision_version,reason,decision_reason) VALUES($1,$2,2,'申诉','隔离审核评论')",[id,other.id])).rejects.toThrow(/COMMENT_APPEAL_DECISION_CONFLICT/);
  await expect(db.query("INSERT INTO comment_appeals(comment_id,author_id,decision_version,reason,decision_reason) VALUES($1,$2,2,'申诉','伪造原因')",[id,author.id])).rejects.toThrow(/COMMENT_APPEAL_DECISION_CONFLICT/);
  const [one,two]=await Promise.all([write(author,id,'申请说明'),write(author,id,'申请说明')]);expect([one.statusCode,two.statusCode]).toEqual([200,200]);
  const receipt=one.json().data;expect(two.json().data.id).toBe(receipt.id);expect(receipt).toMatchObject({commentId:id,postId:post.id,decisionVersion:2,status:'SUBMITTED',reason:'申请说明',decisionReason:'隔离审核评论',result:null});
  await expect(db.query("UPDATE comment_appeals SET decision_reason='伪造原因' WHERE id=$1",[receipt.id])).rejects.toThrow(/COMMENT_APPEAL_HISTORY_IMMUTABLE/);
  await expect(db.query('DELETE FROM comment_appeals WHERE id=$1',[receipt.id])).rejects.toThrow(/COMMENT_APPEAL_HISTORY_IMMUTABLE/);
  expect((await write(author,id,'不同说明')).statusCode).toBe(409);
  expect((await list(other)).json().data.items).toEqual([]);
  expect((await list(author)).json().data.items).toMatchObject([{id:receipt.id}]);
  expect((await db.query('SELECT status FROM comments WHERE id=$1',[id])).rows[0]).toEqual({status:'REJECTED'});
 });
 it('隐藏原因仅作者可见，隐藏原帖后仍可访问本人申诉及原样重试',async()=>{
  const author=await account(),post=await publishedPost(await account()),id=await submitted(author,post.id);
  expect((await review(id,'approve')).statusCode).toBe(200);expect((await review(id,'hide',2)).statusCode).toBe(200);
  const own=(await mine(author,post.id)).json().data.items.find((x:{id:string})=>x.id===id);expect(own).toMatchObject({status:'HIDDEN',reason:'隔离审核评论'});expect(own).not.toHaveProperty('body');
  const publicPage=(await read(post.id)).json().data.items;expect(JSON.stringify(publicPage)).not.toContain('隔离审核评论');
  expect((await write(author,id,'请求复核',2)).statusCode).toBe(409);
  expect((await backend.inject({method:'POST',url:`/api/admin/v1/post-reviews/${post.caseId}/hide`,headers:adminHeaders(operator),payload:{expectedVersion:2,reason:'隐藏原帖'}})).statusCode).toBe(200);
  expect((await target(author,id)).json().data).toMatchObject({id,status:'HIDDEN',version:3,reason:'隔离审核评论'});
  const first=await write(author,id,'请求复核',3);expect(first.statusCode).toBe(200);expect((await list(author)).json().data.items).toMatchObject([{id:first.json().data.id}]);
  expect((await review(id,'restore',3)).statusCode).toBe(200);expect((await write(author,id,'请求复核',3)).json().data.id).toBe(first.json().data.id);
 });
 it('本人回执分页游标不能伪造或跨账号使用',async()=>{
  const author=await account(),other=await account(),post=await publishedPost(other);
  for(let i=0;i<21;i++){
   const id=randomUUID();
   await db.transaction(async tx=>{
    await tx.query("INSERT INTO comments(id,post_id,author_id,created_at) VALUES($1,$2,$3,clock_timestamp()-interval '1 day')",[id,post.id,author.id]);
    await tx.query('INSERT INTO comment_revisions(comment_id,body) VALUES($1,$2)',[id,'分页测试评论']);
    await tx.query("UPDATE comments SET status='REJECTED',version=2,last_reason='审核原因' WHERE id=$1",[id]);
    await tx.query("INSERT INTO comment_review_events(comment_id,version,action,from_state,to_state,reason,actor_user_id,admin_id) VALUES($1,2,'reject','PENDING_REVIEW','REJECTED','审核原因',$2,$3)",[id,author.id,operator.id]);
    await tx.query("INSERT INTO comment_appeals(comment_id,author_id,decision_version,reason,decision_reason) VALUES($1,$2,2,'分页复核','审核原因')",[id,author.id]);
   });
  }
  const first=(await list(author)).json().data;expect(first.items).toHaveLength(20);expect(first.hasMore).toBe(true);expect(first.nextCursor).toBeTruthy();
  const second=(await list(author,first.nextCursor)).json().data;expect(second.items).toHaveLength(1);expect(second.hasMore).toBe(false);expect(first.items.some((x:{id:string})=>x.id===second.items[0].id)).toBe(false);
  expect((await list(other,first.nextCursor)).statusCode).toBe(400);expect((await list(author,first.nextCursor+'x')).statusCode).toBe(400);
 });
});
