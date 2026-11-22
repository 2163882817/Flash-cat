import {afterAll,beforeAll,describe,expect,it} from 'vitest';
import {randomBytes,randomUUID} from 'node:crypto';
import sharp from 'sharp';
import {createStoredSession,recordRoleGrant} from '@lumi/database';
import {createAuthDatabase} from '../src/identity/auth-database.js';
import {createCredentialIssuer} from '../src/identity/credentials.js';
import {EmailAuthService} from '../src/identity/email-auth.js';
import {QuestionService} from '../src/questions/question.service.js';
import {PostDraftService} from '../src/drafts/post-draft.service.js';
import {AdminAuthService,provisionAdmin} from '../src/admin/admin-service.js';
import {AdminPostReviewService} from '../src/admin/admin-post-review.js';
import {QuestionMediaService} from '../src/media/question-media.service.js';
import {createApiApplication} from '../src/application.js';
import {AppModule} from '../src/app.module.js';
import type {AuthDatabase,AuthSettings} from '../src/identity/auth-types.js';

const settings:AuthSettings={channel:'smtp',namespace:'local',environment:'test',secureCookie:false,origins:['http://127.0.0.1:5173'],policy:{userAgreementVersion:'v1',privacyPolicyVersion:'v1',userAgreementUrl:'/terms',privacyPolicyUrl:'/privacy'},encryptionKey:randomBytes(32),lookupKey:randomBytes(32),credentialKey:randomBytes(32),otpKey:randomBytes(32),sourceKey:randomBytes(32),csrfKey:randomBytes(32)};
const issuer=createCredentialIssuer({namespace:'local',activeKeyId:'v1',keys:[{id:'v1',secret:settings.credentialKey}]});
let db:AuthDatabase,auth:EmailAuthService,app:Awaited<ReturnType<typeof createApiApplication>>,csrf:string;
beforeAll(async()=>{
  db=await createAuthDatabase({driver:'pglite',environment:'test'});
  auth=new EmailAuthService(db,{async send(){throw Error('unexpected mail');}},settings);
  app=await createApiApplication(AppModule.configure({channel:'smtp',environment:'test'},auth,undefined,undefined,new QuestionService(db,auth,settings.sourceKey,settings.namespace),new QuestionMediaService(db,auth),undefined,undefined,new PostDraftService(db,auth,settings.sourceKey,settings.namespace)));
  csrf=(await app.inject({method:'GET',url:'/api/v1/auth/config'})).json().data.csrfToken;
},30000);
afterAll(async()=>{await app?.close();await db?.close();});
async function account(){
  const id=randomUUID();await db.query('INSERT INTO users(id) VALUES($1)',[id]);await db.query('INSERT INTO profiles(user_id,nickname) VALUES($1,$2)',[id,'营地冒险家']);
  const credential=issuer.issue('WEB_SESSION');await createStoredSession(db,{userId:id,deviceId:randomUUID(),refreshHash:credential.storageHash(),lifetimeSeconds:3600});
  return {id,cookie:`lumi_session=${credential.reveal()}`};
}
type Actor=Awaited<ReturnType<typeof account>>;
const headers=(a:Actor,key=randomUUID())=>({origin:settings.origins[0],'x-csrf-token':csrf,cookie:a.cookie+'; lumi_csrf='+csrf,'idempotency-key':key,'x-expected-account':a.id});

const payload=()=>({kind:'CREATE',type:'QUESTION',title:'',body:'草稿未完成 **[',version:'',richText:true,submissionKey:randomUUID()});
const write=(a:Actor,id:string,data:unknown,revision:number,operationId=randomUUID())=>app.inject({method:'PUT',url:'/api/v1/me/drafts/'+id,headers:{...headers(a),...(revision?{'if-match':`"${revision}"`}:{'if-none-match':'*'})},payload:{operationId,payload:data}});
const read=(a:Actor,id:string)=>app.inject({method:'GET',url:'/api/v1/me/drafts/'+id,headers:{cookie:a.cookie,'x-expected-account':a.id}});
const list=(a:Actor,cursor?:string)=>app.inject({method:'GET',url:'/api/v1/me/drafts'+(cursor?'?cursor='+encodeURIComponent(cursor):''),headers:{cookie:a.cookie,'x-expected-account':a.id}});
async function checkedImage(owner:Actor){
 const bytes=await sharp({create:{width:12,height:12,channels:3,background:'#dbc1ec'}}).png().toBuffer();
 const g=await app.inject({method:'POST',url:'/api/v1/question-images',headers:headers(owner),payload:{purpose:'POST_IMAGE',contentType:'image/png',sizeBytes:bytes.length}});expect(g.statusCode).toBe(201);const grant=g.json().data;
 expect((await app.inject({method:'PUT',url:`/api/v1/question-images/${grant.mediaId}/bytes`,headers:{...headers(owner),'content-type':'application/octet-stream','x-upload-token':grant.uploadToken},payload:bytes})).statusCode).toBe(200);
 expect((await app.inject({method:'POST',url:`/api/v1/question-images/${grant.mediaId}/complete`,headers:headers(owner),payload:{}})).statusCode).toBe(201);return grant.mediaId as string;
}

