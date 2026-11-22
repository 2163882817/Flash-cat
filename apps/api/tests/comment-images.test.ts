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
import sharp from 'sharp';
import {CommentMediaService} from '../src/media/comment-media.service.js';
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
 app=await createApiApplication(AppModule.configure({channel:'smtp',environment:'test'},auth,undefined,new BlockService(db,auth,settings.sourceKey,settings.namespace),new QuestionService(db,auth,settings.sourceKey,settings.namespace),undefined,posts,undefined,undefined,undefined,new CommentService(db,auth,posts,settings.sourceKey,settings.namespace),undefined,new QuestionResolutionService(db,auth,posts),new PostLikeService(db,auth,posts),undefined,undefined,new CommentMediaService(db,auth)));
 backend=await createApiApplication(AdminModule.configure(admin,undefined,new AdminPostReviewService(db,admin),undefined,undefined,new AdminCommentService(db,admin,posts,adminSettings.signingKey,adminSettings.namespace)),undefined,'api/admin/v1');
 csrf=(await app.inject({method:'GET',url:'/api/v1/auth/config'})).json().data.csrfToken;adminCsrf=(await backend.inject({method:'GET',url:'/api/admin/v1/auth/config'})).json().data.csrfToken;operator=await reviewer();
},30000);
afterAll(async()=>{await backend?.close();await app?.close();await db?.close();});
async function publishedPost(author:Actor){const created=await app.inject({method:'POST',url:'/api/v1/posts',headers:headers(author),payload:{type:'QUESTION',title:'评论测试公开分享',body:'这是供评论测试的公开分享正文。',version:'版本未说明'}});expect(created.statusCode).toBe(201);const id=created.json().data.id;const cases=await db.query('SELECT id FROM post_review_cases WHERE post_id=$1',[id]);const caseId=(cases.rows[0] as {id:string}).id;const approved=await backend.inject({method:'POST',url:`/api/admin/v1/post-reviews/${caseId}/approve`,headers:adminHeaders(operator),payload:{expectedVersion:1,reason:'隔离审核'}});expect(approved.statusCode).toBe(200);return {id,caseId};}


