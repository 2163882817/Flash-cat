import {afterAll,beforeAll,describe,expect,it} from 'vitest';
import {publishQuestion,publishApproved} from '../../worker/src/publication.mjs';
import {consumeOne} from '../../worker/src/outbox.mjs';
import {randomBytes,randomUUID} from 'node:crypto';
import sharp from 'sharp';
import {createStoredSession,recordRoleGrant,recordRoleRevocation} from '@lumi/database';
import {createAuthDatabase} from '../src/identity/auth-database.js';
import {createCredentialIssuer} from '../src/identity/credentials.js';
import {EmailAuthService} from '../src/identity/email-auth.js';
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
  app=await createApiApplication(AppModule.configure({channel:'smtp',environment:'test'},auth,undefined,undefined,new QuestionService(db,auth,settings.sourceKey,settings.namespace),new QuestionMediaService(db,auth)));
  csrf=(await app.inject({method:'GET',url:'/api/v1/auth/config'})).json().data.csrfToken;
  admin=new AdminAuthService(db,adminSettings);backend=await createApiApplication(AdminModule.configure(admin,undefined,new AdminPostReviewService(db,admin)),undefined,'api/admin/v1');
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
const list=(who:Reviewer,suffix='',expected=who.login)=>backend.inject({method:'GET',url:'/api/admin/v1/post-reviews'+suffix,headers:{cookie:who.cookie,'x-expected-admin':expected}});
const decide=(who:Reviewer,id:string,action:string,version=1,reason='测试审核理由',expected=who.login)=>backend.inject({method:'POST',url:`/api/admin/v1/post-reviews/${id}/${action}`,headers:adminHeaders(who,expected),payload:{expectedVersion:version,reason}});
const own=(user:Actor,id:string)=>app.inject({method:'GET',url:'/api/v1/me/questions/'+id,headers:{cookie:user.cookie,'x-expected-account':user.id}});
async function post(user:Actor,mediaId?:string){const response=await app.inject({method:'POST',url:'/api/v1/questions',headers:communityHeaders(user),payload:{title:'隔离审核测试问题',body:'这是待审提问正文，足以验证完整状态。',version:'测试版本',...(mediaId?{mediaId}:{})}});expect(response.statusCode).toBe(201);const id=response.json().data.id as string;const row=await db.query('SELECT id FROM post_review_cases WHERE post_id=$1',[id]);return {postId:id,caseId:(row.rows[0] as {id:string}).id};}
async function photo(user:Actor){
  const bytes=await sharp({create:{width:10,height:10,channels:3,background:'#dbc1ec'}}).png().toBuffer();
  const grant=await app.inject({method:'POST',url:'/api/v1/question-images',headers:communityHeaders(user),payload:{purpose:'POST_IMAGE',contentType:'image/png',sizeBytes:bytes.length}});expect(grant.statusCode).toBe(201);const data=grant.json().data;
  expect((await app.inject({method:'PUT',url:`/api/v1/question-images/${data.mediaId}/bytes`,headers:{...communityHeaders(user),'content-type':'application/octet-stream','x-upload-token':data.uploadToken},payload:bytes})).statusCode).toBe(200);
  expect((await app.inject({method:'POST',url:`/api/v1/question-images/${data.mediaId}/complete`,headers:communityHeaders(user),payload:{}})).json().data.technicalChecked).toBe(true);return data.mediaId as string;
}

