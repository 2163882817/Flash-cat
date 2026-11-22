import {afterAll,beforeAll,describe,expect,it} from 'vitest';
import {randomBytes,randomUUID} from 'node:crypto';
import {createStoredSession,recordRoleGrant,readCurrentFactCounts} from '@lumi/database';
import {readFile,readdir} from 'node:fs/promises';
import {resolve} from 'node:path';
import {PGlite} from '@electric-sql/pglite';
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
afterAll(async()=>{await backend?.close();await app?.close();await db?.close();});
async function publishedPost(author:Actor,type:'QUESTION'|'GUIDE'|'CHAT'='QUESTION'){const created=await app.inject({method:'POST',url:'/api/v1/posts',headers:headers(author),payload:{type,title:'评论测试公开分享',body:type==='GUIDE'?'攻略'.repeat(100):'这是供评论测试的公开分享正文。',version:type==='GUIDE'?'1.0':'版本未说明',...(type==='GUIDE'?{gameplay:'探险'}:{})}});expect(created.statusCode).toBe(201);const id=created.json().data.id;const cases=await db.query('SELECT id FROM post_review_cases WHERE post_id=$1',[id]);const caseId=(cases.rows[0] as {id:string}).id;const approved=await backend.inject({method:'POST',url:`/api/admin/v1/post-reviews/${caseId}/approve`,headers:adminHeaders(operator),payload:{expectedVersion:1,reason:'隔离审核'}});expect(approved.statusCode).toBe(200);return {id,caseId};}


