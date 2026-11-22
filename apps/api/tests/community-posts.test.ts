import {afterAll,beforeAll,describe,expect,it} from 'vitest';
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
async function photo(user:Actor){
  const bytes=await sharp({create:{width:10,height:10,channels:3,background:'#dbc1ec'}}).png().toBuffer();
  const grant=await app.inject({method:'POST',url:'/api/v1/question-images',headers:communityHeaders(user),payload:{purpose:'POST_IMAGE',contentType:'image/png',sizeBytes:bytes.length}});expect(grant.statusCode).toBe(201);const data=grant.json().data;
  expect((await app.inject({method:'PUT',url:`/api/v1/question-images/${data.mediaId}/bytes`,headers:{...communityHeaders(user),'content-type':'application/octet-stream','x-upload-token':data.uploadToken},payload:bytes})).statusCode).toBe(200);
  expect((await app.inject({method:'POST',url:`/api/v1/question-images/${data.mediaId}/complete`,headers:communityHeaders(user),payload:{}})).json().data.technicalChecked).toBe(true);return data.mediaId as string;
}



const make=(owner:Actor,payload:Record<string,unknown>,key=randomUUID())=>app.inject({method:'POST',url:'/api/v1/posts',headers:{...communityHeaders(owner),'idempotency-key':key},payload});
const read=(id:string)=>app.inject({method:'GET',url:'/api/v1/posts/'+id});
const guide={type:'GUIDE',title:'攻略大标题',body:'😀'.repeat(30000),gameplay:'测试玩法',version:'版本1'};
async function approve(owner:Actor,operator:Reviewer,payload:Record<string,unknown>){
 const created=await make(owner,payload);expect(created.statusCode).toBe(201);const data=created.json().data;const row=(await db.query('SELECT id FROM post_review_cases WHERE post_id=$1 AND revision_no=1',[data.id])).rows[0] as {id:string};
 expect((await decide(operator,row.id,'approve')).statusCode).toBe(200);return data;
}
describe('五类真实帖子',()=>{
 it('攻略30000 emoji经HTTP、审核和公开读取，修订复用模板',async()=>{
  const owner=await account(),operator=await reviewer(),data=await approve(owner,operator,guide),publicDto=await read(data.id);
  expect(publicDto.statusCode).toBe(200);expect(publicDto.json().data).toMatchObject(guide);
  const changed={title:'新版攻略',body:'😀'.repeat(30000),gameplay:'新玩法',version:'版本2'};
  const updated=await app.inject({method:'POST',url:'/api/v1/me/posts/'+data.id+'/revisions',headers:{...communityHeaders(owner),'if-match':'"1"'},payload:changed});expect(updated.statusCode).toBe(201);
  expect((await read(data.id)).json().data.title).toBe(guide.title);const row=(await db.query('SELECT id FROM post_review_cases WHERE post_id=$1 AND revision_no=2',[data.id])).rows[0] as {id:string};
  expect((await decide(operator,row.id,'approve')).statusCode).toBe(200);expect((await read(data.id)).json().data).toMatchObject({...changed,type:'GUIDE',revision:2});
 },60000);
 it('晒宠、家园、纯图闲聊真实审核公开，保留空标题或正文',async()=>{
  const owner=await account(),operator=await reviewer();
  for(const fields of [{type:'PET',title:'',body:'噜'},{type:'HOME',title:'我的家园',body:'',direction:'LAYOUT'},{type:'CHAT',title:'',body:''}]){
   const mediaId=await photo(owner),data=await approve(owner,operator,{...fields,mediaId});const result=await read(data.id);
   expect(result.statusCode).toBe(200);expect(result.json().data).toMatchObject({...fields,hasImage:true});expect((await app.inject({method:'GET',url:'/api/v1/posts/'+data.id+'/image'})).statusCode).toBe(200);
  }
 },60000);
 it('缺少图片、他人图片或不合模板时拒绝并不落库，老提问接口继续严格白名单',async()=>{
  const owner=await account(),other=await account(),foreign=await photo(other);
  for(const payload of [{type:'PET',title:'宠物',body:''},{type:'HOME',title:'家园',body:''},{type:'CHAT',title:'',body:''},{type:'PET',title:'宠物',body:'',mediaId:foreign}])expect([400,422]).toContain((await make(owner,payload)).statusCode);
  expect((await db.query('SELECT id FROM posts WHERE author_id=$1',[owner.id])).rows).toHaveLength(0);
  const legacy=await app.inject({method:'POST',url:'/api/v1/questions',headers:communityHeaders(owner),payload:{type:'CHAT',title:'标题',body:'旧接口不允许切换帖子类型。'}});expect(legacy.statusCode).toBe(400);
 },30000);
 it('新接口同键同体只创建一次，异体冲突，修订不能跨类型',async()=>{
  const owner=await account(),operator=await reviewer(),key=randomUUID(),payload={type:'CHAT',title:'',body:'测试闲聊正文'},first=await make(owner,payload,key),second=await make(owner,payload,key);
  expect(first.statusCode).toBe(201);expect(second.json().data.id).toBe(first.json().data.id);expect((await make(owner,{...payload,body:'不同正文'},key)).statusCode).toBe(409);
  const id=first.json().data.id,caseId=((await db.query('SELECT id FROM post_review_cases WHERE post_id=$1',[id])).rows[0] as {id:string}).id;expect((await decide(operator,caseId,'approve')).statusCode).toBe(200);
  const cross=await app.inject({method:'POST',url:'/api/v1/me/posts/'+id+'/revisions',headers:{...communityHeaders(owner),'if-match':'"1"'},payload:{type:'GUIDE',title:'攻略',body:'a'.repeat(100),gameplay:'玩法',version:'1'}});expect(cross.statusCode).toBe(400);
 },30000);
 it('幂等记录写入失败时帖子、修订及审核案件回滚',async()=>{
  const owner=await account();await db.query("CREATE FUNCTION test_post_key_fail() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'TEST_FAILURE'; END; $$",[]);
  await db.query('CREATE TRIGGER test_post_key_fail BEFORE INSERT ON post_submission_keys FOR EACH ROW EXECUTE FUNCTION test_post_key_fail()',[]);
  try{expect((await make(owner,{type:'CHAT',title:'',body:'测试闲聊正文'})).statusCode).toBe(500);}finally{await db.query('DROP TRIGGER test_post_key_fail ON post_submission_keys',[]);await db.query('DROP FUNCTION test_post_key_fail()',[]);}
  expect((await db.query('SELECT id FROM posts WHERE author_id=$1',[owner.id])).rows).toHaveLength(0);
 },30000);

});