type Grant={mediaId:string;uploadToken:string};
const bytes=()=>sharp({create:{width:16,height:12,channels:3,background:'#bcabcc'}}).png().toBuffer();
const grant=(a:Actor,b:Buffer,over:Record<string,unknown>={})=>app.inject({method:'POST',url:'/api/v1/comment-images',headers:headers(a),payload:{purpose:'COMMENT_IMAGE',contentType:'image/png',sizeBytes:b.length,...over}});
const put=(a:Actor,g:Grant,b:Buffer)=>app.inject({method:'PUT',url:`/api/v1/comment-images/${g.mediaId}/bytes`,headers:{...headers(a),'content-type':'application/octet-stream','x-upload-token':g.uploadToken},payload:b});
const complete=(a:Actor,id:string)=>app.inject({method:'POST',url:`/api/v1/comment-images/${id}/complete`,headers:headers(a),payload:{}});
async function upload(a:Actor,b:Buffer){const r=await grant(a,b);expect(r.statusCode).toBe(201);const g=r.json().data as Grant;expect((await put(a,g,b)).statusCode).toBe(200);expect((await complete(a,g.mediaId)).json().data).toMatchObject({technicalChecked:true});return g.mediaId;}
const submit=(a:Actor,postId:string,mediaIds:string[],key=randomUUID())=>app.inject({method:'POST',url:`/api/v1/posts/${postId}/comments`,headers:headers(a,key),payload:{body:'带图测试评论',mediaIds}});
const image=(id:string,pos:number,a?:Actor)=>app.inject({method:'GET',url:`/api/v1/${a?'me/':''}comments/${id}/images/${pos}`,...a?{headers:{cookie:a.cookie,'x-expected-account':a.id}}:{}});
const review=(id:string,action:string,expectedVersion:number)=>backend.inject({method:'POST',url:`/api/admin/v1/comment-reviews/${id}/${action}`,headers:adminHeaders(operator),payload:{expectedVersion,reason:'隔离审核'}});
describe('评论配图',()=>{
 it('限制类型大小、账号及上传令牌，未技术通过不可引用',async()=>{
  const author=await account(),a=await account(),b=await account(),post=await publishedPost(author),png=await bytes();for(const bad of [{purpose:'POST_IMAGE'},{contentType:'image/svg+xml'},{sizeBytes:0},{sizeBytes:10485761}])expect((await grant(a,png,bad)).statusCode).toBe(400);
  const g=(await grant(a,png)).json().data as Grant;expect((await put(b,g,png)).statusCode).toBeGreaterThanOrEqual(400);expect((await put(a,{...g,uploadToken:'0'.repeat(64)},png)).statusCode).toBe(403);expect((await submit(a,post.id,[g.mediaId])).statusCode).toBeGreaterThanOrEqual(400);expect((await put(a,g,png)).statusCode).toBe(200);expect((await complete(a,g.mediaId)).json().data.technicalChecked).toBe(true);
  expect((await submit(b,post.id,[g.mediaId])).statusCode).toBeGreaterThanOrEqual(400);
 });
 it('三图按顺序绑定，待审仅作者可读，重放不重复且禁止复用',async()=>{
  const author=await account(),a=await account(),other=await account(),post=await publishedPost(author),png=await bytes(),ids=[];for(let i=0;i<3;i++)ids.push(await upload(a,png));
  expect((await submit(a,post.id,[ids[0],ids[0]])).statusCode).toBe(400);expect((await submit(a,post.id,[...ids,randomUUID()])).statusCode).toBe(400);
  const key=randomUUID(),created=await submit(a,post.id,ids,key);expect(created.statusCode).toBe(201);const id=created.json().data.id;expect((await submit(a,post.id,ids,key)).json().data.id).toBe(id);expect((await submit(a,post.id,ids)).statusCode).toBeGreaterThanOrEqual(400);
  expect((await image(id,0)).statusCode).toBe(404);const adminUrl=`/api/admin/v1/comment-reviews/${id}/images/0`;expect((await backend.inject({method:'GET',url:adminUrl,headers:{'x-expected-admin':operator.login}})).statusCode).toBe(401);expect((await backend.inject({method:'GET',url:adminUrl,headers:adminHeaders(operator)})).statusCode).toBe(200);expect((await image(id,0,other)).statusCode).toBeGreaterThanOrEqual(400);for(let i=0;i<3;i++)expect((await image(id,i,a)).statusCode).toBe(200);expect((await image(id,3,a)).statusCode).toBe(404);
  const rows=await db.query('SELECT id,position FROM comment_images WHERE comment_id=$1 ORDER BY position',[id]);expect(rows.rows.map((x:any)=>x.id)).toEqual(ids);
  expect((await review(id,'approve',1)).statusCode).toBe(200);for(let i=0;i<3;i++)expect((await image(id,i)).statusCode).toBe(200);
  expect((await review(id,'hide',2)).statusCode).toBe(200);expect((await backend.inject({method:'GET',url:adminUrl,headers:adminHeaders(operator)})).statusCode).toBe(404);expect((await image(id,0)).statusCode).toBe(404);expect((await image(id,0,a)).statusCode).toBe(404);expect((await review(id,'restore',3)).statusCode).toBe(200);expect((await image(id,0)).statusCode).toBe(404);expect((await image(id,0,a)).statusCode).toBe(200);
 });
 it('撤回及帖子作者停用后图片拒读',async()=>{
  const author=await account(),a=await account(),post=await publishedPost(author),id1=await upload(a,await bytes()),created=await submit(a,post.id,[id1]),id=created.json().data.id;expect(created.statusCode).toBe(201);expect((await review(id,'approve',1)).statusCode).toBe(200);expect((await app.inject({method:'POST',url:`/api/v1/me/comments/${id}/withdraw`,headers:headers(a),payload:{expectedVersion:2}})).statusCode).toBe(200);expect((await image(id,0)).statusCode).toBe(404);expect((await image(id,0,a)).statusCode).toBe(404);expect((await backend.inject({method:'GET',url:`/api/admin/v1/comment-reviews/${id}/images/0`,headers:adminHeaders(operator)})).statusCode).toBe(404);
  const id2=await upload(a,await bytes()),created2=await submit(a,post.id,[id2]),comment2=created2.json().data.id;expect((await review(comment2,'approve',1)).statusCode).toBe(200);await db.query("UPDATE users SET status='DELETION_PENDING' WHERE id=$1",[author.id]);expect((await backend.inject({method:'GET',url:`/api/admin/v1/comment-reviews/${comment2}/images/0`,headers:adminHeaders(operator)})).statusCode).toBe(404);expect((await image(comment2,0)).statusCode).toBe(404);expect((await image(comment2,0,a)).statusCode).toBe(404);
 });
});
