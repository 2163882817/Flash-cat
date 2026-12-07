import {afterAll,beforeAll,describe,expect,it} from 'vitest';
import {randomBytes,randomUUID} from 'node:crypto';
import {readFile,readdir} from 'node:fs/promises';
import {resolve} from 'node:path';
import {PGlite} from '@electric-sql/pglite';
import {createStoredSession,recordRoleGrant,readCurrentFactCounts} from '@lumi/database';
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
afterAll(async()=>{await backend?.close();await app?.close();await db?.close();});
async function publishedPost(author:Actor){const created=await app.inject({method:'POST',url:'/api/v1/posts',headers:headers(author),payload:{type:'QUESTION',title:'评论测试公开分享',body:'这是供评论测试的公开分享正文。',version:'版本未说明'}});expect(created.statusCode).toBe(201);const id=created.json().data.id;const cases=await db.query('SELECT id FROM post_review_cases WHERE post_id=$1',[id]);const caseId=(cases.rows[0] as {id:string}).id;const approved=await backend.inject({method:'POST',url:`/api/admin/v1/post-reviews/${caseId}/approve`,headers:adminHeaders(operator),payload:{expectedVersion:1,reason:'隔离审核'}});expect(approved.statusCode).toBe(200);return {id,caseId};}
const send=(a:Actor,postId:string,body:string,parentId?:string,key=randomUUID())=>app.inject({method:'POST',url:`/api/v1/posts/${postId}/comments`,headers:headers(a,key),payload:{body,...(parentId?{parentId}:{})}});
const review=(who:Reviewer,id:string,action:string,expectedVersion=1)=>backend.inject({method:'POST',url:`/api/admin/v1/comment-reviews/${id}/${action}`,headers:adminHeaders(who),payload:{expectedVersion,reason:'隔离审核评论'}});
const withdraw=(a:Actor,id:string,expectedVersion:number)=>app.inject({method:'POST',url:`/api/v1/me/comments/${id}/withdraw`,headers:headers(a),payload:{expectedVersion}});
async function submitted(a:Actor,postId:string,body:string,parentId?:string){const r=await send(a,postId,body,parentId);expect(r.statusCode).toBe(201);return r.json().data.id as string;}
async function approved(a:Actor,postId:string,body:string,parentId?:string){const id=await submitted(a,postId,body,parentId);expect((await review(operator,id,'approve')).statusCode).toBe(200);return id;}

const decideResolution=(a:Actor,postId:string,expectedVersion:number,action:'ACCEPT'|'CLEAR'|'RESOLVE',commentId?:string,key=randomUUID())=>app.inject({method:'POST',url:`/api/v1/me/posts/${postId}/resolution`,headers:headers(a,key),payload:{expectedVersion,action,...(commentId?{commentId}:{})}});

type Fact={event_id:string;kind:string;post_id:string;comment_id:string|null;actor_id:string;related_user_id:string|null;source_version:number;revision_no:number|null;occurred_at:Date};
async function events(postId:string){return (await db.query('SELECT * FROM analytics_fact_events WHERE post_id=$1 ORDER BY occurred_at,event_id',[postId])).rows as Fact[];}
async function current(postId:string){return (await db.query('SELECT * FROM analytics_current_facts WHERE post_id=$1',[postId])).rows as Fact[];}
async function setupAccepted(){const author=await account(),answerer=await account(),post=await publishedPost(author),commentId=await approved(answerer,post.id,'测试答案正文不能进入事件');const response=await decideResolution(author,post.id,0,'ACCEPT',commentId);expect(response.statusCode).toBe(200);return {author,answerer,post,commentId};}

