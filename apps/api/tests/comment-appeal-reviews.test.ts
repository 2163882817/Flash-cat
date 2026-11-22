import {afterAll,beforeAll,describe,expect,it} from 'vitest';
import {randomBytes,randomUUID} from 'node:crypto';
import {createStoredSession,recordRoleGrant,recordRoleRevocation} from '@lumi/database';
import {createAuthDatabase} from '../src/identity/auth-database.js';
import type {AuthDatabase,AuthSettings} from '../src/identity/auth-types.js';
import type {AdminSettings} from '../src/admin/admin-config.js';
import {createCredentialIssuer} from '../src/identity/credentials.js';
import {EmailAuthService} from '../src/identity/email-auth.js';
import {QuestionService} from '../src/questions/question.service.js';
import {PublicQuestionService} from '../src/questions/public-question.service.js';
import {BlockService} from '../src/relationships/block.service.js';
import sharp from 'sharp';
import {CommentMediaService} from '../src/media/comment-media.service.js';
import {CommentService} from '../src/comments/comment.service.js';
import {AdminAuthService,provisionAdmin} from '../src/admin/admin-service.js';
import {AdminPostReviewService} from '../src/admin/admin-post-review.js';
import {AdminCommentService} from '../src/admin/admin-comments.js';
import {AdminCommentAppealService} from '../src/admin/admin-comment-appeals.js';
import {AdminModule} from '../src/admin/admin-module.js';
import {AppModule} from '../src/app.module.js';
import {createApiApplication} from '../src/application.js';

