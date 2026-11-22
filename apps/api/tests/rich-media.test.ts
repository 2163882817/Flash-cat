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
async function photo(user:Actor){
  const bytes=await sharp({create:{width:10,height:10,channels:3,background:'#dbc1ec'}}).png().toBuffer();
  const grant=await app.inject({method:'POST',url:'/api/v1/question-images',headers:communityHeaders(user),payload:{purpose:'POST_IMAGE',contentType:'image/png',sizeBytes:bytes.length}});expect(grant.statusCode).toBe(201);const data=grant.json().data;
  expect((await app.inject({method:'PUT',url:`/api/v1/question-images/${data.mediaId}/bytes`,headers:{...communityHeaders(user),'content-type':'application/octet-stream','x-upload-token':data.uploadToken},payload:bytes})).statusCode).toBe(200);
  expect((await app.inject({method:'POST',url:`/api/v1/question-images/${data.mediaId}/complete`,headers:communityHeaders(user),payload:{}})).json().data.technicalChecked).toBe(true);return data.mediaId as string;
}




const submitPost=(owner:Actor,payload:Record<string,unknown>,key=randomUUID())=>app.inject({method:'POST',url:'/api/v1/posts',headers:{...communityHeaders(owner),'idempotency-key':key},payload});
const revision=(owner:Actor,id:string,payload:Record<string,unknown>,key=randomUUID())=>app.inject({method:'POST',url:'/api/v1/me/posts/'+id+'/revisions',headers:{...communityHeaders(owner),'if-match':'"1"','idempotency-key':key},payload});
const publicly=(id:string)=>app.inject({method:'GET',url:'/api/v1/posts/'+id});
async function caseId(id:string,rev=1){const x=await db.query('SELECT id FROM post_review_cases WHERE post_id=$1 AND revision_no=$2',[id,rev]);return (x.rows[0] as {id:string}).id;}

