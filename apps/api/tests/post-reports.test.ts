import {afterAll,beforeAll,describe,expect,it} from 'vitest';
import {randomBytes,randomUUID} from 'node:crypto';
import {createStoredSession,recordRoleGrant,recordRoleRevocation} from '@lumi/database';
import {createAuthDatabase} from '../src/identity/auth-database.js';
import {createCredentialIssuer} from '../src/identity/credentials.js';
import {EmailAuthService} from '../src/identity/email-auth.js';
import {PublicQuestionService} from '../src/questions/public-question.service.js';
import {PostReportService} from '../src/reports/post-report.service.js';
import {AdminReportService} from '../src/admin/admin-report.service.js';
import {BlockService} from '../src/relationships/block.service.js';
import {QuestionService} from '../src/questions/question.service.js';
import {QuestionMediaService} from '../src/media/question-media.service.js';
import {AdminAuthService,provisionAdmin} from '../src/admin/admin-service.js';
import {AdminPostReviewService} from '../src/admin/admin-post-review.js';
import {AdminModule} from '../src/admin/admin-module.js';
import {AppModule} from '../src/app.module.js';
import {createApiApplication} from '../src/application.js';
import type {AuthDatabase,AuthSettings} from '../src/identity/auth-types.js';
import type {AdminSettings} from '../src/admin/admin-config.js';