type Kind='GUIDE'|'ANSWER';
const mark=(a:Actor,kind:Kind,id:string,expectedVersion=0,key=randomUUID())=>app.inject({method:'POST',url:`/api/v1/me/helpful/${kind}/${id}`,headers:headers(a,key),payload:{expectedVersion}});
const moderate=(id:string,action:string,expectedVersion:number)=>backend.inject({method:'POST',url:`/api/admin/v1/post-reviews/${id}/${action}`,headers:adminHeaders(operator),payload:{expectedVersion,reason:'隔离审核'}});
const reviewComment=(id:string,action:string,expectedVersion:number)=>backend.inject({method:'POST',url:`/api/admin/v1/comment-reviews/${id}/${action}`,headers:adminHeaders(operator),payload:{expectedVersion,reason:'隔离审核'}});
async function comment(a:Actor,post:string,parentId?:string,approve=true){const r=await app.inject({method:'POST',url:`/api/v1/posts/${post}/comments`,headers:headers(a),payload:{body:'一条隔离测试回答',...(parentId?{parentId}:{})}});expect(r.statusCode).toBe(201);const id=r.json().data.id;if(approve)expect((await reviewComment(id,'approve',1)).statusCode).toBe(200);return id as string;}
type Fact={event_id:string;kind:string;post_id:string;comment_id:string|null;actor_id:string;related_user_id:string|null;source_version:number;revision_no:number|null;occurred_at:Date};
async function helpfulFacts(postId:string,current=false){return (await db.query(`SELECT * FROM ${current?'analytics_current_facts':'analytics_fact_events'} WHERE post_id=$1 AND kind='HELPFUL_MARKED' ORDER BY event_id`,[postId])).rows as Fact[];}
async function source(kind:Kind,id:string,owner:string){return (await db.query('SELECT * FROM helpful_votes WHERE kind=$1 AND target_id=$2 AND owner_id=$3',[kind,id,owner])).rows[0] as {event_id:string|null;marked_at:Date|null;active:boolean;version:number};}
describe('有帮助服务端事实',()=>{
 it('攻略及答案真实标记各捕获一次，幂等重放和自评不增加事实',async()=>{
  const postAuthor=await account(),answerer=await account(),viewer=await account(),guide=await publishedPost(postAuthor,'GUIDE'),question=await publishedPost(postAuthor),answer=await comment(answerer,question.id),key=randomUUID();
  expect((await mark(postAuthor,'GUIDE',guide.id)).statusCode).toBe(403);
  expect((await mark(answerer,'ANSWER',answer)).statusCode).toBe(403);
  expect(await helpfulFacts(guide.id)).toHaveLength(0);expect(await helpfulFacts(question.id)).toHaveLength(0);
  expect((await mark(viewer,'GUIDE',guide.id,0,key)).statusCode).toBe(200);expect((await mark(viewer,'GUIDE',guide.id,0,key)).statusCode).toBe(200);
  expect((await mark(viewer,'GUIDE',guide.id,1)).statusCode).toBe(409);expect((await mark(viewer,'ANSWER',answer)).statusCode).toBe(200);
  const g=await helpfulFacts(guide.id),a=await helpfulFacts(question.id),gs=await source('GUIDE',guide.id,viewer.id),as=await source('ANSWER',answer,viewer.id);
  expect(g).toHaveLength(1);expect(a).toHaveLength(1);
  expect(g[0]).toMatchObject({event_id:gs.event_id,post_id:guide.id,comment_id:null,actor_id:viewer.id,related_user_id:postAuthor.id,source_version:1,revision_no:null});
  expect(a[0]).toMatchObject({event_id:as.event_id,post_id:question.id,comment_id:answer,actor_id:viewer.id,related_user_id:answerer.id,source_version:1,revision_no:null});
  expect(new Date(g[0].occurred_at).getTime()).toBe(new Date(gs.marked_at!).getTime());expect(new Date(a[0].occurred_at).getTime()).toBe(new Date(as.marked_at!).getTime());
  expect(await helpfulFacts(guide.id,true)).toHaveLength(1);expect(await helpfulFacts(question.id,true)).toHaveLength(1);
  const day=(await db.query("SELECT to_char((occurred_at AT TIME ZONE 'Asia/Shanghai')::date,'YYYY-MM-DD') AS day FROM analytics_fact_events WHERE event_id=$1",[g[0].event_id])).rows[0] as {day:string};
  const counts=await readCurrentFactCounts(db,day.day,day.day),row=counts.find(x=>x.kind==='HELPFUL_MARKED');expect(row).toBeDefined();expect(row!.eventCount).toBeGreaterThanOrEqual(2);expect(row!.actorCount).toBeGreaterThanOrEqual(1);expect(Object.keys(row!).sort()).toEqual(['actorCount','businessDay','eventCount','kind']);
 });
 it('事务回滚不留事实，并拒绝伪造、篡改事件和来源身份',async()=>{
  const author=await account(),viewer=await account(),rolled=await account(),guide=await publishedPost(author,'GUIDE');expect((await mark(viewer,'GUIDE',guide.id)).statusCode).toBe(200);const [fact]=await helpfulFacts(guide.id);
  await expect(db.transaction(async tx=>{await tx.query("INSERT INTO helpful_votes(kind,target_id,post_id,answer_id,owner_id,active,version) VALUES('GUIDE',$1,$1,NULL,$2,true,1)",[guide.id,rolled.id]);throw Error('ROLLBACK_TEST');})).rejects.toThrow('ROLLBACK_TEST');
  expect(await helpfulFacts(guide.id)).toHaveLength(1);expect((await db.query('SELECT 1 FROM helpful_votes WHERE target_id=$1 AND owner_id=$2',[guide.id,rolled.id])).rows).toHaveLength(0);
  await expect(db.query("INSERT INTO analytics_fact_events(event_id,kind,post_id,comment_id,actor_id,related_user_id,source_version,revision_no,occurred_at) SELECT $1,kind,post_id,comment_id,actor_id,related_user_id,source_version,revision_no,occurred_at FROM analytics_fact_events WHERE event_id=$2",[randomUUID(),fact.event_id])).rejects.toThrow();
  await expect(db.query('UPDATE analytics_fact_events SET occurred_at=clock_timestamp() WHERE event_id=$1',[fact.event_id])).rejects.toThrow();await expect(db.query('DELETE FROM analytics_fact_events WHERE event_id=$1',[fact.event_id])).rejects.toThrow();
  await expect(db.query('UPDATE helpful_votes SET event_id=$1 WHERE event_id=$2',[randomUUID(),fact.event_id])).rejects.toThrow();
  await expect(db.query('UPDATE helpful_votes SET marked_at=marked_at+interval \'1 minute\' WHERE event_id=$1',[fact.event_id])).rejects.toThrow();
  await expect(db.query('UPDATE helpful_votes SET owner_id=$1 WHERE event_id=$2',[rolled.id,fact.event_id])).rejects.toThrow();
  expect((await helpfulFacts(guide.id))[0].event_id).toBe(fact.event_id);
 });
 it('排除标记覆盖反馈者、答案作者及帖作者，解除后按当前资格重算',async()=>{
  const author=await account(),answerer=await account(),viewer=await account(),post=await publishedPost(author),answer=await comment(answerer,post.id);expect((await mark(viewer,'ANSWER',answer)).statusCode).toBe(200);expect(await helpfulFacts(post.id,true)).toHaveLength(1);
  for(const id of [viewer.id,answerer.id,author.id]){await db.query("INSERT INTO analytics_account_exclusions(user_id,category) VALUES($1,'TEST')",[id]);expect(await helpfulFacts(post.id,true)).toHaveLength(0);expect(await helpfulFacts(post.id)).toHaveLength(1);await db.query('DELETE FROM analytics_account_exclusions WHERE user_id=$1',[id]);expect(await helpfulFacts(post.id,true)).toHaveLength(1);}
 });
 it('评论隐藏、撤回及祖先隐藏移出当前投影，源事实保留',async()=>{
  const author=await account(),answerer=await account(),viewer=await account(),post=await publishedPost(author),root=await comment(answerer,post.id),child=await comment(answerer,post.id,root);expect((await mark(viewer,'ANSWER',child)).statusCode).toBe(200);expect(await helpfulFacts(post.id,true)).toHaveLength(1);
  expect((await reviewComment(root,'hide',2)).statusCode).toBe(200);expect(await helpfulFacts(post.id,true)).toHaveLength(0);expect(await helpfulFacts(post.id)).toHaveLength(1);
  expect((await reviewComment(root,'restore',3)).statusCode).toBe(200);expect((await reviewComment(root,'approve',4)).statusCode).toBe(200);
  expect(await helpfulFacts(post.id,true)).toHaveLength(1);
  expect((await reviewComment(child,'hide',2)).statusCode).toBe(200);expect(await helpfulFacts(post.id,true)).toHaveLength(0);expect((await reviewComment(child,'restore',3)).statusCode).toBe(200);expect((await reviewComment(child,'approve',4)).statusCode).toBe(200);expect(await helpfulFacts(post.id,true)).toHaveLength(0);
  expect((await source('ANSWER',child,viewer.id)).active).toBe(false);expect((await mark(viewer,'ANSWER',child,2)).statusCode).toBe(409);
  const second=await comment(answerer,post.id);expect((await mark(viewer,'ANSWER',second)).statusCode).toBe(200);expect((await app.inject({method:'POST',url:`/api/v1/me/comments/${second}/withdraw`,headers:headers(answerer),payload:{expectedVersion:2}})).statusCode).toBe(200);expect(await helpfulFacts(post.id,true)).toHaveLength(0);expect(await helpfulFacts(post.id)).toHaveLength(2);
 });
 it('拉黑、账号停用及帖子隐藏令反馈失效，恢复后不能复活',async()=>{
  const author=await account(),a=await account(),b=await account(),c=await account(),post=await publishedPost(author,'GUIDE');for(const user of [a,b,c])expect((await mark(user,'GUIDE',post.id)).statusCode).toBe(200);expect(await helpfulFacts(post.id,true)).toHaveLength(3);
  const block=(method:'PUT'|'DELETE')=>app.inject({method,url:'/api/v1/me/blocks/'+a.id,headers:headers(author),payload:{}});expect((await block('PUT')).statusCode).toBe(200);expect(await helpfulFacts(post.id,true)).toHaveLength(2);expect((await block('DELETE')).statusCode).toBe(200);expect(await helpfulFacts(post.id,true)).toHaveLength(2);
  await expect(db.query('UPDATE helpful_votes SET active=true WHERE target_id=$1 AND owner_id=$2',[post.id,a.id])).rejects.toThrow();
  await db.query("UPDATE users SET status='DELETION_PENDING' WHERE id=$1",[b.id]);expect(await helpfulFacts(post.id,true)).toHaveLength(1);await db.query("UPDATE users SET status='ACTIVE' WHERE id=$1",[b.id]);expect(await helpfulFacts(post.id,true)).toHaveLength(1);
  expect((await moderate(post.caseId,'hide',2)).statusCode).toBe(200);expect(await helpfulFacts(post.id,true)).toHaveLength(0);expect(await helpfulFacts(post.id)).toHaveLength(3);expect((await source('GUIDE',post.id,c.id)).active).toBe(false);
 });
});
it('迁移不回填已有反馈，新标记从迁移后开始捕获',async()=>{
 const saved={db,app,backend,operator,csrf,adminCsrf},old=await PGlite.create(),root=resolve('../../packages/database/prisma/migrations'),migration='20261113090000_analytics_helpful_facts';let oldClosed=false;
 const oldDb={query:old.query.bind(old),transaction:old.transaction.bind(old),close:async()=>{if(!oldClosed){oldClosed=true;await old.close();}}} as unknown as AuthDatabase;
 try{
  const migrations=(await readdir(root,{withFileTypes:true})).filter(v=>v.isDirectory()).map(v=>v.name).sort();
  for(const dir of migrations.filter(name=>name<migration))await old.exec(await readFile(resolve(root,dir,'migration.sql'),'utf8'));
  db=oldDb;const auth=new EmailAuthService(db,{async send(){throw Error('external mail forbidden');}},settings),posts=new PublicQuestionService(db,settings.sourceKey,settings.namespace),admin=new AdminAuthService(db,adminSettings);
  app=await createApiApplication(AppModule.configure({channel:'smtp',environment:'test'},auth,undefined,new BlockService(db,auth,settings.sourceKey,settings.namespace),new QuestionService(db,auth,settings.sourceKey,settings.namespace),undefined,posts,undefined,undefined,undefined,new CommentService(db,auth,posts,settings.sourceKey,settings.namespace),undefined,new QuestionResolutionService(db,auth,posts),new PostLikeService(db,auth,posts),new HelpfulService(db,auth,posts)));
  backend=await createApiApplication(AdminModule.configure(admin,undefined,new AdminPostReviewService(db,admin),undefined,undefined,new AdminCommentService(db,admin,posts,adminSettings.signingKey,adminSettings.namespace)),undefined,'api/admin/v1');
  csrf=(await app.inject({method:'GET',url:'/api/v1/auth/config'})).json().data.csrfToken;adminCsrf=(await backend.inject({method:'GET',url:'/api/admin/v1/auth/config'})).json().data.csrfToken;operator=await reviewer();
  const author=await account(),viewer=await account(),fresh=await account(),guide=await publishedPost(author,'GUIDE'),key=randomUUID();expect((await mark(viewer,'GUIDE',guide.id,0,key)).statusCode).toBe(200);
  for(const dir of migrations.filter(name=>name>=migration))await old.exec(await readFile(resolve(root,dir,'migration.sql'),'utf8'));
  expect(await helpfulFacts(guide.id)).toHaveLength(0);expect(await source('GUIDE',guide.id,viewer.id)).toMatchObject({event_id:null,marked_at:null,active:true});
  expect((await mark(viewer,'GUIDE',guide.id,0,key)).statusCode).toBe(200);expect(await helpfulFacts(guide.id)).toHaveLength(0);
  expect((await mark(fresh,'GUIDE',guide.id)).statusCode).toBe(200);expect(await helpfulFacts(guide.id)).toHaveLength(1);expect(await helpfulFacts(guide.id,true)).toHaveLength(1);
 }finally{try{if(app!==saved.app)await app.close();if(backend!==saved.backend)await backend.close();await oldDb.close();}finally{({db,app,backend,operator,csrf,adminCsrf}=saved);}}
},45000);