describe('九图和受限富文本的真实接口',()=>{
 it('九张配图按顺序提交、审核与公开，修订待审保留旧版，隐藏后全部拒读',async()=>{
  const owner=await account(),operator=await reviewer(),ids:string[]=[];
  for(let i=0;i<9;i++)ids.push(await photo(owner));
  const doc={version:1,blocks:[{type:'heading',children:[{type:'text',text:'真实标题',bold:true}]},{type:'paragraph',children:[{type:'link',text:'安全链接',href:'https://example.org/'}]},{type:'image',mediaId:ids[8]}]};
  const payload={type:'CHAT',title:'九图分享',body:'真实标题\n安全链接',mediaIds:ids,document:doc},key=randomUUID();
  const first=await submitPost(owner,payload,key);expect(first.statusCode).toBe(201);const id=first.json().data.id;
  expect(first.json().data).toMatchObject({mediaIds:ids,document:doc,body:payload.body});
  expect((await submitPost(owner,payload,key)).json().data.id).toBe(id);
  expect((await submitPost(owner,{...payload,mediaIds:[...ids].reverse()},key)).statusCode).toBe(409);
  expect((await submitPost(owner,{...payload,document:{...doc,blocks:[{type:'paragraph',children:[{type:'text',text:payload.body}]}]}},key)).statusCode).toBe(409);
  const stored=await db.query('SELECT doc_schema_version,body_json,plain_text FROM post_revisions WHERE post_id=$1',[id]);
  expect(stored.rows[0]).toMatchObject({doc_schema_version:1,body_json:doc,plain_text:payload.body});
  const storedImages=await db.query('SELECT id,position FROM question_images WHERE post_id=$1 ORDER BY position',[id]);expect(storedImages.rows.map((r:any)=>r.id)).toEqual(ids);
  const reviewCase=await caseId(id),queue=await backend.inject({method:'GET',url:'/api/admin/v1/post-reviews',headers:{cookie:operator.cookie,'x-expected-admin':operator.login}});
  expect(queue.statusCode).toBe(200);expect(queue.json().data.items.filter((r:any)=>r.postId===id)).toHaveLength(1);
  expect(queue.json().data.items.find((r:any)=>r.postId===id).question).toMatchObject({document:doc,mediaIds:ids});
  for(let i=0;i<9;i++)expect((await backend.inject({method:'GET',url:`/api/admin/v1/post-reviews/${reviewCase}/images/${i}`,headers:{cookie:operator.cookie,'x-expected-admin':operator.login}})).statusCode).toBe(200);
  expect((await publicly(id)).statusCode).toBe(404);expect((await decide(operator,reviewCase,'approve')).statusCode).toBe(200);
  const publicPost=await publicly(id);expect(publicPost.statusCode).toBe(200);expect(publicPost.json().data).toMatchObject({document:doc,images:ids,imageCount:9,revision:1});
  const reporter=await account();const report=await app.inject({method:'POST',url:'/api/v1/reports',headers:communityHeaders(reporter),payload:{postId:id,revision:1,reason:'SPAM'}});expect(report.statusCode).toBe(201);
  const reportQueue=await backend.inject({method:'GET',url:'/api/admin/v1/reports',headers:{cookie:operator.cookie,'x-expected-admin':operator.login}});expect(reportQueue.statusCode).toBe(200);
  expect(reportQueue.json().data.items.find((r:{postId:string})=>r.postId===id)).toMatchObject({document:doc,images:ids,reviewCaseId:reviewCase});
  for(let i=0;i<20;i++){const extra=await submitPost(owner,{type:'CHAT',title:'分页样本'+i,body:'测试'});expect(extra.statusCode).toBe(201);expect((await decide(operator,await caseId(extra.json().data.id),'approve')).statusCode).toBe(200);}
  let cursor:string|null=null,found=0,pages=0;do{const listing=await app.inject({method:'GET',url:'/api/v1/posts'+(cursor?'?cursor='+encodeURIComponent(cursor):'')});expect(listing.statusCode).toBe(200);const data:{items:{id:string}[];nextCursor:string|null}=listing.json().data;found+=data.items.filter(r=>r.id===id).length;cursor=data.nextCursor;pages++;if(cursor){const bad=cursor.slice(0,-1)+(cursor.endsWith('a')?'b':'a');expect((await app.inject({method:'GET',url:'/api/v1/posts?cursor='+encodeURIComponent(bad)})).statusCode).toBe(400);}}while(cursor);expect(pages).toBeGreaterThan(1);expect(found).toBe(1);
  for(let i=0;i<9;i++)expect((await app.inject({method:'GET',url:`/api/v1/posts/${id}/images/${i}`})).statusCode).toBe(200);
  expect((await app.inject({method:'GET',url:`/api/v1/posts/${id}/images/9`})).statusCode).toBe(404);
  const doc2={version:1,blocks:[{type:'paragraph',children:[{type:'text',text:'全新修订内容'}]}]};
  expect((await revision(owner,id,{type:'CHAT',title:'九图分享',body:'全新修订内容',document:doc2,version:'版本未说明'})).statusCode).toBe(201);
  expect((await publicly(id)).json().data).toMatchObject({document:doc,body:payload.body,revision:1});
  const nextCase=await caseId(id,2);expect((await decide(operator,nextCase,'approve')).statusCode).toBe(200);
  expect((await publicly(id)).json().data).toMatchObject({document:doc2,body:'全新修订内容',revision:2,images:ids});
  const doc3={version:1,blocks:[{type:'paragraph',children:[{type:'text',text:'全新修订内容',bold:true}]}]};
  const formatting=await app.inject({method:'POST',url:'/api/v1/me/posts/'+id+'/revisions',headers:{...communityHeaders(owner),'if-match':'"2"'},payload:{type:'CHAT',title:'九图分享',body:'全新修订内容',document:doc3,version:'版本未说明'}});expect(formatting.statusCode).toBe(201);
  expect((await publicly(id)).json().data.document).toEqual(doc2);const case3=await caseId(id,3);expect((await decide(operator,case3,'approve')).statusCode).toBe(200);expect((await publicly(id)).json().data.document).toEqual(doc3);
  expect((await decide(operator,case3,'hide',2)).statusCode).toBe(200);expect((await publicly(id)).statusCode).toBe(404);
  for(let i=0;i<9;i++)expect((await app.inject({method:'GET',url:`/api/v1/posts/${id}/images/${i}`})).statusCode).toBe(404);
 },120000);
 it('非法图片引用和其他账号图片不能提交，部分绑定失败时事务整体回滚',async()=>{
  const owner=await account(),other=await account(),mine=await photo(owner),foreign=await photo(other);
  const forbiddenDoc={version:1,blocks:[{type:'paragraph',children:[{type:'text',text:'正文'}]},{type:'image',mediaId:foreign}]};
  expect((await submitPost(owner,{type:'CHAT',title:'',body:'正文',mediaIds:[mine],document:forbiddenDoc})).statusCode).toBe(400);
  expect((await submitPost(owner,{type:'CHAT',title:'',body:'正文',mediaIds:[mine,foreign]})).statusCode).toBe(422);
  expect((await db.query('SELECT id FROM posts WHERE author_id=$1',[owner.id])).rows).toHaveLength(0);
  const image=await db.query('SELECT post_id FROM question_images WHERE id=$1',[mine]);expect((image.rows[0] as {post_id:string|null}).post_id).toBeNull();
  expect((await submitPost(owner,{type:'CHAT',title:'',body:'正文',mediaIds:[mine]})).statusCode).toBe(201);
 },30000);
});