const settings:AuthSettings={channel:'smtp',namespace:'local',environment:'test',secureCookie:false,origins:['http://127.0.0.1:5173'],policy:{userAgreementVersion:'v1',privacyPolicyVersion:'v1',userAgreementUrl:'/terms',privacyPolicyUrl:'/privacy'},encryptionKey:randomBytes(32),lookupKey:randomBytes(32),credentialKey:randomBytes(32),otpKey:randomBytes(32),sourceKey:randomBytes(32),csrfKey:randomBytes(32)};
const adminSettings:AdminSettings={enabled:true,origin:'http://127.0.0.1:5174',namespace:'local',secureCookie:false,sessionKey:randomBytes(32),signingKey:randomBytes(32)};
const password='IsolatedReview#2026pass',issuer=createCredentialIssuer({namespace:'local',activeKeyId:'v1',keys:[{id:'v1',secret:settings.credentialKey}]});
let db:AuthDatabase,auth:EmailAuthService,admin:AdminAuthService,app:Awaited<ReturnType<typeof createApiApplication>>,backend:Awaited<ReturnType<typeof createApiApplication>>,csrf:string,adminCsrf:string;
beforeAll(async()=>{
  db=await createAuthDatabase({driver:'pglite',environment:'test'});auth=new EmailAuthService(db,{async send(){throw Error('real mail forbidden');}},settings);
  app=await createApiApplication(AppModule.configure({channel:'smtp',environment:'test'},auth,undefined,new BlockService(db,auth,settings.sourceKey,settings.namespace),new QuestionService(db,auth,settings.sourceKey,settings.namespace),new QuestionMediaService(db,auth),new PublicQuestionService(db,settings.sourceKey,settings.namespace),new PostReportService(db,auth,settings.sourceKey,settings.namespace)));
  csrf=(await app.inject({method:'GET',url:'/api/v1/auth/config'})).json().data.csrfToken;
  admin=new AdminAuthService(db,adminSettings);backend=await createApiApplication(AdminModule.configure(admin,undefined,new AdminPostReviewService(db,admin),new AdminReportService(db,admin,settings.sourceKey,settings.namespace)),undefined,'api/admin/v1');
  adminCsrf=(await backend.inject({method:'GET',url:'/api/admin/v1/auth/config'})).json().data.csrfToken;
},30000);
afterAll(async()=>{await backend?.close();await app?.close();});
async function account(){const id=randomUUID();await db.query('INSERT INTO users(id) VALUES($1)',[id]);await db.query('INSERT INTO profiles(user_id,nickname) VALUES($1,$2)',[id,'测试玩家']);const credential=issuer.issue('WEB_SESSION');await createStoredSession(db,{userId:id,deviceId:randomUUID(),refreshHash:credential.storageHash(),lifetimeSeconds:3600});return {id,cookie:'lumi_session='+credential.reveal()};}
type Actor=Awaited<ReturnType<typeof account>>;
let serial=0;
async function reviewer(role:'OPERATOR'|'SUPER_ADMIN'|'DATA_EDITOR'|'BOARD_MODERATOR'='OPERATOR'){
  const user=await account(),login='post-review-'+(++serial),board=role==='BOARD_MODERATOR'?randomUUID():null;
  if(board)await db.query('INSERT INTO boards(id,slug,name) VALUES($1,$2,$3)',[board,'board-'+board.slice(0,8),'测试板块']);
  await recordRoleGrant(db,{userId:user.id,grantedById:user.id,roleCode:role,scope:board?'BOARD':'GLOBAL',boardId:board,grantReason:'测试授权'});
  const provisioned=await provisionAdmin(db,{userId:user.id,loginName:login,password,reason:'测试后台身份'});
  const res=await backend.inject({method:'POST',url:'/api/admin/v1/auth/login',headers:{origin:adminSettings.origin,'x-csrf-token':adminCsrf,cookie:'lumi_admin_csrf='+adminCsrf},payload:{loginName:login,password}});expect(res.statusCode).toBe(200);
  const cookies=res.headers['set-cookie'],values=Array.isArray(cookies)?cookies:[String(cookies)];
  return {id:provisioned.id,user:user.id,login,cookie:values.find(value=>value.startsWith('lumi_admin_session='))!.split(';')[0]};
}
type Reviewer=Awaited<ReturnType<typeof reviewer>>;
const communityHeaders=(user:Actor)=>({origin:settings.origins[0],'x-csrf-token':csrf,cookie:user.cookie+'; lumi_csrf='+csrf,'idempotency-key':randomUUID(),'x-expected-account':user.id});
const adminHeaders=(who:Reviewer,expected=who.login)=>({origin:adminSettings.origin,'x-csrf-token':adminCsrf,cookie:who.cookie+'; lumi_admin_csrf='+adminCsrf,'x-expected-admin':expected});
const decide=(who:Reviewer,id:string,action:string,version=1,reason='测试审核理由',expected=who.login)=>backend.inject({method:'POST',url:`/api/admin/v1/post-reviews/${id}/${action}`,headers:adminHeaders(who,expected),payload:{expectedVersion:version,reason}});
async function post(user:Actor,mediaId?:string){const response=await app.inject({method:'POST',url:'/api/v1/questions',headers:communityHeaders(user),payload:{title:'隔离审核测试问题',body:'这是待审提问正文，足以验证完整状态。',version:'测试版本',...(mediaId?{mediaId}:{})}});expect(response.statusCode).toBe(201);const id=response.json().data.id as string;const row=await db.query('SELECT id FROM post_review_cases WHERE post_id=$1',[id]);return {postId:id,caseId:(row.rows[0] as {id:string}).id};}

const submit=(user:Actor,postId:string,key=randomUUID(),details='举报测试说明')=>app.inject({method:'POST',url:'/api/v1/reports',headers:{...communityHeaders(user),'idempotency-key':key},payload:{postId,reason:'SPAM',details}});
const myReports=(user:Actor)=>app.inject({method:'GET',url:'/api/v1/me/reports',headers:{cookie:user.cookie,'x-expected-account':user.id}});
const reports=(who:Reviewer)=>backend.inject({method:'GET',url:'/api/admin/v1/reports',headers:{cookie:who.cookie,'x-expected-admin':who.login}});
const reportDecision=(who:Reviewer,id:string,version:number,status='ACTIONED',result='已处理')=>backend.inject({method:'POST',url:'/api/admin/v1/reports/'+id+'/decide',headers:adminHeaders(who),payload:{expectedVersion:version,status,result}});
async function published(owner:Actor,operator:Reviewer){const q=await post(owner);expect((await decide(operator,q.caseId,'approve')).statusCode).toBe(200);return q;}