describe('云草稿授权、冲突和回放',()=>{
 it('保存不完整内容；读取和列表限定本人，跨账号和来源拒绝',async()=>{
  const owner=await account(),other=await account(),id=randomUUID(),data=payload();
  const created=await write(owner,id,data,0);expect(created.statusCode).toBe(200);expect(created.json().data).toMatchObject({id,revision:1,payload:data,expiresSoon:false});
  expect((await read(owner,id)).json().data).toMatchObject({id,revision:1,payload:data});expect((await read(other,id)).statusCode).toBe(404);
  expect((await list(owner)).json().data.items.map((x:{id:string})=>x.id)).toContain(id);expect((await list(other)).json().data.items.map((x:{id:string})=>x.id)).not.toContain(id);
  expect((await app.inject({method:'GET',url:'/api/v1/me/drafts/'+id,headers:{'x-expected-account':owner.id}})).statusCode).toBe(401);
  expect((await app.inject({method:'GET',url:'/api/v1/me/drafts/'+id,headers:{cookie:other.cookie,'x-expected-account':owner.id}})).statusCode).toBe(412);
  expect((await app.inject({method:'PUT',url:'/api/v1/me/drafts/'+id,headers:{...headers(owner),origin:'https://evil.invalid','if-match':'"1"'},payload:{operationId:randomUUID(),payload:data}})).statusCode).toBe(403);
  await db.query('UPDATE sessions SET revoked_at=clock_timestamp() WHERE user_id=$1',[owner.id]);expect((await read(owner,id)).statusCode).toBe(401);
 });
 it('相同操作幂等重放、异体409，两个竞争更新仅一个成功且旧本机内容仍可保留',async()=>{
  const owner=await account(),id=randomUUID(),initial=payload(),operationId=randomUUID();
  expect((await write(owner,id,initial,0,operationId)).statusCode).toBe(200);
  expect((await write(owner,id,initial,0,operationId)).json().data.revision).toBe(1);
  expect((await write(owner,id,{...initial,body:'修改'},0,operationId)).statusCode).toBe(409);
  const first={...initial,body:'设备一'},second={...initial,body:'设备二'};
  const results=await Promise.all([write(owner,id,first,1),write(owner,id,second,1)]);expect(results.map(r=>r.statusCode).sort()).toEqual([200,409]);
  const server=(await read(owner,id)).json().data;expect(server.revision).toBe(2);expect(['设备一','设备二']).toContain(server.payload.body);expect(first.body).toBe('设备一');expect(second.body).toBe('设备二');
 });
 it('到期前7天提醒、到期后不再读取或出现在列表',async()=>{
  const owner=await account(),id=randomUUID();expect((await write(owner,id,payload(),0)).statusCode).toBe(200);
  await db.query("UPDATE post_drafts SET updated_at=statement_timestamp()-interval '84 days',expires_at=statement_timestamp()-interval '84 days'+interval '90 days' WHERE id=$1",[id]);
  expect((await read(owner,id)).json().data.expiresSoon).toBe(true);
  await db.query("UPDATE post_drafts SET updated_at=statement_timestamp()-interval '91 days',expires_at=statement_timestamp()-interval '91 days'+interval '90 days' WHERE id=$1",[id]);
  expect((await read(owner,id)).statusCode).toBe(404);expect((await list(owner)).json().data.items.map((x:{id:string})=>x.id)).not.toContain(id);
 });
 it('草稿列表签名游标按账号隔离，分页不重复，删除有版本条件',async()=>{
  const owner=await account(),other=await account(),ids:string[]=[];
  for(let i=0;i<21;i++){const id=randomUUID();ids.push(id);expect((await write(owner,id,{...payload(),title:'草稿'+i},0)).statusCode).toBe(200);}
  const page=await list(owner);expect(page.statusCode).toBe(200);const first=page.json().data;expect(first.items).toHaveLength(20);expect(first.hasMore).toBe(true);expect(first.nextCursor).toBeTruthy();
  expect((await list(other,first.nextCursor)).statusCode).toBe(400);const cursor=first.nextCursor as string,bad=cursor.slice(0,-1)+(cursor.endsWith('a')?'b':'a');expect((await list(owner,bad)).statusCode).toBe(400);
  const next=await list(owner,cursor);expect(next.statusCode).toBe(200);const all=[...first.items,...next.json().data.items].map((x:{id:string})=>x.id);expect(new Set(all).size).toBe(21);expect(all.sort()).toEqual(ids.sort());
  const del=(revision:number)=>app.inject({method:'DELETE',url:'/api/v1/me/drafts/'+ids[0],headers:{...headers(owner),'if-match':`"${revision}"`}});
  expect((await del(2)).statusCode).toBe(409);expect((await del(1)).statusCode).toBe(200);expect((await read(owner,ids[0])).statusCode).toBe(404);expect((await write(owner,ids[0],payload(),1)).statusCode).toBe(404);
 });
 it('草稿固定本人配图，解除后过期图可清理；外人图片使整个保存回滚',async()=>{
  const owner=await account(),other=await account(),id=randomUUID(),mine=await checkedImage(owner),foreign=await checkedImage(other),original=payload();
  expect((await write(owner,id,{...original,mediaIds:[mine,foreign]},0)).statusCode).toBe(422);expect((await read(owner,id)).statusCode).toBe(404);
  const data={...original,mediaIds:[mine]};expect((await write(owner,id,data,0)).statusCode).toBe(200);
  await db.query('ALTER TABLE question_images DISABLE TRIGGER question_image_guard',[]);
  try{await db.query("UPDATE question_images SET cleanup_at=clock_timestamp()-interval '1 hour' WHERE id=$1",[mine]);}finally{await db.query('ALTER TABLE question_images ENABLE TRIGGER question_image_guard',[]);}
  const media=new QuestionMediaService(db,auth);await media.cleanup();expect((await db.query('SELECT id FROM question_images WHERE id=$1',[mine])).rows).toHaveLength(1);
  expect((await app.inject({method:'GET',url:'/api/v1/question-images/'+mine,headers:{cookie:owner.cookie,'x-expected-account':owner.id}})).statusCode).toBe(200);
  expect((await write(owner,id,original,1)).statusCode).toBe(200);await media.cleanup();expect((await db.query('SELECT id FROM question_images WHERE id=$1',[mine])).rows).toHaveLength(0);
 });
 it('帖子提交原子消费匹配版本草稿，幂等重放不复活；条件不匹配不创建帖子',async()=>{
  const owner=await account(),id=randomUUID(),media=await checkedImage(owner),data={...payload(),title:'云草稿提交',body:'这个正文足够十个汉字长度',mediaIds:[media]};
  expect((await write(owner,id,data,0)).statusCode).toBe(200);const content={type:data.type,title:data.title,body:data.body,version:data.version,mediaIds:data.mediaIds};
  const submit=(draftRevision:string,expectedKey=data.submissionKey)=>app.inject({method:'POST',url:'/api/v1/posts',headers:{...headers(owner,expectedKey),'x-draft-id':id,'x-draft-revision':draftRevision},payload:content});
  expect((await submit('2')).statusCode).toBe(409);expect((await read(owner,id)).statusCode).toBe(200);expect((await db.query('SELECT id FROM posts WHERE author_id=$1',[owner.id])).rows).toHaveLength(0);
  const first=await submit('1');expect(first.statusCode).toBe(201);const postId=first.json().data.id;expect((await read(owner,id)).statusCode).toBe(404);
  const replay=await submit('1');expect(replay.statusCode).toBe(201);expect(replay.json().data.id).toBe(postId);expect((await write(owner,id,data,1)).statusCode).toBe(404);
  const images=await db.query('SELECT media_id FROM post_draft_images WHERE draft_id=$1',[id]);expect(images.rows).toHaveLength(0);
 });
 it('存活草稿仍可发布超过上传期限的配图，过期草稿清理后不再固定图片',async()=>{
  const owner=await account(),draftId=randomUUID(),image=await checkedImage(owner),data={...payload(),title:'长期草稿',body:'这是一段超过十字的测试正文。',mediaIds:[image]};
  expect((await write(owner,draftId,data,0)).statusCode).toBe(200);
  await db.query('ALTER TABLE question_images DISABLE TRIGGER question_image_guard',[]);try{await db.query("UPDATE question_images SET cleanup_at=statement_timestamp()-interval '1 day' WHERE id=$1",[image]);}finally{await db.query('ALTER TABLE question_images ENABLE TRIGGER question_image_guard',[]);}
  const submit=await app.inject({method:'POST',url:'/api/v1/posts',headers:{...headers(owner,data.submissionKey),'x-draft-id':draftId,'x-draft-revision':'1'},payload:{type:data.type,title:data.title,body:data.body,version:data.version,mediaIds:[image]}});expect(submit.statusCode).toBe(201);
  const otherId=randomUUID(),otherImage=await checkedImage(owner);expect((await write(owner,otherId,{...payload(),mediaIds:[otherImage]},0)).statusCode).toBe(200);
  await db.query('ALTER TABLE question_images DISABLE TRIGGER question_image_guard',[]);try{await db.query("UPDATE question_images SET cleanup_at=statement_timestamp()-interval '1 day' WHERE id=$1",[otherImage]);}finally{await db.query('ALTER TABLE question_images ENABLE TRIGGER question_image_guard',[]);}
  await db.query("UPDATE post_drafts SET updated_at=statement_timestamp()-interval '91 days',expires_at=statement_timestamp()-interval '1 day' WHERE id=$1",[otherId]);
  await new QuestionMediaService(db,auth).cleanup();expect((await db.query('SELECT id FROM question_images WHERE id=$1',[otherImage])).rows).toHaveLength(1);
  await new PostDraftService(db,auth,settings.sourceKey,settings.namespace).cleanup();await new QuestionMediaService(db,auth).cleanup();expect((await db.query('SELECT id FROM question_images WHERE id=$1',[otherImage])).rows).toHaveLength(0);
 });
 it('长稿可超过旧16 KiB限制，超出传输上限安全拒绝',async()=>{
  const owner=await account(),id=randomUUID(),long={...payload(),body:'草'.repeat(30000)};const saved=await write(owner,id,long,0);expect(saved.statusCode).toBe(200);expect((await read(owner,id)).json().data.payload.body).toBe(long.body);
  const oversized=await app.inject({method:'PUT',url:'/api/v1/me/drafts/'+randomUUID(),headers:{...headers(owner),'if-none-match':'*'},payload:{operationId:randomUUID(),payload:{...payload(),body:'a'.repeat(1100000)}}});expect(oversized.statusCode).toBe(413);
 });
 it('修订草稿验证帖子归属，提交修订后消费并可安全幂等重放',async()=>{
  const owner=await account(),other=await account(),operator=await account();
  await recordRoleGrant(db,{userId:operator.id,grantedById:operator.id,roleCode:'OPERATOR',scope:'GLOBAL',grantReason:'隔离测试授权'});
  const admin=new AdminAuthService(db,{enabled:true,origin:'http://127.0.0.1:5174',namespace:'local',secureCookie:false,sessionKey:randomBytes(32),signingKey:randomBytes(32)}),password='DraftReview#2026pass';
  await provisionAdmin(db,{userId:operator.id,loginName:'draft-reviewer',password,reason:'隔离测试后台身份'});const login=await admin.login({loginName:'draft-reviewer',password},'127.0.0.1'),adminCookie=admin.cookie('lumi_admin_session',login.credential,login.maxAge).split(';')[0];
  const first=await app.inject({method:'POST',url:'/api/v1/posts',headers:headers(owner),payload:{type:'QUESTION',title:'原始帖子',body:'这是已经足够十字的原始内容。',version:'版本未说明'}});expect(first.statusCode).toBe(201);const postId=first.json().data.id;
  const cases=await db.query('SELECT id FROM post_review_cases WHERE post_id=$1',[postId]),caseId=(cases.rows[0] as {id:string}).id;await new AdminPostReviewService(db,admin).decide(adminCookie,'draft-reviewer',caseId,'approve',{expectedVersion:1,reason:'隔离审核通过'});
  const draftId=randomUUID(),key=randomUUID(),data={kind:'REVISION',type:'QUESTION',postId,baseRevision:1,title:'修改标题',body:'这是修改后足够十字的正文。',version:'版本未说明',submissionKey:key};
  expect((await write(other,randomUUID(),data,0)).statusCode).toBe(404);expect((await write(owner,draftId,data,0)).statusCode).toBe(200);
  const submit=()=>app.inject({method:'POST',url:'/api/v1/me/posts/'+postId+'/revisions',headers:{...headers(owner,key),'if-match':'"1"','x-draft-id':draftId,'x-draft-revision':'1'},payload:{type:data.type,title:data.title,body:data.body,version:data.version}});
  const revised=await submit();expect(revised.statusCode).toBe(201);expect(revised.json().data.revision).toBe(2);expect((await read(owner,draftId)).statusCode).toBe(404);
  const replay=await submit();expect(replay.statusCode).toBe(201);expect(replay.json().data.revision).toBe(2);
 });
});
