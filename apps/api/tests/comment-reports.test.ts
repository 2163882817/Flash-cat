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
import {CommentReportService} from '../src/reports/comment-report.service.js';
import {PostReportService} from '../src/reports/post-report.service.js';
import {AdminCommentReportService} from '../src/admin/admin-comment-reports.js';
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
async function reviewer(role:'OPERATOR'|'DATA_EDITOR'|'BOARD_MODERATOR'='OPERATOR'){const u=await account(),login='comment-report-op-'+(++serial),board=role==='BOARD_MODERATOR'?randomUUID():null;if(board)await db.query('INSERT INTO boards(id,slug,name) VALUES($1,$2,$3)',[board,'test-'+board.slice(0,8),'测试板块']);await recordRoleGrant(db,{userId:u.id,grantedById:u.id,roleCode:role,scope:board?'BOARD':'GLOBAL',boardId:board,grantReason:'隔离测试'});const provisioned=await provisionAdmin(db,{userId:u.id,loginName:login,password,reason:'隔离测试'});const res=await backend.inject({method:'POST',url:'/api/admin/v1/auth/login',headers:{origin:adminSettings.origin,'x-csrf-token':adminCsrf,cookie:'lumi_admin_csrf='+adminCsrf},payload:{loginName:login,password}});expect(res.statusCode).toBe(200);const h=res.headers['set-cookie'],cookies=Array.isArray(h)?h:[String(h)];return {id:provisioned.id,login,cookie:cookies.find(x=>x.startsWith('lumi_admin_session='))!.split(';')[0]};}
type Reviewer=Awaited<ReturnType<typeof reviewer>>;
const headers=(a:Actor,key:string=randomUUID())=>({origin:settings.origins[0],'x-csrf-token':csrf,cookie:a.cookie+'; lumi_csrf='+csrf,'idempotency-key':key,'x-expected-account':a.id});
const adminHeaders=(a:Reviewer)=>({origin:adminSettings.origin,'x-csrf-token':adminCsrf,cookie:a.cookie+'; lumi_admin_csrf='+adminCsrf,'x-expected-admin':a.login});
beforeAll(async()=>{
 db=await createAuthDatabase({driver:'pglite',environment:'test'});const auth=new EmailAuthService(db,{async send(){throw Error('external mail forbidden');}},settings),posts=new PublicQuestionService(db,settings.sourceKey,settings.namespace),admin=new AdminAuthService(db,adminSettings);
 app=await createApiApplication(AppModule.configure({channel:'smtp',environment:'test'},auth,undefined,new BlockService(db,auth,settings.sourceKey,settings.namespace),new QuestionService(db,auth,settings.sourceKey,settings.namespace),undefined,posts,new PostReportService(db,auth,settings.sourceKey,settings.namespace),undefined,undefined,new CommentService(db,auth,posts,settings.sourceKey,settings.namespace),new CommentReportService(db,auth,posts,settings.sourceKey,settings.namespace)));
 backend=await createApiApplication(AdminModule.configure(admin,undefined,new AdminPostReviewService(db,admin),undefined,undefined,new AdminCommentService(db,admin,posts,adminSettings.signingKey,adminSettings.namespace),new AdminCommentReportService(db,admin,adminSettings.signingKey,adminSettings.namespace)),undefined,'api/admin/v1');
 csrf=(await app.inject({method:'GET',url:'/api/v1/auth/config'})).json().data.csrfToken;adminCsrf=(await backend.inject({method:'GET',url:'/api/admin/v1/auth/config'})).json().data.csrfToken;operator=await reviewer();
},30000);
afterAll(async()=>{await backend?.close();await app?.close();});
async function publishedPost(author:Actor){const created=await app.inject({method:'POST',url:'/api/v1/posts',headers:headers(author),payload:{type:'QUESTION',title:'评论测试公开分享',body:'这是供评论测试的公开分享正文。',version:'版本未说明'}});expect(created.statusCode).toBe(201);const id=created.json().data.id;const cases=await db.query('SELECT id FROM post_review_cases WHERE post_id=$1',[id]);const caseId=(cases.rows[0] as {id:string}).id;const approved=await backend.inject({method:'POST',url:`/api/admin/v1/post-reviews/${caseId}/approve`,headers:adminHeaders(operator),payload:{expectedVersion:1,reason:'隔离审核'}});expect(approved.statusCode).toBe(200);return {id,caseId};}
const send=(a:Actor,postId:string,body:string,parentId?:string,key:string=randomUUID())=>app.inject({method:'POST',url:`/api/v1/posts/${postId}/comments`,headers:headers(a,key),payload:{body,...(parentId?{parentId}:{})}});
const read=(postId:string,root?:string)=>app.inject({method:'GET',url:`/api/v1/posts/${postId}/comments`+(root?'?root='+root:'')});
const review=(who:Reviewer,id:string,action:string,expectedVersion=1)=>backend.inject({method:'POST',url:`/api/admin/v1/comment-reviews/${id}/${action}`,headers:adminHeaders(who),payload:{expectedVersion,reason:'隔离审核评论'}});
const withdraw=(a:Actor,id:string,expectedVersion:number)=>app.inject({method:'POST',url:`/api/v1/me/comments/${id}/withdraw`,headers:headers(a),payload:{expectedVersion}});
async function submitted(a:Actor,postId:string,body:string,parentId?:string){const r=await send(a,postId,body,parentId);expect(r.statusCode).toBe(201);return r.json().data.id as string;}
async function approved(a:Actor,postId:string,body:string,parentId?:string){const id=await submitted(a,postId,body,parentId);expect((await review(operator,id,'approve')).statusCode).toBe(200);return id;}