describe('发布与采纳事实事件',()=>{
 it('只捕获发布和真实采纳；重复请求及源事件重投递去重，字段与源一致且不可伪造篡改',async()=>{
  const author=await account(),answerer=await account(),post=await publishedPost(author),commentId=await approved(answerer,post.id,'不进入事实表的正文'),key=randomUUID();
  expect((await decideResolution(author,post.id,0,'ACCEPT',commentId,key)).statusCode).toBe(200);expect((await decideResolution(author,post.id,0,'ACCEPT',commentId,key)).statusCode).toBe(200);
  const facts=await events(post.id);expect(facts).toHaveLength(2);const published=facts.find(f=>f.kind==='POST_PUBLISHED')!,accepted=facts.find(f=>f.kind==='ANSWER_ACCEPTED')!;
  expect(published).toMatchObject({post_id:post.id,comment_id:null,actor_id:author.id,related_user_id:null});expect(accepted).toMatchObject({post_id:post.id,comment_id:commentId,actor_id:author.id,related_user_id:answerer.id,source_version:1,revision_no:null});
  const srcPub=(await db.query('SELECT event_id,review_version FROM post_publications WHERE post_id=$1',[post.id])).rows[0];expect(published).toMatchObject({event_id:(srcPub as {event_id:string}).event_id,source_version:(srcPub as {review_version:number}).review_version});
  const srcAccept=(await db.query("SELECT id FROM question_resolution_events WHERE post_id=$1 AND action='ACCEPT'",[post.id])).rows[0] as {id:string};expect(accepted.event_id).toBe(srcAccept.id);
  await db.query('INSERT INTO analytics_fact_events SELECT * FROM analytics_fact_events WHERE event_id=$1 ON CONFLICT(event_id) DO NOTHING',[accepted.event_id]);expect(await events(post.id)).toHaveLength(2);
  await expect(db.query('UPDATE analytics_fact_events SET actor_id=$2 WHERE event_id=$1',[accepted.event_id,answerer.id])).rejects.toThrow();
  await expect(db.query('DELETE FROM analytics_fact_events WHERE event_id=$1',[accepted.event_id])).rejects.toThrow();
  await expect(db.query('INSERT INTO analytics_fact_events SELECT $2,kind,post_id,comment_id,actor_id,related_user_id,source_version,revision_no,occurred_at FROM analytics_fact_events WHERE event_id=$1',[accepted.event_id,randomUUID()])).rejects.toThrow();
  const columns=(await db.query("SELECT column_name FROM information_schema.columns WHERE table_name='analytics_fact_events' ORDER BY ordinal_position",[])).rows.map(x=>(x as {column_name:string}).column_name);
  expect(columns).toEqual(['event_id','kind','post_id','comment_id','actor_id','related_user_id','source_version','revision_no','occurred_at']);expect(JSON.stringify(facts)).not.toContain('不进入事实表的正文');
  expect((await decideResolution(author,post.id,1,'CLEAR')).statusCode).toBe(200);expect((await decideResolution(author,post.id,2,'RESOLVE')).statusCode).toBe(200);expect(await events(post.id)).toHaveLength(2);
 });
 it('取消采纳与重新采纳保留历史但当前仅计一次；自行解决不产生采纳事实',async()=>{
  const {author,post,commentId}=await setupAccepted();expect((await current(post.id)).filter(f=>f.kind==='ANSWER_ACCEPTED')).toHaveLength(1);
  expect((await decideResolution(author,post.id,1,'CLEAR')).statusCode).toBe(200);expect((await current(post.id)).filter(f=>f.kind==='ANSWER_ACCEPTED')).toHaveLength(0);
  expect((await decideResolution(author,post.id,2,'ACCEPT',commentId)).statusCode).toBe(200);expect((await events(post.id)).filter(f=>f.kind==='ANSWER_ACCEPTED')).toHaveLength(2);expect((await current(post.id)).filter(f=>f.kind==='ANSWER_ACCEPTED')).toMatchObject([{source_version:3}]);
  expect((await decideResolution(author,post.id,3,'CLEAR')).statusCode).toBe(200);const own=await approved(author,post.id,'自己回答');expect((await decideResolution(author,post.id,4,'ACCEPT',own)).statusCode).toBe(200);expect((await events(post.id)).filter(f=>f.kind==='ANSWER_ACCEPTED')).toHaveLength(2);expect((await current(post.id)).filter(f=>f.kind==='ANSWER_ACCEPTED')).toHaveLength(0);
 });
 it('评论隐藏、撤回和原帖隐藏均立即从当前事实排除，历史保留',async()=>{
  const {author,post,commentId}=await setupAccepted();expect((await review(operator,commentId,'hide',2)).statusCode).toBe(200);expect((await current(post.id)).filter(f=>f.kind==='ANSWER_ACCEPTED')).toHaveLength(0);expect((await events(post.id)).filter(f=>f.kind==='ANSWER_ACCEPTED')).toHaveLength(1);
  const post2=await publishedPost(author),answerer=await account(),id2=await approved(answerer,post2.id,'另一个答案');expect((await decideResolution(author,post2.id,0,'ACCEPT',id2)).statusCode).toBe(200);expect((await withdraw(answerer,id2,2)).statusCode).toBe(200);expect((await current(post2.id)).filter(f=>f.kind==='ANSWER_ACCEPTED')).toHaveLength(0);
  expect((await backend.inject({method:'POST',url:`/api/admin/v1/post-reviews/${post.caseId}/hide`,headers:adminHeaders(operator),payload:{expectedVersion:2,reason:'隐藏原帖'}})).statusCode).toBe(200);expect(await current(post.id)).toHaveLength(0);expect(await events(post.id)).toHaveLength(2);
  expect((await backend.inject({method:'POST',url:`/api/admin/v1/post-reviews/${post.caseId}/restore`,headers:adminHeaders(operator),payload:{expectedVersion:3,reason:'恢复待审'}})).statusCode).toBe(200);expect((await backend.inject({method:'POST',url:`/api/admin/v1/post-reviews/${post.caseId}/approve`,headers:adminHeaders(operator),payload:{expectedVersion:4,reason:'重新审核通过'}})).statusCode).toBe(200);
  expect((await events(post.id)).filter(f=>f.kind==='POST_PUBLISHED')).toHaveLength(2);expect((await current(post.id)).filter(f=>f.kind==='POST_PUBLISHED')).toMatchObject([{source_version:5}]);expect((await current(post.id)).filter(f=>f.kind==='ANSWER_ACCEPTED')).toHaveLength(0);
 });
 it('测试、机器人、滥用标记对双方实时生效，未知类别被拒绝',async()=>{
  const {author,answerer,post}=await setupAccepted();for(const user of [author,answerer])for(const category of ['TEST','BOT','ABUSE']){
   await db.query('INSERT INTO analytics_account_exclusions(user_id,category) VALUES($1,$2)',[user.id,category]);expect((await current(post.id)).filter(f=>f.kind==='ANSWER_ACCEPTED')).toHaveLength(0);if(user.id===author.id)expect(await current(post.id)).toHaveLength(0);
   await db.query('DELETE FROM analytics_account_exclusions WHERE user_id=$1',[user.id]);expect((await current(post.id)).filter(f=>f.kind==='ANSWER_ACCEPTED')).toHaveLength(1);
  }
  await expect(db.query("INSERT INTO analytics_account_exclusions(user_id,category) VALUES($1,'OTHER')",[answerer.id])).rejects.toThrow();
 });
 it('作者或答主停用、双向拉黑使当前采纳不可计数',async()=>{
  const first=await setupAccepted();await db.query("UPDATE users SET status='DELETION_PENDING' WHERE id=$1",[first.answerer.id]);expect((await current(first.post.id)).filter(f=>f.kind==='ANSWER_ACCEPTED')).toHaveLength(0);
  const second=await setupAccepted();await db.query("UPDATE users SET status='DELETION_PENDING' WHERE id=$1",[second.author.id]);expect(await current(second.post.id)).toHaveLength(0);
  const third=await setupAccepted();expect((await app.inject({method:'PUT',url:'/api/v1/me/blocks/'+third.author.id,headers:headers(third.answerer),payload:{}})).statusCode).toBe(200);expect((await current(third.post.id)).filter(f=>f.kind==='ANSWER_ACCEPTED')).toHaveLength(0);
  const fourth=await setupAccepted();expect((await app.inject({method:'PUT',url:'/api/v1/me/blocks/'+fourth.answerer.id,headers:headers(fourth.author),payload:{}})).statusCode).toBe(200);expect((await current(fourth.post.id)).filter(f=>f.kind==='ANSWER_ACCEPTED')).toHaveLength(0);
 });
 it('事实写入失败时发布和采纳业务事务均回滚',async()=>{
  const author=await account(),answerer=await account(),created=await app.inject({method:'POST',url:'/api/v1/posts',headers:headers(author),payload:{type:'QUESTION',title:'事务事实回滚测试',body:'用于验证事实与发布的事务一致性。',version:'版本未说明'}});expect(created.statusCode).toBe(201);const id=created.json().data.id,caseId=((await db.query('SELECT id FROM post_review_cases WHERE post_id=$1',[id])).rows[0] as {id:string}).id;
  await db.query("CREATE FUNCTION test_analytics_fail() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'TEST_ANALYTICS_FAIL'; END; $$",[]);await db.query('CREATE TRIGGER test_analytics_fail AFTER INSERT ON analytics_fact_events FOR EACH ROW EXECUTE FUNCTION test_analytics_fail()',[]);
  try{expect((await backend.inject({method:'POST',url:`/api/admin/v1/post-reviews/${caseId}/approve`,headers:adminHeaders(operator),payload:{expectedVersion:1,reason:'隔离测试'}})).statusCode).toBe(500);expect((await db.query('SELECT event_id FROM post_publications WHERE post_id=$1',[id])).rows).toHaveLength(0);expect(await events(id)).toHaveLength(0);}
  finally{await db.query('DROP TRIGGER test_analytics_fail ON analytics_fact_events',[]);await db.query('DROP FUNCTION test_analytics_fail()',[]);}
  expect((await backend.inject({method:'POST',url:`/api/admin/v1/post-reviews/${caseId}/approve`,headers:adminHeaders(operator),payload:{expectedVersion:1,reason:'隔离测试'}})).statusCode).toBe(200);const commentId=await approved(answerer,id,'采纳事务回滚测试');
  await db.query("CREATE FUNCTION test_analytics_fail() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'TEST_ANALYTICS_FAIL'; END; $$",[]);await db.query('CREATE TRIGGER test_analytics_fail AFTER INSERT ON analytics_fact_events FOR EACH ROW EXECUTE FUNCTION test_analytics_fail()',[]);
  try{expect((await decideResolution(author,id,0,'ACCEPT',commentId)).statusCode).toBe(500);expect((await db.query('SELECT id FROM question_resolution_events WHERE post_id=$1',[id])).rows).toHaveLength(0);expect((await events(id)).filter(f=>f.kind==='ANSWER_ACCEPTED')).toHaveLength(0);}
  finally{await db.query('DROP TRIGGER test_analytics_fail ON analytics_fact_events',[]);await db.query('DROP FUNCTION test_analytics_fail()',[]);}
 });
 it('按上海时区统计合法日期，公开聚合只返回数量',async()=>{
  const {post}=await setupAccepted();const result=await db.query("SELECT to_char(business_day,'YYYY-MM-DD') AS day FROM analytics_current_facts WHERE post_id=$1 LIMIT 1",[post.id]);const day=(result.rows[0] as {day:string}).day,counts=await readCurrentFactCounts(db,day,day);expect(counts.map(row=>row.kind)).toContain('POST_PUBLISHED');expect(counts.map(row=>row.kind)).toContain('ANSWER_ACCEPTED');for(const row of counts)expect(Object.keys(row).sort()).toEqual(['actorCount','businessDay','eventCount','kind']);
  const active=(await db.query("SELECT q.post_id,q.accepted_comment_id,p.author_id FROM question_resolutions q JOIN posts p ON p.id=q.post_id WHERE q.post_id=$1",[post.id])).rows[0] as {post_id:string;accepted_comment_id:string;author_id:string};
  await db.transaction(async tx=>{await tx.query('UPDATE question_resolutions SET version=2 WHERE post_id=$1',[post.id]);await tx.query("INSERT INTO question_resolution_events(post_id,version,action,resolved,accepted_comment_id,actor_id,created_at) VALUES($1,2,'ACCEPT',true,$2,$3,'2026-11-10 16:30:00+00')",[post.id,active.accepted_comment_id,active.author_id]);});
  const shanghai=(await db.query("SELECT to_char(business_day,'YYYY-MM-DD') AS day FROM analytics_current_facts WHERE post_id=$1 AND kind='ANSWER_ACCEPTED'",[post.id])).rows[0];expect(shanghai).toEqual({day:'2026-11-11'});
  expect(await readCurrentFactCounts(db,'1900-01-01','1900-01-01')).toEqual([]);
  const sameAuthor=await account(),baseline=(await readCurrentFactCounts(db,day,day)).find(f=>f.kind==='POST_PUBLISHED')!;await publishedPost(sameAuthor);await publishedPost(sameAuthor);const after=(await readCurrentFactCounts(db,day,day)).find(f=>f.kind==='POST_PUBLISHED')!;expect(after.eventCount-baseline.eventCount).toBe(2);expect(after.actorCount-baseline.actorCount).toBe(1);
  await expect(readCurrentFactCounts(db,'2026-02-30','2026-03-01')).rejects.toThrow();await expect(readCurrentFactCounts(db,'2026-11-12','2026-11-11')).rejects.toThrow();
  await expect(readCurrentFactCounts(db,'0000-01-01','0000-12-31')).rejects.toThrow();
 });
 it('迁移前已存在的发布与采纳不回填，迁移后新事件才进入事实',async()=>{
  const saved={db,app,backend,operator,csrf,adminCsrf},old=await PGlite.create(),root=resolve('../../packages/database/prisma/migrations');let oldClosed=false;const oldDb={query:old.query.bind(old),transaction:old.transaction.bind(old),close:async()=>{if(!oldClosed){oldClosed=true;await old.close();}}} as unknown as AuthDatabase;
  try{
   const delayed=new Set(['20261111160000_analytics_facts','20261112090000_client_interactions','20261113090000_analytics_helpful_facts']);
   const migrations=(await readdir(root,{withFileTypes:true})).filter(v=>v.isDirectory()).map(v=>v.name).sort();
   for(const dir of migrations.filter(name=>!delayed.has(name)))await old.exec(await readFile(resolve(root,dir,'migration.sql'),'utf8'));
   db=oldDb;const auth=new EmailAuthService(db,{async send(){throw Error('external mail forbidden');}},settings),posts=new PublicQuestionService(db,settings.sourceKey,settings.namespace),admin=new AdminAuthService(db,adminSettings);
   app=await createApiApplication(AppModule.configure({channel:'smtp',environment:'test'},auth,undefined,new BlockService(db,auth,settings.sourceKey,settings.namespace),new QuestionService(db,auth,settings.sourceKey,settings.namespace),undefined,posts,undefined,undefined,undefined,new CommentService(db,auth,posts,settings.sourceKey,settings.namespace),undefined,new QuestionResolutionService(db,auth,posts)));
   backend=await createApiApplication(AdminModule.configure(admin,undefined,new AdminPostReviewService(db,admin),undefined,undefined,new AdminCommentService(db,admin,posts,adminSettings.signingKey,adminSettings.namespace)),undefined,'api/admin/v1');
   csrf=(await app.inject({method:'GET',url:'/api/v1/auth/config'})).json().data.csrfToken;adminCsrf=(await backend.inject({method:'GET',url:'/api/admin/v1/auth/config'})).json().data.csrfToken;operator=await reviewer();
   const author=await account(),answerer=await account(),post=await publishedPost(author),comment=await approved(answerer,post.id,'历史答案');expect((await decideResolution(author,post.id,0,'ACCEPT',comment)).statusCode).toBe(200);
   for(const dir of migrations.filter(name=>delayed.has(name)))await old.exec(await readFile(resolve(root,dir,'migration.sql'),'utf8'));expect((await db.query('SELECT event_id FROM analytics_fact_events',[])).rows).toHaveLength(0);expect(await readCurrentFactCounts(db,'2020-01-01','2099-12-31')).toEqual([]);
   expect((await decideResolution(author,post.id,1,'CLEAR')).statusCode).toBe(200);expect((await decideResolution(author,post.id,2,'ACCEPT',comment)).statusCode).toBe(200);await publishedPost(await account());const fresh=(await db.query('SELECT kind FROM analytics_fact_events ORDER BY kind',[])).rows;expect(fresh).toEqual([{kind:'ANSWER_ACCEPTED'},{kind:'POST_PUBLISHED'}]);
  }finally{try{if(app!==saved.app)await app.close();if(backend!==saved.backend)await backend.close();await oldDb.close();}finally{({db,app,backend,operator,csrf,adminCsrf}=saved);}}
 },30000);
});
