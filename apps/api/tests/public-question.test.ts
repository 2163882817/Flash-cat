import {afterAll,beforeAll,describe,expect,it} from 'vitest';
import {publishQuestion} from '../../worker/src/publication.mjs';
import {randomBytes,randomUUID} from 'node:crypto';
import sharp from 'sharp';
import {createStoredSession,recordRoleGrant} from '@lumi/database';
import {createAuthDatabase} from '../src/identity/auth-database.js';
import {createCredentialIssuer} from '../src/identity/credentials.js';
import {EmailAuthService} from '../src/identity/email-auth.js';
import {PublicQuestionService} from '../src/questions/public-question.service.js';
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
  app=await createApiApplication(AppModule.configure({channel:'smtp',environment:'test'},auth,undefined,undefined,new QuestionService(db,auth,settings.sourceKey,settings.namespace),new QuestionMediaService(db,auth),new PublicQuestionService(db,settings.sourceKey,settings.namespace)));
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
const decide=(who:Reviewer,id:string,action:string,version=1,reason='测试审核理由',expected=who.login)=>backend.inject({method:'POST',url:`/api/admin/v1/post-reviews/${id}/${action}`,headers:adminHeaders(who,expected),payload:{expectedVersion:version,reason}});
async function post(user:Actor,mediaId?:string){const response=await app.inject({method:'POST',url:'/api/v1/questions',headers:communityHeaders(user),payload:{title:'隔离审核测试问题',body:'这是待审提问正文，足以验证完整状态。',version:'测试版本',...(mediaId?{mediaId}:{})}});expect(response.statusCode).toBe(201);const id=response.json().data.id as string;const row=await db.query('SELECT id FROM post_review_cases WHERE post_id=$1',[id]);return {postId:id,caseId:(row.rows[0] as {id:string}).id};}
async function photo(user:Actor){
  const bytes=await sharp({create:{width:10,height:10,channels:3,background:'#dbc1ec'}}).png().toBuffer();
  const grant=await app.inject({method:'POST',url:'/api/v1/question-images',headers:communityHeaders(user),payload:{purpose:'POST_IMAGE',contentType:'image/png',sizeBytes:bytes.length}});expect(grant.statusCode).toBe(201);const data=grant.json().data;
  expect((await app.inject({method:'PUT',url:`/api/v1/question-images/${data.mediaId}/bytes`,headers:{...communityHeaders(user),'content-type':'application/octet-stream','x-upload-token':data.uploadToken},payload:bytes})).statusCode).toBe(200);
  expect((await app.inject({method:'POST',url:`/api/v1/question-images/${data.mediaId}/complete`,headers:communityHeaders(user),payload:{}})).json().data.technicalChecked).toBe(true);return data.mediaId as string;
}