describe('举报回执、管理处置与拉黑',()=>{
  it('举报使用本人身份、幂等键与来源保护，多名用户聚合但隐去举报人身份',async()=>{
    const owner=await account(),a=await account(),b=await account(),operator=await reviewer(),q=await published(owner,operator),key=randomUUID();
    const first=await submit(a,q.postId,key),repeat=await submit(a,q.postId,key);expect(first.statusCode).toBe(201);expect(repeat.json().data.id).toBe(first.json().data.id);
    expect((await submit(a,q.postId,key,'不同内容')).statusCode).toBe(409);
    const second=await submit(b,q.postId);expect(second.statusCode).toBe(201);expect(second.json().data.id).not.toBe(first.json().data.id);
    const mine=await myReports(a);expect(mine.statusCode).toBe(200);expect(mine.body).toContain(first.json().data.id);expect(mine.body).not.toContain(second.json().data.id);
    const queue=await reports(operator);expect(queue.statusCode).toBe(200);const item=queue.json().data.items.find((x:{postId:string})=>x.postId===q.postId);expect(item.count).toBe(2);expect(queue.body).not.toContain(a.id);expect(queue.body).not.toContain(b.id);
    const evil=await app.inject({method:'POST',url:'/api/v1/reports',headers:{...communityHeaders(a),origin:'https://evil.invalid'},payload:{postId:q.postId,reason:'SPAM'}});expect(evil.statusCode).toBe(403);
    const switched=await app.inject({method:'POST',url:'/api/v1/reports',headers:{...communityHeaders(a),cookie:b.cookie+'; lumi_csrf='+csrf},payload:{postId:q.postId,reason:'SPAM'}});expect(switched.statusCode).toBe(412);
  },30000);
  it('处置隐藏与回执原子提交，旧版本和无权限均拒绝',async()=>{
    const owner=await account(),a=await account(),operator=await reviewer(),editor=await reviewer('DATA_EDITOR'),q=await published(owner,operator);expect((await submit(a,q.postId)).statusCode).toBe(201);
    const queue=await reports(operator);const item=queue.json().data.items.find((x:{postId:string})=>x.postId===q.postId);
    expect((await reports(editor)).statusCode).toBe(403);expect((await reportDecision(editor,item.id,item.version)).statusCode).toBe(403);
    expect((await reportDecision(operator,item.id,item.version)).statusCode).toBe(200);
    expect((await app.inject({method:'GET',url:'/api/v1/posts/'+q.postId})).statusCode).toBe(404);
    expect((await myReports(a)).body).toContain('ACTIONED');expect((await reportDecision(operator,item.id,item.version)).statusCode).toBe(409);
    expect((await db.query("SELECT id FROM admin_audit_events WHERE action='REPORT_CASE_UPDATED' AND admin_id=$1",[operator.id])).rows.length).toBeGreaterThan(0);
  },30000);
  it('审计失败使举报决定和隐藏一并回滚',async()=>{
    const owner=await account(),a=await account(),operator=await reviewer(),q=await published(owner,operator);await submit(a,q.postId);
    const item=(await reports(operator)).json().data.items.find((x:{postId:string})=>x.postId===q.postId);
    await db.query("CREATE FUNCTION test_report_audit_fail() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.action='REPORT_CASE_UPDATED' THEN RAISE EXCEPTION 'TEST_FAILURE'; END IF; RETURN NEW; END; $$",[]);await db.query('CREATE TRIGGER test_report_audit_fail BEFORE INSERT ON admin_audit_events FOR EACH ROW EXECUTE FUNCTION test_report_audit_fail()',[]);
    try{expect((await reportDecision(operator,item.id,item.version)).statusCode).toBe(500);}finally{await db.query('DROP TRIGGER test_report_audit_fail ON admin_audit_events',[]);await db.query('DROP FUNCTION test_report_audit_fail()',[]);}
    expect((await app.inject({method:'GET',url:'/api/v1/posts/'+q.postId})).statusCode).toBe(200);expect((await reports(operator)).json().data.items.find((x:{id:string})=>x.id===item.id).version).toBe(item.version);
  },30000);
  it('帖子作者拉黑从服务端派生、可重复且与本人名单联动',async()=>{
    const owner=await account(),a=await account(),operator=await reviewer(),q=await published(owner,operator);
    const block=(actor:Actor)=>app.inject({method:'POST',url:'/api/v1/posts/'+q.postId+'/block-author',headers:communityHeaders(actor),payload:{}});
    expect((await block(owner)).statusCode).toBe(400);expect((await block(a)).statusCode).toBe(201);expect((await block(a)).statusCode).toBe(201);
    const list=await app.inject({method:'GET',url:'/api/v1/me/blocks',headers:{cookie:a.cookie}});expect(list.statusCode).toBe(200);expect(list.body).toContain(owner.id);
    expect((await decide(operator,q.caseId,'hide',2)).statusCode).toBe(200);expect((await block(a)).statusCode).toBe(404);
  },30000);
  it('后台角色撤销后旧会话不能读取或处理举报',async()=>{
    const owner=await account(),a=await account(),operator=await reviewer(),q=await published(owner,operator);await submit(a,q.postId);
    const item=(await reports(operator)).json().data.items.find((x:{postId:string})=>x.postId===q.postId);
    const grant=(await db.query('SELECT id,revision FROM user_roles WHERE user_id=$1 AND revoked_at IS NULL',[operator.user])).rows[0] as {id:string;revision:number};
    await recordRoleRevocation(db,{id:grant.id,expectedRevision:grant.revision,revokedById:operator.user,revokeReason:'撤销测试'});
    expect([401,403]).toContain((await reports(operator)).statusCode);expect([401,403]).toContain((await reportDecision(operator,item.id,item.version)).statusCode);
    expect((await app.inject({method:'GET',url:'/api/v1/posts/'+q.postId})).statusCode).toBe(200);
  },30000);

  it('新举报加入后旧页面版本过期，不能对未查看的新证据作决定',async()=>{
    const owner=await account(),a=await account(),b=await account(),operator=await reviewer(),q=await published(owner,operator);
    expect((await submit(a,q.postId)).statusCode).toBe(201);const stale=(await reports(operator)).json().data.items.find((x:{postId:string})=>x.postId===q.postId);
    expect((await submit(b,q.postId)).statusCode).toBe(201);expect((await reportDecision(operator,stale.id,stale.version)).statusCode).toBe(409);
    const latest=(await reports(operator)).json().data.items.find((x:{id:string})=>x.id===stale.id);expect(latest.count).toBe(2);expect(latest.version).toBeGreaterThan(stale.version);
    expect((await reportDecision(operator,latest.id,latest.version)).statusCode).toBe(200);
  },30000);

  it('待审或隐藏对象不接受新举报，已创建的回执仍可幂等重放',async()=>{
    const owner=await account(),a=await account(),b=await account(),operator=await reviewer(),q=await post(owner),key=randomUUID();
    expect((await submit(a,q.postId,key)).statusCode).toBe(404);expect((await decide(operator,q.caseId,'approve')).statusCode).toBe(200);
    const receipt=(await submit(a,q.postId,key)).json().data;expect(receipt.id).toBeTruthy();
    expect((await decide(operator,q.caseId,'hide',2)).statusCode).toBe(200);expect((await submit(b,q.postId)).statusCode).toBe(404);
    const replay=await submit(a,q.postId,key);expect(replay.statusCode).toBe(201);expect(replay.json().data.id).toBe(receipt.id);
  },30000);

});
