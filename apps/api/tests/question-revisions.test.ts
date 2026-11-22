import {afterAll,beforeAll,describe,expect,it} from 'vitest';
import {randomBytes,randomUUID} from 'node:crypto';
import sharp from 'sharp';
import {createStoredSession,recordRoleGrant} from '@lumi/database';
import {createAuthDatabase} from '../src/identity/auth-database.js';
import {createCredentialIssuer} from '../src/identity/credentials.js';
import {EmailAuthService} from '../src/identity/email-auth.js';
import {PublicQuestionService} from '../src/questions/public-question.service.js';
import {PostReportService} from '../src/reports/post-report.service.js';
import {QuestionService} from '../src/questions/question.service.js';
import {QuestionMediaService} from '../src/media/question-media.service.js';
import {AdminAuthService,provisionAdmin} from '../src/admin/admin-service.js';
import {AdminReportService} from '../src/admin/admin-report.service.js';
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
  app=await createApiApplication(AppModule.configure({channel:'smtp',environment:'test'},auth,undefined,undefined,new QuestionService(db,auth,settings.sourceKey,settings.namespace),new QuestionMediaService(db,auth),new PublicQuestionService(db,settings.sourceKey,settings.namespace),new PostReportService(db,auth,settings.sourceKey,settings.namespace)));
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
async function photo(user:Actor){
  const bytes=await sharp({create:{width:10,height:10,channels:3,background:'#dbc1ec'}}).png().toBuffer();
  const grant=await app.inject({method:'POST',url:'/api/v1/question-images',headers:communityHeaders(user),payload:{purpose:'POST_IMAGE',contentType:'image/png',sizeBytes:bytes.length}});expect(grant.statusCode).toBe(201);const data=grant.json().data;
  expect((await app.inject({method:'PUT',url:`/api/v1/question-images/${data.mediaId}/bytes`,headers:{...communityHeaders(user),'content-type':'application/octet-stream','x-upload-token':data.uploadToken},payload:bytes})).statusCode).toBe(200);
  expect((await app.inject({method:'POST',url:`/api/v1/question-images/${data.mediaId}/complete`,headers:communityHeaders(user),payload:{}})).json().data.technicalChecked).toBe(true);return data.mediaId as string;
}