const settings:AuthSettings={channel:'smtp',namespace:'local',environment:'test',secureCookie:false,origins:['http://127.0.0.1:5173'],policy:{userAgreementVersion:'v1',privacyPolicyVersion:'v1',userAgreementUrl:'/terms',privacyPolicyUrl:'/privacy'},encryptionKey:randomBytes(32),lookupKey:randomBytes(32),credentialKey:randomBytes(32),otpKey:randomBytes(32),sourceKey:randomBytes(32),csrfKey:randomBytes(32)};
const adminSettings:AdminSettings={enabled:true,origin:'http://127.0.0.1:5174',namespace:'local',secureCookie:false,sessionKey:randomBytes(32),signingKey:randomBytes(32)};
const issuer=createCredentialIssuer({namespace:'local',activeKeyId:'v1',keys:[{id:'v1',secret:settings.credentialKey}]}),password='IsolatedReview#2026pass';
let db:AuthDatabase,app:Awaited<ReturnType<typeof createApiApplication>>,backend:typeof app,csrf:string,adminCsrf:string,operator:Reviewer,appealService:AdminCommentAppealService;
async function account(nickname='营地冒险家'){const id=randomUUID();await db.query('INSERT INTO users(id) VALUES($1)',[id]);await db.query('INSERT INTO profiles(user_id,nickname) VALUES($1,$2)',[id,nickname]);const credential=issuer.issue('WEB_SESSION');await createStoredSession(db,{userId:id,deviceId:randomUUID(),refreshHash:credential.storageHash(),lifetimeSeconds:3600});return {id,cookie:'lumi_session='+credential.reveal()};}
type Actor=Awaited<ReturnType<typeof account>>;
let serial=0;
async function reviewer(role:'OPERATOR'|'DATA_EDITOR'|'SUPER_ADMIN'='OPERATOR',actor?:Actor){const u=actor??await account(),login='comment-op-'+(++serial);const grant=await recordRoleGrant(db,{userId:u.id,grantedById:u.id,roleCode:role,scope:'GLOBAL',grantReason:'隔离测试'});const provisioned=await provisionAdmin(db,{userId:u.id,loginName:login,password,reason:'隔离测试'});const res=await backend.inject({method:'POST',url:'/api/admin/v1/auth/login',headers:{origin:adminSettings.origin,'x-csrf-token':adminCsrf,cookie:'lumi_admin_csrf='+adminCsrf},payload:{loginName:login,password}});expect(res.statusCode).toBe(200);const h=res.headers['set-cookie'],cookies=Array.isArray(h)?h:[String(h)];return {id:provisioned.id,userId:u.id,grant,login,cookie:cookies.find(x=>x.startsWith('lumi_admin_session='))!.split(';')[0]};}
type Reviewer=Awaited<ReturnType<typeof reviewer>>;
const headers=(a:Actor,key=randomUUID())=>({origin:settings.origins[0],'x-csrf-token':csrf,cookie:a.cookie+'; lumi_csrf='+csrf,'idempotency-key':key,'x-expected-account':a.id});
const adminHeaders=(a:Reviewer)=>({origin:adminSettings.origin,'x-csrf-token':adminCsrf,cookie:a.cookie+'; lumi_admin_csrf='+adminCsrf,'x-expected-admin':a.login});
beforeAll(async()=>{
 db=await createAuthDatabase({driver:'pglite',environment:'test'});const auth=new EmailAuthService(db,{async send(){throw Error('external mail forbidden');}},settings),posts=new PublicQuestionService(db,settings.sourceKey,settings.namespace),admin=new AdminAuthService(db,adminSettings);
 app=await createApiApplication(AppModule.configure({channel:'smtp',environment:'test'},auth,undefined,new BlockService(db,auth,settings.sourceKey,settings.namespace),new QuestionService(db,auth,settings.sourceKey,settings.namespace),undefined,posts,undefined,undefined,undefined,new CommentService(db,auth,posts,settings.sourceKey,settings.namespace),undefined,undefined,undefined,undefined,undefined,new CommentMediaService(db,auth)));
 appealService=new AdminCommentAppealService(db,admin,adminSettings.signingKey,adminSettings.namespace);backend=await createApiApplication(AdminModule.configure(admin,undefined,new AdminPostReviewService(db,admin),undefined,undefined,new AdminCommentService(db,admin,posts,adminSettings.signingKey,adminSettings.namespace),undefined,appealService),undefined,'api/admin/v1');
 csrf=(await app.inject({method:'GET',url:'/api/v1/auth/config'})).json().data.csrfToken;adminCsrf=(await backend.inject({method:'GET',url:'/api/admin/v1/auth/config'})).json().data.csrfToken;operator=await reviewer();
},30000);
afterAll(async()=>{await backend?.close();await app?.close();});
async function publishedPost(author:Actor){const created=await app.inject({method:'POST',url:'/api/v1/posts',headers:headers(author),payload:{type:'QUESTION',title:'评论测试公开分享',body:'这是供评论测试的公开分享正文。',version:'版本未说明'}});expect(created.statusCode).toBe(201);const id=created.json().data.id;const cases=await db.query('SELECT id FROM post_review_cases WHERE post_id=$1',[id]);const caseId=(cases.rows[0] as {id:string}).id;const approved=await backend.inject({method:'POST',url:`/api/admin/v1/post-reviews/${caseId}/approve`,headers:adminHeaders(operator),payload:{expectedVersion:1,reason:'隔离审核'}});expect(approved.statusCode).toBe(200);return {id,caseId};}
const send=(a:Actor,postId:string,body:string,parentId?:string,key=randomUUID())=>app.inject({method:'POST',url:`/api/v1/posts/${postId}/comments`,headers:headers(a,key),payload:{body,...(parentId?{parentId}:{})}});
const read=(postId:string,root?:string)=>app.inject({method:'GET',url:`/api/v1/posts/${postId}/comments`+(root?'?root='+root:'')});
const reviewComment=(who:Reviewer,id:string,action:string,expectedVersion=1)=>backend.inject({method:'POST',url:`/api/admin/v1/comment-reviews/${id}/${action}`,headers:adminHeaders(who),payload:{expectedVersion,reason:'原处理理由'}});
const decide=(who:Reviewer,id:string,action:'uphold'|'overturn',expectedCommentVersion=2,extra:Record<string,string>={},reason='独立复核理由')=>backend.inject({method:'POST',url:`/api/admin/v1/comment-appeals/${id}/decide`,headers:{...adminHeaders(who),...extra},payload:{expectedVersion:1,expectedCommentVersion,action,reason}});
const queue=(who:Reviewer,state='SUBMITTED')=>backend.inject({method:'GET',url:`/api/admin/v1/comment-appeals?state=${state}`,headers:{cookie:who.cookie,'x-expected-admin':who.login}});
async function caseFor(author:Actor,who=operator,kind:'reject'|'hide'='reject'){
 const post=await publishedPost(await account()),created=await send(author,post.id,'评论申诉独立复核的正文');expect(created.statusCode).toBe(201);const commentId=created.json().data.id;
 if(kind==='hide')expect((await reviewComment(who,commentId,'approve')).statusCode).toBe(200);
 expect((await reviewComment(who,commentId,kind,kind==='hide'?2:1)).statusCode).toBe(200);
 const version=kind==='hide'?3:2,appealed=await app.inject({method:'POST',url:`/api/v1/me/comments/${commentId}/appeals`,headers:headers(author),payload:{expectedVersion:version,reason:'请求独立复核'}});expect(appealed.statusCode).toBe(200);
 return {postId:post.id,commentId,appealId:appealed.json().data.id,version};
}
describe('评论申诉独立复核',()=>{
 it('作者、原处理人和原处理超级管理员均不能复核；权限、预期账号与 CSRF 生效',async()=>{
  const author=await account(),authorAdmin=await reviewer('OPERATOR',author),superReviewer=await reviewer('SUPER_ADMIN'),independent=await reviewer(),editor=await reviewer('DATA_EDITOR'),item=await caseFor(author,superReviewer);
  await appealService.list(authorAdmin.cookie,authorAdmin.login,{state:'SUBMITTED'});const authorPage=await queue(authorAdmin);expect(authorPage.statusCode,authorPage.body).toBe(200);const authorRow=authorPage.json().data.items.find((x:{appeal:{id:string}})=>x.appeal.id===item.appealId);expect(authorRow).toMatchObject({canReview:false,blockedReason:'COMMENT_AUTHOR'});
  const originalRow=(await queue(superReviewer)).json().data.items.find((x:{appeal:{id:string}})=>x.appeal.id===item.appealId);expect(originalRow).toMatchObject({canReview:false,blockedReason:'ORIGINAL_REVIEWER'});
  for(const blocked of [authorAdmin,superReviewer])await expect(db.query("INSERT INTO comment_appeal_reviews(appeal_id,comment_id,reviewer_admin_id,reviewer_user_id,action,reason,effect,request_hash,expected_appeal_version,expected_comment_version) VALUES($1,$2,$3,$4,'uphold','越权处理','UNCHANGED',$5,1,2)",[item.appealId,item.commentId,blocked.id,blocked.userId,'a'.repeat(64)])).rejects.toThrow(/COMMENT_APPEAL_REVIEW_INDEPENDENCE/);
  expect((await decide(authorAdmin,item.appealId,'uphold')).statusCode).toBe(403);expect((await decide(superReviewer,item.appealId,'uphold')).statusCode).toBe(403);
  expect((await queue(editor)).statusCode).toBe(403);expect((await decide(editor,item.appealId,'uphold')).statusCode).toBe(403);
  expect((await decide(independent,item.appealId,'uphold',2,{origin:'https://evil.example'})).statusCode).toBe(403);
  expect((await decide(independent,item.appealId,'uphold',2,{'x-csrf-token':'bad'})).statusCode).toBe(403);
  expect((await decide(independent,item.appealId,'uphold',2,{'x-expected-admin':superReviewer.login})).statusCode).toBe(412);
  await recordRoleRevocation(db,{id:independent.grant.id,expectedRevision:1,revokedById:independent.userId,revokeReason:'撤销测试'});
  expect((await decide(independent,item.appealId,'uphold')).statusCode).toBe(401);
 });
 it('独立复核维持原处理，同人同内容可永久重试，不同决定不能复写',async()=>{
  const author=await account(),who=await reviewer(),item=await caseFor(author);
  const malformed=await backend.inject({method:'POST',url:`/api/admin/v1/comment-appeals/${item.appealId}/decide`,headers:adminHeaders(who),payload:{expectedVersion:1,expectedCommentVersion:2,action:['uphold'],reason:'独立复核理由'}});expect(malformed.statusCode).toBe(400);expect((await db.query('SELECT id FROM comment_appeals WHERE id=$1 AND status=$2',[item.appealId,'SUBMITTED'])).rows).toHaveLength(1);
  const first=await decide(who,item.appealId,'uphold');expect(first.statusCode).toBe(200);expect(first.json().data).toMatchObject({appeal:{id:item.appealId,status:'UPHELD'},version:2,review:{action:'uphold',reason:'独立复核理由',effect:'UNCHANGED'}});
  const repeat=await decide(who,item.appealId,'uphold');expect(repeat.statusCode).toBe(200);expect(repeat.json().data).toEqual(first.json().data);
  expect((await decide(who,item.appealId,'overturn')).statusCode).toBe(409);expect((await decide(await reviewer(),item.appealId,'uphold')).statusCode).toBe(409);
  const status=await db.query('SELECT status,version FROM comments WHERE id=$1',[item.commentId]);expect(status.rows[0]).toEqual({status:'REJECTED',version:2});
  const own=await app.inject({method:'GET',url:'/api/v1/me/comment-appeals',headers:{cookie:author.cookie,'x-expected-account':author.id}});expect(own.statusCode).toBe(200);const receipt=own.json().data.items.find((x:{id:string})=>x.id===item.appealId);expect(receipt.status).toBe('UPHELD');expect(receipt.result).toContain('独立复核理由');expect(JSON.stringify(receipt)).not.toContain(who.login);expect(JSON.stringify(receipt)).not.toContain(who.userId);expect(JSON.stringify(receipt)).not.toContain(who.id);
 });
 it('撤销时回到待审而非直接公开，旧评论版本冲突后可刷新',async()=>{
  const author=await account(),who=await reviewer(),item=await caseFor(author,operator,'hide');
  expect((await decide(who,item.appealId,'overturn',2)).statusCode).toBe(409);
  const result=await decide(who,item.appealId,'overturn',3);expect(result.statusCode).toBe(200);expect(result.json().data).toMatchObject({appeal:{status:'OVERTURNED'},version:2,comment:{status:'PENDING_REVIEW',version:4},review:{action:'overturn',effect:'RETURNED_TO_REVIEW'}});
  const publicRows=(await read(item.postId)).json().data.items;expect(JSON.stringify(publicRows)).not.toContain('评论申诉独立复核的正文');
  const history=await db.query('SELECT action,from_state,to_state FROM comment_review_events WHERE comment_id=$1 ORDER BY version DESC LIMIT 1',[item.commentId]);expect(history.rows[0]).toEqual({action:'restore',from_state:'HIDDEN',to_state:'PENDING_REVIEW'});
 });
 it('评论撤回或后续状态变化后只记录复核结果，不恢复评论',async()=>{
  const author=await account(),who=await reviewer(),item=await caseFor(author);
  const withdrawn=await app.inject({method:'POST',url:`/api/v1/me/comments/${item.commentId}/withdraw`,headers:headers(author),payload:{expectedVersion:2}});expect(withdrawn.statusCode).toBe(200);
  expect((await decide(who,item.appealId,'overturn',2)).statusCode).toBe(409);
  const result=await decide(who,item.appealId,'overturn',3);expect(result.statusCode).toBe(200);expect(result.json().data).toMatchObject({appeal:{status:'OVERTURNED'},review:{effect:'UNCHANGED_LATER_STATE'},comment:{status:'WITHDRAWN',version:3}});
  expect((await db.query('SELECT status FROM comments WHERE id=$1',[item.commentId])).rows[0]).toEqual({status:'WITHDRAWN'});
 });
 it('并发复核仅一份决定生效，复核记录不可篡改',async()=>{
  const author=await account(),one=await reviewer(),two=await reviewer(),item=await caseFor(author);
  const outcomes=await Promise.all([decide(one,item.appealId,'uphold'),decide(two,item.appealId,'overturn')]);expect(outcomes.map(x=>x.statusCode).sort()).toEqual([200,409]);
  const found=await db.query('SELECT * FROM comment_appeal_reviews WHERE appeal_id=$1',[item.appealId]);expect(found.rows).toHaveLength(1);
  await expect(db.query("UPDATE comment_appeal_reviews SET reason='篡改' WHERE appeal_id=$1",[item.appealId])).rejects.toThrow();
  await expect(db.query('DELETE FROM comment_appeal_reviews WHERE appeal_id=$1',[item.appealId])).rejects.toThrow();
 });
 it('申诉专属图片仅有权后台读取，帖子和评论隐藏后仍可复核',async()=>{
  const author=await account(),reviewerAccount=await reviewer(),editor=await reviewer('DATA_EDITOR'),post=await publishedPost(await account());
  const png=await sharp({create:{width:16,height:12,channels:3,background:'#bcabcc'}}).png().toBuffer();
  const grant=await app.inject({method:'POST',url:'/api/v1/comment-images',headers:headers(author),payload:{purpose:'COMMENT_IMAGE',contentType:'image/png',sizeBytes:png.length}});expect(grant.statusCode).toBe(201);const media=grant.json().data;
  expect((await app.inject({method:'PUT',url:`/api/v1/comment-images/${media.mediaId}/bytes`,headers:{...headers(author),'content-type':'application/octet-stream','x-upload-token':media.uploadToken},payload:png})).statusCode).toBe(200);
  expect((await app.inject({method:'POST',url:`/api/v1/comment-images/${media.mediaId}/complete`,headers:headers(author),payload:{}})).statusCode).toBe(201);
  const submitted=await app.inject({method:'POST',url:`/api/v1/posts/${post.id}/comments`,headers:headers(author),payload:{body:'含图申诉',mediaIds:[media.mediaId]}});expect(submitted.statusCode).toBe(201);const commentId=submitted.json().data.id;
  expect((await reviewComment(operator,commentId,'approve')).statusCode).toBe(200);expect((await reviewComment(operator,commentId,'hide',2)).statusCode).toBe(200);
  const appeal=await app.inject({method:'POST',url:`/api/v1/me/comments/${commentId}/appeals`,headers:headers(author),payload:{expectedVersion:3,reason:'申请复核图片'}});expect(appeal.statusCode).toBe(200);const id=appeal.json().data.id;
  expect((await backend.inject({method:'POST',url:`/api/admin/v1/post-reviews/${post.caseId}/hide`,headers:adminHeaders(operator),payload:{expectedVersion:2,reason:'隐藏原帖'}})).statusCode).toBe(200);
  const url=`/api/admin/v1/comment-appeals/${id}/images/0`;
  expect((await backend.inject({method:'GET',url,headers:{'x-expected-admin':reviewerAccount.login}})).statusCode).toBe(401);
  expect((await backend.inject({method:'GET',url,headers:adminHeaders(editor)})).statusCode).toBe(403);
  expect((await backend.inject({method:'GET',url,headers:{...adminHeaders(reviewerAccount),'x-expected-admin':operator.login}})).statusCode).toBe(412);
  expect((await backend.inject({method:'GET',url:url.replace('/0','/3'),headers:adminHeaders(reviewerAccount)})).statusCode).toBe(404);
  expect((await backend.inject({method:'GET',url:url.replace('/0','/1'),headers:adminHeaders(reviewerAccount)})).statusCode).toBe(404);
  const image=await backend.inject({method:'GET',url,headers:adminHeaders(reviewerAccount)});expect(image.statusCode).toBe(200);expect(image.headers['content-type']).toContain('image/webp');
  const page=await queue(reviewerAccount);expect(page.statusCode,page.body).toBe(200);const item=page.json().data.items.find((x:{appeal:{id:string}})=>x.appeal.id===id);expect(item.mediaIds).toEqual([media.mediaId]);
 });
});