const target=(a:Actor,id:string)=>app.inject({method:'GET',url:`/api/v1/me/comments/${id}/report-target`,headers:{cookie:a.cookie,'x-expected-account':a.id}});
const report=(a:Actor,id:string,key:string=randomUUID(),details='隔离举报说明',commentVersion=2)=>app.inject({method:'POST',url:'/api/v1/comment-reports',headers:headers(a,key),payload:{commentId:id,commentVersion,reason:'SPAM',details,evidence:'隔离证据'}});
const receipts=(a:Actor,query='')=>app.inject({method:'GET',url:'/api/v1/me/comment-reports'+query,headers:{cookie:a.cookie,'x-expected-account':a.id}});
const cases=(a:Reviewer,query='')=>backend.inject({method:'GET',url:'/api/admin/v1/comment-report-cases'+query,headers:{cookie:a.cookie,'x-expected-admin':a.login}});
const decide=(a:Reviewer,id:string,expectedVersion:number,expectedCommentVersion:number,status='ACTIONED')=>backend.inject({method:'POST',url:`/api/admin/v1/comment-report-cases/${id}/decide`,headers:adminHeaders(a),payload:{expectedVersion,expectedCommentVersion,status,result:'隔离处理结果'}});
async function reportedCase(actor:Actor,commentId:string){expect((await report(actor,commentId)).statusCode).toBe(201);let query='',item;do{const response=await cases(operator,query);expect(response.statusCode).toBe(200);const data=response.json().data;item=data.items.find((v:{commentId:string})=>v.commentId===commentId);query=data.nextCursor?'?cursor='+encodeURIComponent(data.nextCursor):'';}while(!item&&query);expect(item).toBeTruthy();return item;}