describe('帖子审核队列',()=>{
  it('真实提交自动创建案件，授权按全局角色、会话和预期身份隔离',async()=>{
    const user=await account(),q=await post(user),operator=await reviewer(),superAdmin=await reviewer('SUPER_ADMIN'),editor=await reviewer('DATA_EDITOR'),moderator=await reviewer('BOARD_MODERATOR');
    const result=await list(operator);expect(result.statusCode).toBe(200);expect(result.json().data.items).toEqual(expect.arrayContaining([expect.objectContaining({id:q.caseId,postId:q.postId,state:'PENDING_REVIEW',version:1})]));
    expect((await list(superAdmin)).statusCode).toBe(200);expect((await list(editor)).statusCode).toBe(403);expect((await list(moderator)).statusCode).toBe(403);expect((await list(operator,'','another-admin')).statusCode).toBe(412);
    expect((await backend.inject({method:'GET',url:'/api/admin/v1/post-reviews',headers:{'x-expected-admin':operator.login}})).statusCode).toBe(401);
    expect((await decide(editor,q.caseId,'approve')).statusCode).toBe(403);
    expect((await decide(operator,q.caseId,'approve',1,'理由','another-admin')).statusCode).toBe(412);
    expect((await backend.inject({method:'POST',url:`/api/admin/v1/post-reviews/${q.caseId}/approve`,headers:{...adminHeaders(operator),origin:'https://evil.invalid'},payload:{expectedVersion:1,reason:'理由'}})).statusCode).toBe(403);
    expect((await db.query('SELECT version FROM post_review_cases WHERE id=$1',[q.caseId])).rows[0]).toMatchObject({version:1});
  },30000);
  it('决定必须带理由和版本；批准发布并记录不可改写事件与审计',async()=>{
    const user=await account(),q=await post(user),operator=await reviewer();
    for(const payload of [{expectedVersion:1,reason:''},{expectedVersion:1,reason:'😀'.repeat(501)},{expectedVersion:1,reason:'理由',userId:user.id},{expectedVersion:0,reason:'理由'}])expect((await backend.inject({method:'POST',url:`/api/admin/v1/post-reviews/${q.caseId}/approve`,headers:adminHeaders(operator),payload})).statusCode).toBe(400);
    const approved=await decide(operator,q.caseId,'approve',1,'内容审核通过');expect(approved.statusCode).toBe(200);expect(approved.json().data).toMatchObject({state:'APPROVED',version:2,lastReason:'内容审核通过'});
    const saved=(await db.query('SELECT status FROM posts WHERE id=$1',[q.postId])).rows[0];expect(saved).toMatchObject({status:'PUBLISHED'});
    expect((await own(user,q.postId)).json().data.review).toMatchObject({state:'APPROVED'});
    expect((await app.inject({method:'GET',url:'/api/v1/posts/'+q.postId})).statusCode).toBe(404);
    const events=await db.query('SELECT * FROM post_review_events WHERE case_id=$1',[q.caseId]);expect(events.rows).toHaveLength(1);const event=events.rows[0] as {id:string};
    await expect(db.query('UPDATE post_review_events SET reason=$2 WHERE id=$1',[event.id,'篡改'])).rejects.toThrow();await expect(db.query('DELETE FROM post_review_events WHERE id=$1',[event.id])).rejects.toThrow();
    expect((await db.query("SELECT id FROM admin_audit_events WHERE action='POST_REVIEW_APPROVED' AND admin_id=$1",[operator.id])).rows.length).toBeGreaterThan(0);
    expect((await decide(operator,q.caseId,'approve')).statusCode).toBe(409);
  },30000);
  it('驳回本人保留理由，隐藏后不可读，恢复必须重新审核',async()=>{
    const user=await account(),q=await post(user),operator=await reviewer();
    expect((await decide(operator,q.caseId,'reject',1,'请补充问题背景\r\n以及尝试过的方法')).statusCode).toBe(200);
    expect((await own(user,q.postId)).json().data).toMatchObject({status:'REJECTED',review:{state:'REJECTED',reason:'请补充问题背景\n以及尝试过的方法'}});
    expect((await decide(operator,q.caseId,'hide',2,'隐藏处理')).json().data).toMatchObject({state:'HIDDEN',version:3});
    expect((await own(user,q.postId)).statusCode).toBe(404);
    expect((await decide(operator,q.caseId,'restore',3,'恢复重审')).json().data).toMatchObject({state:'PENDING_REVIEW',version:4});
    expect((await own(user,q.postId)).json().data.review.state).toBe('PENDING_REVIEW');
    expect((await decide(operator,q.caseId,'approve',4,'再次审核通过')).json().data).toMatchObject({state:'APPROVED',version:5});
    expect((await db.query('SELECT version FROM post_review_events WHERE case_id=$1 ORDER BY version',[q.caseId])).rows).toHaveLength(4);
  },30000);
  it('图片预览走后台权限，隐藏后本人无法读取，后台仍可查看安全衍生图',async()=>{
    const user=await account(),media=await photo(user),q=await post(user,media),operator=await reviewer(),editor=await reviewer('DATA_EDITOR');
    const preview=(who:Reviewer)=>backend.inject({method:'GET',url:`/api/admin/v1/post-reviews/${q.caseId}/image`,headers:{cookie:who.cookie,'x-expected-admin':who.login}});
    const result=await preview(operator);expect(result.statusCode).toBe(200);expect(result.headers['content-type']).toContain('image/webp');expect(result.headers['cache-control']).toBe('private, no-store');
    expect((await sharp(result.rawPayload).metadata()).format).toBe('webp');expect((await preview(editor)).statusCode).toBe(403);
    expect((await decide(operator,q.caseId,'hide',1,'待核实')).statusCode).toBe(200);
    expect((await app.inject({method:'GET',url:`/api/v1/question-images/${media}/preview`,headers:{cookie:user.cookie,'x-expected-account':user.id}})).statusCode).toBe(404);
    expect((await preview(operator)).statusCode).toBe(200);
  },30000);
  it('竞争操作只提交一次，旧版本返回409',async()=>{
    const user=await account(),q=await post(user),operator=await reviewer();
    const results=await Promise.all([decide(operator,q.caseId,'approve'),decide(operator,q.caseId,'reject')]);expect(results.map(r=>r.statusCode).sort()).toEqual([200,409]);
    expect((await db.query('SELECT id FROM post_review_events WHERE case_id=$1',[q.caseId])).rows).toHaveLength(1);
  },30000);
  it('作者停用后不可查看或处置，旧会话不会恢复内容',async()=>{
    const user=await account(),q=await post(user),operator=await reviewer();await db.query("UPDATE users SET status='DELETION_PENDING' WHERE id=$1",[user.id]);
    expect((await list(operator)).json().data.items.some((item:{id:string})=>item.id===q.caseId)).toBe(false);
    expect((await decide(operator,q.caseId,'approve')).statusCode).toBe(404);expect((await own(user,q.postId)).statusCode).toBe(401);
  },30000);
  it('审核权限撤销后旧后台会话不能继续读取或处置',async()=>{
    const user=await account(),q=await post(user),operator=await reviewer();
    const grants=await db.query('SELECT id,revision FROM user_roles WHERE user_id=$1 AND revoked_at IS NULL',[operator.user]);
    const grant=grants.rows[0] as {id:string;revision:number};
    await recordRoleRevocation(db,{id:grant.id,expectedRevision:grant.revision,revokedById:operator.user,revokeReason:'测试收回审核授权'});
    expect([401,403]).toContain((await list(operator)).statusCode);expect([401,403]).toContain((await decide(operator,q.caseId,'approve')).statusCode);
    expect((await db.query('SELECT version FROM post_review_cases WHERE id=$1',[q.caseId])).rows[0]).toMatchObject({version:1});
  },30000);
  it('事务缺少事件时回滚案件、版本及帖子变化',async()=>{
    const user=await account(),q=await post(user),operator=await reviewer();
    await expect(db.transaction(async tx=>{await tx.query("UPDATE posts SET status='REJECTED' WHERE id=$1",[q.postId]);await tx.query("UPDATE post_review_cases SET version=2,state='REJECTED',last_reason='理由',last_admin_id=$2 WHERE id=$1",[q.caseId,operator.id]);})).rejects.toThrow();
    expect((await db.query('SELECT version,state FROM post_review_cases WHERE id=$1',[q.caseId])).rows[0]).toMatchObject({version:1,state:'PENDING_REVIEW'});
    expect((await db.query('SELECT status FROM posts WHERE id=$1',[q.postId])).rows[0]).toMatchObject({status:'PENDING_REVIEW'});
  },30000);
  it('审计写入故障回滚审核结果与事件',async()=>{
    const user=await account(),q=await post(user),operator=await reviewer();
    await db.query(`CREATE FUNCTION test_reject_post_review_audit() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.action='POST_REVIEW_APPROVED' THEN RAISE EXCEPTION 'TEST_AUDIT_FAILURE'; END IF; RETURN NEW; END; $$`,[]);
    await db.query('CREATE TRIGGER test_reject_post_review_audit BEFORE INSERT ON admin_audit_events FOR EACH ROW EXECUTE FUNCTION test_reject_post_review_audit()',[]);
    try{expect((await decide(operator,q.caseId,'approve')).statusCode).toBe(500);}finally{await db.query('DROP TRIGGER test_reject_post_review_audit ON admin_audit_events',[]);await db.query('DROP FUNCTION test_reject_post_review_audit()',[]);}
    expect((await db.query('SELECT version,state FROM post_review_cases WHERE id=$1',[q.caseId])).rows[0]).toMatchObject({version:1,state:'PENDING_REVIEW'});
    expect((await db.query('SELECT id FROM post_review_events WHERE case_id=$1',[q.caseId])).rows).toHaveLength(0);
    expect((await own(user,q.postId)).json().data.review.state).toBe('PENDING_REVIEW');
  },30000);
  it('分页游标绑定管理员和筛选状态，篡改后拒绝',async()=>{
    const user=await account(),operator=await reviewer(),other=await reviewer();
    await db.transaction(async tx=>{for(let i=0;i<21;i++){
      const id=randomUUID(),body='分页测试的正文内容满足最小字符数。';await tx.query('INSERT INTO posts(id,author_id) VALUES($1,$2)',[id,user.id]);
      await tx.query(`INSERT INTO post_revisions(post_id,title,plain_text,body_json,version_label) VALUES($1,$2,$3,$4,$5)`,[id,'分页问题'+i,body,JSON.stringify({type:'plain-text',text:body}),'版本未说明']);
    }});
    const page=await list(operator);expect(page.statusCode).toBe(200);const data=page.json().data;expect(data.items).toHaveLength(20);expect(data.hasMore).toBe(true);expect(typeof data.nextCursor).toBe('string');
    const cursor=encodeURIComponent(data.nextCursor),next=await list(operator,'?state=PENDING_REVIEW&cursor='+cursor);expect(next.statusCode).toBe(200);
    expect((await list(operator,'?state=APPROVED&cursor='+cursor)).statusCode).toBe(400);
    expect((await list(other,'?state=PENDING_REVIEW&cursor='+cursor)).statusCode).toBe(400);
    expect((await list(operator,'?cursor='+encodeURIComponent(data.nextCursor.slice(0,-1)+(data.nextCursor.endsWith('a')?'b':'a')))).statusCode).toBe(400);
  },60000);
  it('数据库拒绝伪造未来事件、错误理由或管理员以及非初态案件',async()=>{
    const user=await account(),q=await post(user),operator=await reviewer(),other=await reviewer();
    const insertEvent=`INSERT INTO post_review_events(case_id,version,action,from_state,to_state,reason,admin_id) VALUES($1,$2,'approve','PENDING_REVIEW','APPROVED',$3,$4)`;
    await expect(db.query(insertEvent,[q.caseId,999,'虚构未来事件',operator.id])).rejects.toThrow();
    for(const [reason,actor] of [['错误理由',operator.id],['正确理由',other.id]]){
      await expect(db.transaction(async tx=>{
        await tx.query("UPDATE post_review_cases SET version=2,state='APPROVED',last_reason='正确理由',last_admin_id=$2 WHERE id=$1",[q.caseId,operator.id]);
        await tx.query(insertEvent,[q.caseId,2,reason,actor]);
      })).rejects.toThrow();
    }
    expect((await db.query('SELECT version,state FROM post_review_cases WHERE id=$1',[q.caseId])).rows[0]).toMatchObject({version:1,state:'PENDING_REVIEW'});
    expect((await decide(operator,q.caseId,'approve',1,'首次通过')).statusCode).toBe(200);
    await expect(db.transaction(async tx=>{
      await tx.query("UPDATE post_review_cases SET version=3,state='HIDDEN',last_reason='虚构状态链',last_admin_id=$2 WHERE id=$1",[q.caseId,operator.id]);
      await tx.query("INSERT INTO post_review_events(case_id,version,action,from_state,to_state,reason,admin_id) VALUES($1,3,'hide','REJECTED','HIDDEN','虚构状态链',$2)",[q.caseId,operator.id]);
    })).rejects.toThrow();
    expect((await db.query('SELECT version,state FROM post_review_cases WHERE id=$1',[q.caseId])).rows[0]).toMatchObject({version:2,state:'APPROVED'});
    const otherPost=randomUUID(),body='这个历史帖子用于验证初始案件状态。';
    await expect(db.transaction(async tx=>{
      await tx.query("INSERT INTO posts(id,author_id,status) VALUES($1,$2,'HIDDEN')",[otherPost,user.id]);
      await tx.query('INSERT INTO post_revisions(post_id,title,plain_text,body_json,version_label) VALUES($1,$2,$3,$4,$5)',[otherPost,'历史隐藏提问',body,JSON.stringify({type:'plain-text',text:body}),'版本未说明']);
      await tx.query("INSERT INTO post_review_cases(post_id,version,state,last_reason,last_admin_id) VALUES($1,2,'APPROVED','虚构决定',$2)",[otherPost,operator.id]);
    })).rejects.toThrow();
    expect((await db.query('SELECT id FROM posts WHERE id=$1',[otherPost])).rows).toHaveLength(0);
  },30000);
  it('发布及消费具备幂等性，隐藏后旧事件不会生效',async()=>{
    while(await consumeOne(db)){}
    const user=await account(),q=await post(user),operator=await reviewer();
    expect((await decide(operator,q.caseId,'approve')).statusCode).toBe(200);
    const events=await db.query('SELECT id FROM outbox_events WHERE post_id=$1',[q.postId]);expect(events.rows).toHaveLength(1);
    const eventId=(events.rows[0] as {id:string}).id;
    expect(await db.transaction(tx=>publishQuestion(tx,q.postId))).toBe(eventId);
    expect((await db.query('SELECT id FROM outbox_events WHERE post_id=$1',[q.postId])).rows).toHaveLength(1);
    expect(await consumeOne(db)).toBe(true);expect(await consumeOne(db)).toBe(false);
    expect((await db.query('SELECT outcome FROM job_runs WHERE event_id=$1',[eventId])).rows).toEqual([{outcome:'APPLIED'}]);
    expect((await decide(operator,q.caseId,'hide',2,'重新核实')).statusCode).toBe(200);
    expect((await decide(operator,q.caseId,'restore',3,'恢复重审')).statusCode).toBe(200);
    expect((await decide(operator,q.caseId,'approve',4,'再次批准')).statusCode).toBe(200);
    expect((await decide(operator,q.caseId,'hide',5,'紧急隐藏')).statusCode).toBe(200);
    expect(await consumeOne(db)).toBe(true);
    expect((await db.query("SELECT state FROM outbox_events WHERE post_id=$1 AND review_version=5",[q.postId])).rows).toEqual([{state:'SKIPPED'}]);
  },30000);
  it('发布事件写入失败时审核、帖子与审计一并回滚',async()=>{
    const user=await account(),q=await post(user),operator=await reviewer();
    await db.query(`CREATE FUNCTION test_reject_publication() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'TEST_OUTBOX_FAILURE'; END; $$`,[]);
    await db.query('CREATE TRIGGER test_reject_publication BEFORE INSERT ON outbox_events FOR EACH ROW EXECUTE FUNCTION test_reject_publication()',[]);
    try{expect((await decide(operator,q.caseId,'approve')).statusCode).toBe(500);}finally{await db.query('DROP TRIGGER test_reject_publication ON outbox_events',[]);await db.query('DROP FUNCTION test_reject_publication()',[]);}
    expect((await db.query('SELECT status FROM posts WHERE id=$1',[q.postId])).rows).toEqual([{status:'PENDING_REVIEW'}]);
    expect((await db.query('SELECT state,version FROM post_review_cases WHERE id=$1',[q.caseId])).rows).toEqual([{state:'PENDING_REVIEW',version:1}]);
    expect((await db.query('SELECT id FROM outbox_events WHERE post_id=$1',[q.postId])).rows).toHaveLength(0);
  },30000);

  it('配图发布后本人可读，其他账号不可读',async()=>{
    const user=await account(),other=await account(),media=await photo(user),q=await post(user,media),operator=await reviewer();
    expect((await decide(operator,q.caseId,'approve')).statusCode).toBe(200);
    expect((await db.query('SELECT status FROM question_images WHERE id=$1',[media])).rows).toEqual([{status:'READY'}]);
    const preview=(actor:Actor)=>app.inject({method:'GET',url:`/api/v1/question-images/${media}/preview`,headers:{cookie:actor.cookie,'x-expected-account':actor.id}});
    expect((await preview(user)).statusCode).toBe(200);expect((await preview(other)).statusCode).toBe(404);
  },30000);
  it('消费失败保留事件并延迟重试，恢复后消费成功',async()=>{
    while(await consumeOne(db)){}
    const user=await account(),q=await post(user),operator=await reviewer();
    expect((await decide(operator,q.caseId,'approve')).statusCode).toBe(200);
    await db.query(`CREATE FUNCTION test_reject_job() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'TEST_JOB_FAILURE'; END; $$`,[]);
    await db.query('CREATE TRIGGER test_reject_job BEFORE INSERT ON job_runs FOR EACH ROW EXECUTE FUNCTION test_reject_job()',[]);
    try{await expect(consumeOne(db)).rejects.toThrow();}finally{await db.query('DROP TRIGGER test_reject_job ON job_runs',[]);await db.query('DROP FUNCTION test_reject_job()',[]);}
    const row=(await db.query('SELECT id,state,attempts,next_attempt_at>clock_timestamp() AS delayed FROM outbox_events WHERE post_id=$1',[q.postId])).rows[0] as {id:string;state:string;attempts:number;delayed:boolean};
    expect(row).toMatchObject({state:'PENDING',attempts:1,delayed:true});expect(await consumeOne(db)).toBe(false);
    await db.query("UPDATE outbox_events SET next_attempt_at=clock_timestamp() WHERE id=$1",[row.id]);
    expect(await consumeOne(db)).toBe(true);expect((await db.query('SELECT outcome FROM job_runs WHERE event_id=$1',[row.id])).rows).toEqual([{outcome:'APPLIED'}]);
  },30000);
  it('作者停用后，尚未消费的发布事件跳过',async()=>{
    while(await consumeOne(db)){}
    const user=await account(),q=await post(user),operator=await reviewer();
    expect((await decide(operator,q.caseId,'approve')).statusCode).toBe(200);
    await db.query("UPDATE users SET status='DELETION_PENDING' WHERE id=$1",[user.id]);
    expect(await consumeOne(db)).toBe(true);expect((await db.query('SELECT state FROM outbox_events WHERE post_id=$1',[q.postId])).rows).toEqual([{state:'SKIPPED'}]);
  },30000);

  it('历史通过待发布记录可恢复，单条失败不阻断其他记录',async()=>{
    const user=await account(),a=await post(user),b=await post(user),operator=await reviewer();
    for(const q of [a,b])await db.transaction(async tx=>{
      await tx.query("UPDATE post_review_cases SET version=2,state='APPROVED',last_reason='历史审核',last_admin_id=$2 WHERE id=$1",[q.caseId,operator.id]);
      await tx.query("INSERT INTO post_review_events(case_id,version,action,from_state,to_state,reason,admin_id) VALUES($1,2,'approve','PENDING_REVIEW','APPROVED','历史审核',$2)",[q.caseId,operator.id]);
    });
    const poison=[a,b].sort((x,y)=>x.postId.localeCompare(y.postId))[0];
    const wrapped={...db,transaction:async <T>(run:(tx:import('@lumi/database').DatabaseSqlClient)=>Promise<T>)=>db.transaction(async tx=>run({query:async(sql,params)=>{if(sql.includes('SELECT p.id FROM posts p JOIN post_review_cases')&&params[0]===poison.postId)throw Error('synthetic failure');return tx.query(sql,params);}}))};
    await publishApproved(wrapped);
    const rows=await db.query('SELECT id,status FROM posts WHERE id IN ($1,$2)',[a.postId,b.postId]);
    expect(rows.rows).toEqual(expect.arrayContaining([expect.objectContaining({id:poison.postId,status:'PENDING_REVIEW'}),expect.objectContaining({id:poison===a?b.postId:a.postId,status:'PUBLISHED'})]));
    await publishApproved(db);expect((await db.query('SELECT status FROM posts WHERE id=$1',[poison.postId])).rows).toEqual([{status:'PUBLISHED'}]);
  },30000);

  it('隐藏提问只暴露本人脱敏占位和最小状态，恢复待审后正文重新可读',async()=>{
    const user=await account(),other=await account(),media=await photo(user),q=await post(user,media),operator=await reviewer();
    const status=(actor:Actor,expected=actor.id)=>app.inject({method:'GET',url:'/api/v1/me/questions/'+q.postId+'/status',headers:{cookie:actor.cookie,'x-expected-account':expected}});
    expect((await status(user)).json().data).toEqual({id:q.postId,status:'PENDING_REVIEW'});
    expect((await status(other)).statusCode).toBe(404);expect((await status(user,other.id)).statusCode).toBe(412);
    expect((await app.inject({method:'GET',url:'/api/v1/me/questions/'+q.postId+'/status'})).statusCode).toBe(401);
    expect((await decide(operator,q.caseId,'hide',1,'秘密审核原因')).statusCode).toBe(200);
    expect((await status(user)).json().data).toEqual({id:q.postId,status:'HIDDEN'});
    const listing=await app.inject({method:'GET',url:'/api/v1/me/questions',headers:{cookie:user.cookie,'x-expected-account':user.id}});
    expect(listing.statusCode).toBe(200);const item=listing.json().data.items.find((value:{id:string})=>value.id===q.postId);
    expect(item).toMatchObject({id:q.postId,status:'HIDDEN',title:'已隐藏的提问',version:'暂不可查看'});
    expect(JSON.stringify(item)).not.toContain('隔离审核测试问题');expect(JSON.stringify(item)).not.toContain('秘密审核原因');expect(item).not.toHaveProperty('review');expect(item).not.toHaveProperty('mediaId');
    expect((await own(user,q.postId)).statusCode).toBe(404);
    expect((await app.inject({method:'GET',url:`/api/v1/question-images/${media}/preview`,headers:{cookie:user.cookie,'x-expected-account':user.id}})).statusCode).toBe(404);
    expect((await decide(operator,q.caseId,'restore',2,'恢复审核')).statusCode).toBe(200);
    expect((await status(user)).json().data).toEqual({id:q.postId,status:'PENDING_REVIEW'});expect((await own(user,q.postId)).statusCode).toBe(200);
    expect((await decide(operator,q.caseId,'reject',3,'补充材料')).statusCode).toBe(200);
    expect((await status(user)).json().data).toEqual({id:q.postId,status:'REJECTED'});expect((await own(user,q.postId)).json().data.review.reason).toBe('补充材料');
  },30000);

});