const replacement={title:'第二版私密标题',body:'第二版正文是尚未审核的私密内容。',version:'第二版'};
const edit=(actor:Actor,id:string,revision:number,key=randomUUID(),payload:unknown=replacement)=>app.inject({method:'POST',url:'/api/v1/me/questions/'+id+'/revisions',headers:{...communityHeaders(actor),'if-match':'"'+revision+'"','idempotency-key':key},payload:payload as Record<string,unknown>});
const publicRead=(id:string)=>app.inject({method:'GET',url:'/api/v1/posts/'+id});
async function newCase(id:string,revision:number){const rows=await db.query('SELECT id FROM post_review_cases WHERE post_id=$1 AND revision_no=$2',[id,revision]);return (rows.rows[0] as {id:string}).id;}
describe('提问修订与公开版本',()=>{
 it('待审、驳回时旧公开版本持续可读，批准后原子切换并复用配图',async()=>{
   const owner=await account(),image=await photo(owner),q=await post(owner,image),operator=await reviewer();expect((await decide(operator,q.caseId,'approve')).statusCode).toBe(200);
   const key=randomUUID(),created=await edit(owner,q.postId,1,key);expect(created.statusCode).toBe(201);expect(created.json().data).toMatchObject({revision:2,publishedRevision:1,title:replacement.title});
   const replay=await edit(owner,q.postId,1,key);expect(replay.statusCode).toBe(201);expect(replay.json().data.revision).toBe(2);
   expect((await edit(owner,q.postId,1,key,{...replacement,title:'不同内容'})).statusCode).toBe(409);
   const current=await publicRead(q.postId);expect(current.statusCode).toBe(200);expect(current.json().data).toMatchObject({revision:1,title:'隔离审核测试问题',hasImage:true});expect(current.body).not.toContain(replacement.title);
   const imageRead=()=>app.inject({method:'GET',url:'/api/v1/posts/'+q.postId+'/image'});expect((await imageRead()).statusCode).toBe(200);
   const case2=await newCase(q.postId,2);expect((await decide(operator,case2,'reject')).statusCode).toBe(200);expect((await publicRead(q.postId)).json().data.revision).toBe(1);
   expect((await edit(owner,q.postId,2)).statusCode).toBe(422);expect((await edit(owner,q.postId,2,randomUUID(),{...replacement,title:'第三版标题'})).statusCode).toBe(201);const case3=await newCase(q.postId,3);expect((await decide(operator,case3,'approve')).statusCode).toBe(200);
   expect((await publicRead(q.postId)).json().data).toMatchObject({revision:3,title:'第三版标题',hasImage:true});expect((await imageRead()).statusCode).toBe(200);
   const events=await db.query('SELECT revision_no FROM outbox_events WHERE post_id=$1 ORDER BY revision_no',[q.postId]);expect(events.rows).toEqual([{revision_no:1},{revision_no:3}]);
 },30000);
 it('修订依赖本人、CSRF、预期账号、并发版本与当前审核状态',async()=>{
   const owner=await account(),other=await account(),q=await post(owner),operator=await reviewer();
   expect((await edit(owner,q.postId,1)).statusCode).toBe(409);expect((await decide(operator,q.caseId,'approve')).statusCode).toBe(200);
   expect([403,404]).toContain((await edit(other,q.postId,1)).statusCode);
   const swapped=await app.inject({method:'POST',url:'/api/v1/me/questions/'+q.postId+'/revisions',headers:{...communityHeaders(owner),cookie:other.cookie+'; lumi_csrf='+csrf,'if-match':'"1"'},payload:replacement});expect(swapped.statusCode).toBe(412);
   const evil=await app.inject({method:'POST',url:'/api/v1/me/questions/'+q.postId+'/revisions',headers:{...communityHeaders(owner),origin:'https://evil.invalid','if-match':'"1"'},payload:replacement});expect(evil.statusCode).toBe(403);
   const responses=await Promise.all([edit(owner,q.postId,1),edit(owner,q.postId,1)]);expect(responses.map(x=>x.statusCode).sort()).toEqual([201,409]);
   expect((await db.query('SELECT revision_no FROM post_revisions WHERE post_id=$1 ORDER BY revision_no',[q.postId])).rows).toHaveLength(2);
 },30000);
 it('隐藏立即撤销公开版本，恢复只进入待审，旧公开内容不复活',async()=>{
   const owner=await account(),q=await post(owner),operator=await reviewer();expect((await decide(operator,q.caseId,'approve')).statusCode).toBe(200);
   expect((await edit(owner,q.postId,1)).statusCode).toBe(201);const newer=await newCase(q.postId,2);expect((await decide(operator,newer,'hide')).statusCode).toBe(200);
   expect((await publicRead(q.postId)).statusCode).toBe(404);expect((await edit(owner,q.postId,2)).statusCode).toBe(404);
   expect((await decide(operator,newer,'restore',2)).statusCode).toBe(200);expect((await publicRead(q.postId)).statusCode).toBe(404);
 },30000);
 it('修订写入故障事务回滚，不增加修订、案件或幂等记录',async()=>{
   const owner=await account(),q=await post(owner),operator=await reviewer();expect((await decide(operator,q.caseId,'approve')).statusCode).toBe(200);
   await db.query("CREATE FUNCTION test_reject_revision() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.revision_no>1 THEN RAISE EXCEPTION 'TEST_REVISION_FAILURE'; END IF; RETURN NEW; END; $$",[]);
   await db.query('CREATE TRIGGER test_reject_revision BEFORE INSERT ON post_revisions FOR EACH ROW EXECUTE FUNCTION test_reject_revision()',[]);
   try{expect((await edit(owner,q.postId,1)).statusCode).toBe(500);}finally{await db.query('DROP TRIGGER test_reject_revision ON post_revisions',[]);await db.query('DROP FUNCTION test_reject_revision()',[]);}
   expect((await db.query('SELECT revision,published_revision FROM posts WHERE id=$1',[q.postId])).rows).toEqual([{revision:1,published_revision:1}]);
   expect((await db.query('SELECT id FROM post_review_cases WHERE post_id=$1',[q.postId])).rows).toHaveLength(1);expect((await publicRead(q.postId)).json().data.revision).toBe(1);
 },30000);

 it('举报在新修订待审期间归属已公开版本，公开切换后旧版本条件拒绝',async()=>{
   const owner=await account(),reporter=await account(),other=await account(),q=await post(owner),operator=await reviewer();expect((await decide(operator,q.caseId,'approve')).statusCode).toBe(200);
   expect((await edit(owner,q.postId,1)).statusCode).toBe(201);
   const report=(revision:number,actor=reporter)=>app.inject({method:'POST',url:'/api/v1/reports',headers:communityHeaders(actor),payload:{postId:q.postId,revision,reason:'SPAM'}});
   const first=await report(1);expect(first.statusCode).toBe(201);expect(first.json().data.revision).toBe(1);
   expect((await decide(operator,await newCase(q.postId,2),'approve')).statusCode).toBe(200);
   expect((await report(1,other)).statusCode).toBe(409);const second=await report(2);expect(second.statusCode).toBe(201);expect(second.json().data.revision).toBe(2);
 },30000);

 it('历史修订已隐藏后，整帖恢复新修订也不能通过旧幂等键重放正文',async()=>{
  const owner=await account(),q=await post(owner),operator=await reviewer(),key=randomUUID();
  expect((await decide(operator,q.caseId,'approve')).statusCode).toBe(200);expect((await edit(owner,q.postId,1,key)).statusCode).toBe(201);
  const case2=await newCase(q.postId,2);expect((await decide(operator,case2,'approve')).statusCode).toBe(200);
  expect((await edit(owner,q.postId,2)).statusCode).toBe(422);expect((await edit(owner,q.postId,2,randomUUID(),{...replacement,title:'第三版标题'})).statusCode).toBe(201);const case3=await newCase(q.postId,3);
  expect((await decide(operator,case3,'hide')).statusCode).toBe(200);expect((await decide(operator,case3,'restore',2)).statusCode).toBe(200);
  expect((await edit(owner,q.postId,1,key)).statusCode).toBe(404);
 },30000);

 it('旧公开修订的举报处置隐藏整帖及当前公开新修订',async()=>{
  const owner=await account(),reporter=await account(),q=await post(owner),operator=await reviewer();expect((await decide(operator,q.caseId,'approve')).statusCode).toBe(200);
  expect((await app.inject({method:'POST',url:'/api/v1/reports',headers:communityHeaders(reporter),payload:{postId:q.postId,revision:1,reason:'SPAM'}})).statusCode).toBe(201);
  expect((await edit(owner,q.postId,1)).statusCode).toBe(201);expect((await decide(operator,await newCase(q.postId,2),'approve')).statusCode).toBe(200);
  const queue=await backend.inject({method:'GET',url:'/api/admin/v1/reports',headers:{cookie:operator.cookie,'x-expected-admin':operator.login}});const item=queue.json().data.items.find((x:{postId:string})=>x.postId===q.postId);
  expect(item).toMatchObject({revision:1,publishedRevision:2,latestRevision:2});
  const result=await backend.inject({method:'POST',url:'/api/admin/v1/reports/'+item.id+'/decide',headers:adminHeaders(operator),payload:{expectedVersion:item.version,status:'ACTIONED',result:'隐藏整帖'}});expect(result.statusCode).toBe(200);
  expect((await publicRead(q.postId)).statusCode).toBe(404);expect((await db.query('SELECT published_revision FROM posts WHERE id=$1',[q.postId])).rows[0]).toMatchObject({published_revision:null});
 },30000);

});