describe('评论举报和回执',()=>{
 it('报告绑定本人、CSRF、来源和公开目标，不可读取他人回执',async()=>{
  const owner=await account(),speaker=await account(),a=await account(),b=await account(),post=await publishedPost(owner),id=await approved(speaker,post.id,'公开举报目标');
  const t=await target(a,id);expect(t.statusCode).toBe(200);expect(t.json().data).toMatchObject({revision:1,comment:{id,body:'公开举报目标'}});
  const bad={commentId:id,commentVersion:2,reason:'SPAM',details:'说明',evidence:''};
  for(const h of [{...headers(a),origin:'https://evil.example'},{...headers(a),'x-csrf-token':'wrong'}])expect((await app.inject({method:'POST',url:'/api/v1/comment-reports',headers:h,payload:bad})).statusCode).toBe(403);
  expect((await app.inject({method:'POST',url:'/api/v1/comment-reports',headers:{...headers(a),cookie:'lumi_csrf='+csrf},payload:bad})).statusCode).toBe(401);
  expect((await app.inject({method:'POST',url:'/api/v1/comment-reports',headers:{...headers(a),'x-expected-account':b.id},payload:bad})).statusCode).toBe(412);
  const first=await report(a,id);expect(first.statusCode).toBe(201);const receipt=first.json().data;expect(receipt).toMatchObject({commentId:id,postId:post.id,revision:1,status:'SUBMITTED'});expect(JSON.stringify(receipt)).not.toContain('公开举报目标');expect(JSON.stringify(receipt)).not.toContain(speaker.id);
  expect((await receipts(a)).body).toContain(receipt.id);expect((await receipts(b)).body).not.toContain(receipt.id);
 });
 it('多人聚合同一案件，新增证据使旧案件版本冲突；幂等异体拒绝',async()=>{
  const owner=await account(),speaker=await account(),a=await account(),b=await account(),post=await publishedPost(owner),id=await approved(speaker,post.id,'待报告的评论'),key:string=randomUUID();
  const first=await report(a,id,key);expect(first.statusCode).toBe(201);expect((await report(a,id,key)).json().data.id).toBe(first.json().data.id);expect((await report(a,id,key,'另一份内容')).statusCode).toBe(409);expect((await report(a,id,key,'隔离举报说明',3)).statusCode).toBe(409);
  const stale=(await cases(operator)).json().data.items.find((v:{commentId:string})=>v.commentId===id);expect((await report(b,id)).statusCode).toBe(201);
  expect((await decide(operator,stale.id,stale.version,stale.commentVersion)).statusCode).toBe(409);
  const latest=(await cases(operator)).json().data.items.find((v:{id:string})=>v.id===stale.id);expect(latest.count).toBe(2);expect(latest.version).toBeGreaterThan(stale.version);expect(JSON.stringify(latest)).not.toContain(a.id);expect(JSON.stringify(latest)).not.toContain(b.id);
 });
 it('处置原子隐藏目标评论，不隐藏帖子及其余评论，成功回执在隐藏后可重放',async()=>{
  const owner=await account(),speaker=await account(),actor=await account(),post=await publishedPost(owner),id=await approved(speaker,post.id,'需要隐藏的评论'),other=await approved(owner,post.id,'保持公开的评论'),key:string=randomUUID();
  const first=await report(actor,id,key);expect(first.statusCode).toBe(201);const item=(await cases(operator)).json().data.items.find((v:{commentId:string})=>v.commentId===id);
  const moderator=await reviewer('BOARD_MODERATOR');expect((await cases(moderator)).statusCode).toBe(403);expect((await decide(moderator,item.id,item.version,item.commentVersion)).statusCode).toBe(403);
  expect((await decide(operator,item.id,item.version,item.commentVersion)).statusCode).toBe(200);expect((await app.inject({method:'GET',url:'/api/v1/posts/'+post.id})).statusCode).toBe(200);
  const list=await read(post.id);expect(list.body).not.toContain('需要隐藏的评论');expect(list.body).toContain('保持公开的评论');expect(list.body).toContain(other);
  expect((await receipts(actor)).body).toContain('ACTIONED');expect((await report(actor,id,key)).json().data.id).toBe(first.json().data.id);expect((await report(await account(),id)).statusCode).toBe(404);
 });
 it('待审、停用、隐藏帖子目标不接受新举报，拉黑双方无法核对目标；已有回执仍可重放',async()=>{
  const owner=await account(),speaker=await account(),actor=await account(),post=await publishedPost(owner),pending=await submitted(speaker,post.id,'待审评论');expect((await target(actor,pending)).statusCode).toBe(404);expect((await report(actor,pending)).statusCode).toBe(404);
  const id=await approved(speaker,post.id,'拉黑目标'),key:string=randomUUID(),first=await report(actor,id,key);expect(first.statusCode).toBe(201);
  expect((await app.inject({method:'PUT',url:'/api/v1/me/blocks/'+actor.id,headers:headers(speaker),payload:{}})).statusCode).toBe(200);expect((await target(actor,id)).statusCode).toBe(404);expect((await report(actor,id,key)).json().data.id).toBe(first.json().data.id);
  await db.query("UPDATE users SET status='DELETION_PENDING' WHERE id=$1",[speaker.id]);expect((await report(await account(),id)).statusCode).toBe(404);
  expect((await backend.inject({method:'POST',url:`/api/admin/v1/post-reviews/${post.caseId}/hide`,headers:adminHeaders(operator),payload:{expectedVersion:2,reason:'隔离隐藏'}})).statusCode).toBe(200);expect((await target(await account(),id)).statusCode).toBe(404);expect((await report(actor,id,key)).json().data.id).toBe(first.json().data.id);
 });
 it('评论版本改变后旧处理冲突，撤回终态不被恢复',async()=>{
  const owner=await account(),speaker=await account(),actor=await account(),post=await publishedPost(owner),id=await approved(speaker,post.id,'将被撤回的评论'),item=await reportedCase(actor,id);
  expect((await withdraw(speaker,id,2)).statusCode).toBe(200);expect((await decide(operator,item.id,item.version,item.commentVersion)).statusCode).toBe(409);
  const latest=(await cases(operator)).json().data.items.find((v:{id:string})=>v.id===item.id);expect((await decide(operator,latest.id,latest.version,latest.commentVersion)).statusCode).toBe(200);
  expect((await db.query('SELECT status FROM comments WHERE id=$1',[id])).rows[0]).toMatchObject({status:'WITHDRAWN'});
 });
 it('审计失败时评论隐藏、案件事件和回执全部回滚',async()=>{
  const owner=await account(),speaker=await account(),actor=await account(),post=await publishedPost(owner),id=await approved(speaker,post.id,'回滚后仍公开的评论'),item=await reportedCase(actor,id);
  const previous=await db.query('SELECT count(*)::int AS count FROM comment_report_events WHERE case_id=$1',[item.id]);
  await db.query("CREATE FUNCTION test_comment_report_audit_failure() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.action='COMMENT_REPORT_UPDATED' THEN RAISE EXCEPTION 'TEST_FAILURE'; END IF; RETURN NEW; END; $$",[]);await db.query('CREATE TRIGGER test_comment_report_audit_failure BEFORE INSERT ON admin_audit_events FOR EACH ROW EXECUTE FUNCTION test_comment_report_audit_failure()',[]);
  try{expect((await decide(operator,item.id,item.version,item.commentVersion)).statusCode).toBe(500);}finally{await db.query('DROP TRIGGER test_comment_report_audit_failure ON admin_audit_events',[]);await db.query('DROP FUNCTION test_comment_report_audit_failure()',[]);}
  expect((await read(post.id)).body).toContain('回滚后仍公开的评论');expect((await receipts(actor)).body).toContain('SUBMITTED');expect((await db.query('SELECT count(*)::int AS count FROM comment_report_events WHERE case_id=$1',[item.id])).rows).toEqual(previous.rows);
 });
 it('评论举报和帖子举报共用每小时预算，成功重试不消耗预算',async()=>{
  const owner=await account(),speaker=await account(),actor=await account(),post=await publishedPost(owner);let id='',key='';
  for(let i=0;i<10;i++){id=await approved(speaker,post.id,'共享预算评论 '+i);key=randomUUID();expect((await report(actor,id,key)).statusCode).toBe(201);}
  expect((await report(actor,id,key)).statusCode).toBe(201);
  const r=await app.inject({method:'POST',url:'/api/v1/reports',headers:headers(actor),payload:{postId:post.id,reason:'SPAM',details:'共享预算',evidence:''}});expect(r.statusCode).toBe(429);
 },60000);
 it('本人回执20条分页，签名游标不能跨账号使用或篡改',async()=>{
  const owner=await account(),reporter=await account(),outsider=await account(),speakers=[await account(),await account(),await account()],post=await publishedPost(owner);
  for(let i=0;i<21;i++){
   const id=await approved(speakers[i%3],post.id,'分页评论 '+i);expect((await report(reporter,id)).statusCode).toBe(201);
   // Isolated fixture: model two elapsed hours without touching a real DB or sleeping.
   if(i===9||i===19){await db.query('ALTER TABLE comment_reports DISABLE TRIGGER comment_report_input_immutable',[]);try{await db.query("UPDATE comment_reports SET created_at=clock_timestamp()-interval '2 hours' WHERE reporter_id=$1",[reporter.id]);}finally{await db.query('ALTER TABLE comment_reports ENABLE TRIGGER comment_report_input_immutable',[]);}}
  }
  const first=await receipts(reporter);expect(first.statusCode).toBe(200);const page=first.json().data;expect(page.items).toHaveLength(20);expect(page.nextCursor).toBeTruthy();
  const q='?cursor='+encodeURIComponent(page.nextCursor);expect((await receipts(reporter,q)).json().data.items).toHaveLength(1);expect((await receipts(outsider,q)).statusCode).toBe(400);
  expect((await receipts(reporter,'?cursor='+encodeURIComponent(page.nextCursor.slice(0,-1)+'x'))).statusCode).toBe(400);
 },60000);
 it('两个后台同时处理同一案件，只有一个决定及审计提交',async()=>{
  const owner=await account(),speaker=await account(),actor=await account(),post=await publishedPost(owner),id=await approved(speaker,post.id,'并发处理评论'),item=await reportedCase(actor,id);
  const responses=await Promise.all([decide(operator,item.id,item.version,item.commentVersion),decide(operator,item.id,item.version,item.commentVersion)]);expect(responses.map(r=>r.statusCode).sort()).toEqual([200,409]);
  expect((await db.query('SELECT id FROM comment_report_events WHERE case_id=$1',[item.id])).rows).toHaveLength(1);expect((await db.query("SELECT id FROM comment_review_events WHERE comment_id=$1 AND action='hide'",[id])).rows).toHaveLength(1);
 });
});