describe('公开提问读取',()=>{
  it('图文只在通过并发布后向游客与其他账号开放，隐藏即时撤销',async()=>{
    const owner=await account(),other=await account(),image=await photo(owner),q=await post(owner,image),operator=await reviewer();
    const detail=(cookie?:string)=>app.inject({method:'GET',url:'/api/v1/posts/'+q.postId,headers:cookie?{cookie}:{}});
    const picture=()=>app.inject({method:'GET',url:'/api/v1/posts/'+q.postId+'/image'});
    expect((await detail()).statusCode).toBe(404);expect((await picture()).statusCode).toBe(404);
    expect((await decide(operator,q.caseId,'approve')).statusCode).toBe(200);
    const anonymous=await detail(),otherRead=await detail(other.cookie);expect(anonymous.statusCode).toBe(200);expect(otherRead.json().data).toEqual(anonymous.json().data);
    expect(anonymous.json().data).toMatchObject({id:q.postId,title:'隔离审核测试问题',body:'这是待审提问正文，足以验证完整状态。',hasImage:true,revision:1});
    expect(anonymous.headers['cache-control']).toContain('no-store');expect(anonymous.body).not.toContain('token');
    const imageResponse=await picture();expect(imageResponse.statusCode).toBe(200);expect(imageResponse.headers['content-type']).toContain('image/webp');expect(imageResponse.headers['cache-control']).toContain('no-store');
    expect((await app.inject({method:'GET',url:'/api/v1/posts'})).json().data.items).toEqual(expect.arrayContaining([expect.objectContaining({id:q.postId})]));
    expect((await decide(operator,q.caseId,'hide',2)).statusCode).toBe(200);expect((await detail()).statusCode).toBe(404);expect((await picture()).statusCode).toBe(404);
    expect((await app.inject({method:'GET',url:'/api/v1/posts'})).body).not.toContain(q.postId);
  },30000);
  it('作者停用后游客详情与配图不可读',async()=>{
    const owner=await account(),image=await photo(owner),q=await post(owner,image),operator=await reviewer();expect((await decide(operator,q.caseId,'approve')).statusCode).toBe(200);
    await db.query("UPDATE users SET status='DELETION_PENDING' WHERE id=$1",[owner.id]);
    expect((await app.inject({method:'GET',url:'/api/v1/posts/'+q.postId})).statusCode).toBe(404);expect((await app.inject({method:'GET',url:'/api/v1/posts/'+q.postId+'/image'})).statusCode).toBe(404);
  },30000);
  it('驳回及不存在对象无公开内容，非法游标拒绝且列表不暴露待审正文',async()=>{
    const owner=await account(),q=await post(owner),operator=await reviewer();
    const before=await app.inject({method:'GET',url:'/api/v1/posts'});expect(before.statusCode).toBe(200);expect(before.body).not.toContain(q.postId);
    expect((await decide(operator,q.caseId,'reject')).statusCode).toBe(200);
    expect((await app.inject({method:'GET',url:'/api/v1/posts/'+q.postId})).statusCode).toBe(404);
    expect((await app.inject({method:'GET',url:'/api/v1/posts/'+randomUUID()})).statusCode).toBe(404);
    expect((await app.inject({method:'GET',url:'/api/v1/posts?cursor=invalid'})).statusCode).toBe(400);
  },30000);

  it('文字提问无图片，隐藏恢复待审不可读，再次批准后恢复',async()=>{
    const owner=await account(),q=await post(owner),operator=await reviewer();const detail=()=>app.inject({method:'GET',url:'/api/v1/posts/'+q.postId});const image=()=>app.inject({method:'GET',url:'/api/v1/posts/'+q.postId+'/image'});
    expect((await decide(operator,q.caseId,'approve')).statusCode).toBe(200);expect((await detail()).json().data.hasImage).toBe(false);expect((await image()).statusCode).toBe(404);
    expect((await decide(operator,q.caseId,'hide',2)).statusCode).toBe(200);expect((await decide(operator,q.caseId,'restore',3)).statusCode).toBe(200);expect((await detail()).statusCode).toBe(404);
    expect((await decide(operator,q.caseId,'approve',4)).statusCode).toBe(200);expect((await detail()).statusCode).toBe(200);
    await db.query("UPDATE posts SET status='DELETED' WHERE id=$1",[q.postId]);expect((await detail()).statusCode).toBe(404);
    expect((await app.inject({method:'GET',url:'/api/v1/posts/123e4567-e89b-42d3-a456-426614174000'})).statusCode).toBe(404);
    expect((await app.inject({method:'GET',url:'/api/v1/posts?unexpected=1'})).statusCode).toBe(400);
  },30000);
  it('配图状态失效时整条公开内容、配图和列表均不可读',async()=>{
    const owner=await account(),image=await photo(owner),q=await post(owner,image),operator=await reviewer();expect((await decide(operator,q.caseId,'approve')).statusCode).toBe(200);
    await db.query('ALTER TABLE question_images DISABLE TRIGGER question_image_guard',[]);
    try{await db.query("UPDATE question_images SET status='PROCESSING' WHERE id=$1",[image]);
      expect((await app.inject({method:'GET',url:'/api/v1/posts/'+q.postId})).statusCode).toBe(404);
      expect((await app.inject({method:'GET',url:'/api/v1/posts/'+q.postId+'/image'})).statusCode).toBe(404);
      expect((await app.inject({method:'GET',url:'/api/v1/posts'})).body).not.toContain(q.postId);
    }finally{await db.query("UPDATE question_images SET status='READY' WHERE id=$1",[image]);await db.query('ALTER TABLE question_images ENABLE TRIGGER question_image_guard',[]);}
  },30000);
  it('公开列表签名游标分页，篡改不能读取',async()=>{
    const owner=await account(),operator=await reviewer();
    for(let i=0;i<21;i++)await db.transaction(async tx=>{
      const id=randomUUID(),body='公开分页测试的正文满足最小长度。';await tx.query('INSERT INTO posts(id,author_id) VALUES($1,$2)',[id,owner.id]);
      await tx.query('INSERT INTO post_revisions(post_id,title,plain_text,body_json,version_label) VALUES($1,$2,$3,$4,$5)',[id,'公开分页',body,JSON.stringify({type:'plain-text',text:body}),'版本未说明']);
      const row=await tx.query('SELECT id FROM post_review_cases WHERE post_id=$1',[id]);const cid=(row.rows[0] as {id:string}).id;
      await tx.query("UPDATE post_review_cases SET version=2,state='APPROVED',last_reason='测试',last_admin_id=$2 WHERE id=$1",[cid,operator.id]);
      await tx.query("INSERT INTO post_review_events(case_id,version,action,from_state,to_state,reason,admin_id) VALUES($1,2,'approve','PENDING_REVIEW','APPROVED','测试',$2)",[cid,operator.id]);await publishQuestion(tx,id);
    });
    const first=(await app.inject({method:'GET',url:'/api/v1/posts'})).json().data;expect(first.items).toHaveLength(20);expect(first.hasMore).toBe(true);
    const cursor=first.nextCursor as string;expect((await app.inject({method:'GET',url:'/api/v1/posts?cursor='+encodeURIComponent(cursor)})).statusCode).toBe(200);
    expect((await app.inject({method:'GET',url:'/api/v1/posts?cursor='+encodeURIComponent(cursor.slice(0,-1)+(cursor.endsWith('a')?'b':'a'))})).statusCode).toBe(400);
  },60000);

});
