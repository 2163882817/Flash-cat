import {afterAll,beforeAll,describe,expect,it} from 'vitest';
import {createHash,randomBytes,randomUUID} from 'node:crypto';
import sharp from 'sharp';
import {createStoredSession} from '@lumi/database';
import {createAuthDatabase} from '../src/identity/auth-database.js';
import {createCredentialIssuer} from '../src/identity/credentials.js';
import {EmailAuthService} from '../src/identity/email-auth.js';
import {QuestionService} from '../src/questions/question.service.js';
import {QuestionMediaService} from '../src/media/question-media.service.js';
import {createApiApplication} from '../src/application.js';
import {AppModule} from '../src/app.module.js';
import type {AuthDatabase,AuthSettings} from '../src/identity/auth-types.js';

const settings:AuthSettings={channel:'smtp',namespace:'local',environment:'test',secureCookie:false,origins:['http://127.0.0.1:5173'],policy:{userAgreementVersion:'v1',privacyPolicyVersion:'v1',userAgreementUrl:'/terms',privacyPolicyUrl:'/privacy'},encryptionKey:randomBytes(32),lookupKey:randomBytes(32),credentialKey:randomBytes(32),otpKey:randomBytes(32),sourceKey:randomBytes(32),csrfKey:randomBytes(32)};
const issuer=createCredentialIssuer({namespace:'local',activeKeyId:'v1',keys:[{id:'v1',secret:settings.credentialKey}]});
const original={title:'怎么搭配阵容',body:'请问这个阵容应该如何搭配伙伴？',version:'版本未说明'};
let db:AuthDatabase,auth:EmailAuthService,app:Awaited<ReturnType<typeof createApiApplication>>,csrf:string;
beforeAll(async()=>{
  db=await createAuthDatabase({driver:'pglite',environment:'test'});
  auth=new EmailAuthService(db,{async send(){throw Error('unexpected mail');}},settings);
  app=await createApiApplication(AppModule.configure({channel:'smtp',environment:'test'},auth,undefined,undefined,new QuestionService(db,auth,settings.sourceKey,settings.namespace),new QuestionMediaService(db,auth)));
  csrf=(await app.inject({method:'GET',url:'/api/v1/auth/config'})).json().data.csrfToken;
},30000);
afterAll(async()=>{await app?.close();await db?.close();});
async function account(){
  const id=randomUUID();await db.query('INSERT INTO users(id) VALUES($1)',[id]);await db.query('INSERT INTO profiles(user_id,nickname) VALUES($1,$2)',[id,'营地冒险家']);
  const credential=issuer.issue('WEB_SESSION');await createStoredSession(db,{userId:id,deviceId:randomUUID(),refreshHash:credential.storageHash(),lifetimeSeconds:3600});
  return {id,cookie:`lumi_session=${credential.reveal()}`};
}
type Actor=Awaited<ReturnType<typeof account>>;
type Grant={mediaId:string;uploadToken:string;expiresAt:string};
const headers=(a:Actor,key=randomUUID())=>({origin:settings.origins[0],'x-csrf-token':csrf,cookie:a.cookie+'; lumi_csrf='+csrf,'idempotency-key':key,'x-expected-account':a.id});
const image=async(format:'jpeg'|'png'|'webp'='jpeg',withMetadata=false)=>{
  const pipeline=sharp({create:{width:32,height:24,channels:3,background:'#c0aadd'}});
  if(withMetadata)pipeline.withMetadata({exif:{IFD0:{Artist:'private-test-metadata'}}});
  return pipeline.toFormat(format).toBuffer();
};
function pngChunk(type:string,data:Buffer){
  const name=Buffer.from(type),length=Buffer.alloc(4);length.writeUInt32BE(data.length);
  let crc=0xffffffff;for(const byte of Buffer.concat([name,data])){crc^=byte;for(let i=0;i<8;i++)crc=(crc>>>1)^((crc&1)?0xedb88320:0);}
  const checksum=Buffer.alloc(4);checksum.writeUInt32BE((crc^0xffffffff)>>>0);return Buffer.concat([length,name,data,checksum]);
}
async function animatedPng(){
  const png=await image('png'),chunks:{type:string;data:Buffer}[]=[];
  for(let offset=8;offset<png.length;){const size=png.readUInt32BE(offset),type=png.toString('ascii',offset+4,offset+8);chunks.push({type,data:png.subarray(offset+8,offset+8+size)});offset+=size+12;}
  const ihdr=chunks.find(chunk=>chunk.type==='IHDR')!.data,idat=Buffer.concat(chunks.filter(chunk=>chunk.type==='IDAT').map(chunk=>chunk.data));
  const control=(seq:number)=>{const b=Buffer.alloc(26);b.writeUInt32BE(seq,0);b.writeUInt32BE(32,4);b.writeUInt32BE(24,8);b.writeUInt16BE(1,20);b.writeUInt16BE(10,22);return b;};
  const animation=Buffer.alloc(8);animation.writeUInt32BE(2);const second=Buffer.alloc(4);second.writeUInt32BE(2);
  return Buffer.concat([png.subarray(0,8),pngChunk('IHDR',ihdr),pngChunk('acTL',animation),pngChunk('fcTL',control(0)),pngChunk('IDAT',idat),pngChunk('fcTL',control(1)),pngChunk('fdAT',Buffer.concat([second,idat])),pngChunk('IEND',Buffer.alloc(0))]);
}
const createGrant=(a:Actor,bytes:Buffer,type='image/jpeg')=>app.inject({method:'POST',url:'/api/v1/question-images',headers:headers(a),payload:{purpose:'POST_IMAGE',contentType:type,sizeBytes:bytes.length}});
const put=(a:Actor,grant:Grant,bytes:Buffer,token=grant.uploadToken)=>app.inject({method:'PUT',url:`/api/v1/question-images/${grant.mediaId}/bytes`,headers:{...headers(a),'content-type':'application/octet-stream','x-upload-token':token},payload:bytes});
const complete=(a:Actor,id:string)=>app.inject({method:'POST',url:`/api/v1/question-images/${id}/complete`,headers:headers(a),payload:{}});
const state=(a:Actor,id:string)=>app.inject({method:'GET',url:`/api/v1/question-images/${id}`,headers:{cookie:a.cookie,'x-expected-account':a.id}});
const preview=(a:Actor,id:string)=>app.inject({method:'GET',url:`/api/v1/question-images/${id}/preview`,headers:{cookie:a.cookie,'x-expected-account':a.id}});
const create=(a:Actor,mediaId:string,key=randomUUID())=>app.inject({method:'POST',url:'/api/v1/questions',headers:headers(a,key),payload:{...original,mediaId}});
async function checked(a:Actor,bytes:Buffer,type='image/jpeg'){
  const g=await createGrant(a,bytes,type);expect(g.statusCode).toBe(201);const grant=g.json().data as Grant;
  expect((await put(a,grant,bytes)).statusCode).toBe(200);
  const completed=await complete(a,grant.mediaId);expect(completed.statusCode).toBe(201);expect(completed.json().data).toMatchObject({status:'PROCESSING',technicalChecked:true});return grant;
}

describe('提问图片私有上传',()=>{
  it('申请凭证要求登录、Origin、CSRF、原账号及合法参数；期限10分钟',async()=>{
    const a=await account(),b=await account(),bytes=await image(),payload={purpose:'POST_IMAGE',contentType:'image/jpeg',sizeBytes:bytes.length};
    const grant=await createGrant(a,bytes);expect(grant.statusCode).toBe(201);
    const data=grant.json().data as Grant;expect(Date.parse(data.expiresAt)-Date.now()).toBeGreaterThan(590000);expect(Date.parse(data.expiresAt)-Date.now()).toBeLessThanOrEqual(600000);
    expect((await app.inject({method:'POST',url:'/api/v1/question-images',payload})).statusCode).toBe(403);
    expect((await app.inject({method:'POST',url:'/api/v1/question-images',headers:{...headers(a),origin:'https://evil.invalid'},payload})).statusCode).toBe(403);
    expect((await app.inject({method:'POST',url:'/api/v1/question-images',headers:{...headers(a),cookie:b.cookie+'; lumi_csrf='+csrf},payload})).statusCode).toBe(412);
    for(const bad of [{...payload,purpose:'AVATAR'},{...payload,contentType:'image/svg+xml'},{...payload,sizeBytes:0},{...payload,sizeBytes:10485761},{...payload,ownerId:a.id}])expect((await app.inject({method:'POST',url:'/api/v1/question-images',headers:headers(a),payload:bad})).statusCode).toBe(400);
  });
  it('每个账号最多保留20个未关联上传记录',async()=>{
    const a=await account(),bytes=await image();
    for(let i=0;i<20;i++)expect((await createGrant(a,bytes)).statusCode).toBe(201);
    expect((await createGrant(a,bytes)).statusCode).toBe(429);
  });
  it('上传绑定本人、凭证和长度；同字节重放幂等且不能覆盖',async()=>{
    const a=await account(),b=await account(),bytes=await image(),g=(await createGrant(a,bytes)).json().data as Grant;
    expect((await put(b,g,bytes)).statusCode).toBe(404);
    expect((await put(a,g,bytes,'0'.repeat(64))).statusCode).toBe(403);
    expect((await put(a,g,bytes.subarray(1))).statusCode).toBe(422);
    expect((await put(a,g,bytes)).statusCode).toBe(200);
    expect((await put(a,g,bytes)).statusCode).toBe(200);
    const modified=Buffer.from(bytes);modified[modified.length-1]^=1;
    expect((await put(a,g,modified)).statusCode).toBe(409);
    expect((await db.query('SELECT encode(source_bytes,\'hex\') AS data FROM question_images WHERE id=$1',[g.mediaId])).rows[0]).toMatchObject({data:bytes.toString('hex')});
  });
  it('真实原始图超过16 KiB仍能上传，超过10 MiB及其他大JSON被拒绝',async()=>{
    const a=await account();
    const bytes=await sharp(randomBytes(128*128*3),{raw:{width:128,height:128,channels:3}}).png().toBuffer();
    expect(bytes.length).toBeGreaterThan(16*1024);
    const g=(await createGrant(a,bytes,'image/png')).json().data as Grant;
    expect((await put(a,g,bytes)).statusCode).toBe(200);
    expect((await complete(a,g.mediaId)).json().data).toMatchObject({status:'PROCESSING',technicalChecked:true});
    expect((await put(a,g,Buffer.alloc(10*1024*1024+1))).statusCode).toBe(413);
    expect((await app.inject({method:'POST',url:'/api/v1/question-images',headers:headers(a),payload:{purpose:'POST_IMAGE',contentType:'image/png',sizeBytes:1,extra:'x'.repeat(17*1024)}})).statusCode).toBe(413);
  },30000);
  it('真实子进程支持JPEG、PNG、WebP；产物只保留安全衍生图、不带EXIF',async()=>{
    const a=await account();
    for(const type of ['jpeg','png','webp'] as const){
      const bytes=await image(type,true),grant=await checked(a,bytes,'image/'+type);
      const row=(await db.query('SELECT source_bytes,display_bytes,thumbnail_bytes FROM question_images WHERE id=$1',[grant.mediaId])).rows[0] as {source_bytes:Uint8Array|null;display_bytes:Uint8Array;thumbnail_bytes:Uint8Array};
      expect(row.source_bytes).toBeNull();
      for(const part of [row.display_bytes,row.thumbnail_bytes]){const meta=await sharp(Buffer.from(part)).metadata();expect(meta.format).toBe('webp');expect(meta.exif).toBeUndefined();expect(meta.xmp).toBeUndefined();}
      const p=await preview(a,grant.mediaId);expect(p.statusCode).toBe(200);expect(p.headers['cache-control']).toBe('private, no-store');expect(p.headers['content-type']).toContain('image/webp');
      expect((await complete(a,grant.mediaId)).json().data).toMatchObject({status:'PROCESSING',technicalChecked:true});
    }
  },60000);
  it('真实解码拒绝伪造格式、损坏文件、SVG和GIF，并禁止预览',async()=>{
    const a=await account();
    const samples=[{bytes:await image('png'),type:'image/jpeg'},{bytes:Buffer.from('not an image'),type:'image/jpeg'},{bytes:Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"/>'),type:'image/png'},{bytes:Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7','base64'),type:'image/png'}];
    for(const sample of samples){const g=(await createGrant(a,sample.bytes,sample.type)).json().data as Grant;expect((await put(a,g,sample.bytes)).statusCode).toBe(200);const r=await complete(a,g.mediaId);expect(r.statusCode).toBe(201);expect(r.json().data).toMatchObject({status:'REJECTED',technicalChecked:false});expect((await preview(a,g.mediaId)).statusCode).toBe(404);expect((await create(a,g.mediaId)).statusCode).toBe(422);}
  },60000);
  it('超过4000万像素的真实图片被拒绝',async()=>{
    const a=await account(),bytes=await sharp({create:{width:8000,height:5001,channels:3,background:'#ffffff'}}).png().toBuffer();
    const g=(await createGrant(a,bytes,'image/png')).json().data as Grant;expect((await put(a,g,bytes)).statusCode).toBe(200);
    expect((await complete(a,g.mediaId)).json().data).toMatchObject({status:'REJECTED',technicalChecked:false});
  },60000);
  it('真实双帧 APNG 不可作为静态 PNG 上传',async()=>{
    const a=await account(),bytes=await animatedPng();
    const grant=(await createGrant(a,bytes,'image/png')).json().data as Grant;
    expect((await put(a,grant,bytes)).statusCode).toBe(200);
    const completed=await complete(a,grant.mediaId);
    expect(completed.json().data).toMatchObject({status:'REJECTED',technicalChecked:false});
    expect((await preview(a,grant.mediaId)).statusCode).toBe(404);
  },30000);
  it('图片与帖子事务关联、提交重放及访问权限',async()=>{
    const a=await account(),b=await account(),bytes=await image(),g=await checked(a,bytes),key=randomUUID();
    expect((await state(b,g.mediaId)).statusCode).toBe(404);expect((await preview(b,g.mediaId)).statusCode).toBe(404);
    expect((await app.inject({method:'GET',url:`/api/v1/question-images/${g.mediaId}`,headers:{cookie:a.cookie}})).statusCode).toBe(400);
    expect((await app.inject({method:'GET',url:`/api/v1/question-images/${g.mediaId}`,headers:{'x-expected-account':a.id}})).statusCode).toBe(401);
    expect((await create(b,g.mediaId)).statusCode).toBe(422);
    const submitted=await create(a,g.mediaId,key);expect(submitted.statusCode).toBe(201);const post=submitted.json().data;expect(post.mediaId).toBe(g.mediaId);
    expect((await create(a,g.mediaId,key)).json().data.id).toBe(post.id);
    expect((await create(a,g.mediaId)).statusCode).toBe(422);
    expect((await db.query('SELECT id FROM posts WHERE author_id=$1',[a.id])).rows).toHaveLength(1);
    await db.query("UPDATE posts SET status='HIDDEN' WHERE id=$1",[post.id]);
    expect((await state(a,g.mediaId)).statusCode).toBe(404);expect((await preview(a,g.mediaId)).statusCode).toBe(404);expect((await create(a,g.mediaId,key)).statusCode).toBe(404);
  },60000);
  it('未上传图片不能附加，失败事务不遗留帖子',async()=>{
    const a=await account(),g=(await createGrant(a,await image())).json().data as Grant;
    expect((await create(a,g.mediaId)).statusCode).toBe(422);
    expect((await db.query('SELECT id FROM posts WHERE author_id=$1',[a.id])).rows).toHaveLength(0);
    expect((await db.query('SELECT post_id FROM question_images WHERE id=$1',[g.mediaId])).rows[0]).toMatchObject({post_id:null});
  });
  it('账号停用后原会话无法查看图片',async()=>{
    const a=await account(),g=await checked(a,await image());
    await db.query("UPDATE users SET status='DELETION_PENDING' WHERE id=$1",[a.id]);
    expect((await state(a,g.mediaId)).statusCode).toBe(401);expect((await preview(a,g.mediaId)).statusCode).toBe(401);
  },30000);
  it('解码器异常时保留隔离源图并标记失败，可重试',async()=>{
    const a=await account(),bytes=await image(),g=(await createGrant(a,bytes)).json().data as Grant;expect((await put(a,g,bytes)).statusCode).toBe(200);
    const broken=new QuestionMediaService(db,auth,async()=>{throw Error('offline');});
    const first=await broken.complete(a.cookie,a.id,g.mediaId);expect(first).toMatchObject({status:'FAILED',technicalChecked:false});
    expect((await db.query('SELECT octet_length(source_bytes) AS size FROM question_images WHERE id=$1',[g.mediaId])).rows[0]).toMatchObject({size:bytes.length});
    expect((await complete(a,g.mediaId)).json().data).toMatchObject({status:'PROCESSING',technicalChecked:true});
  },30000);
  it('数据库拒绝跨账号直接关联、关联后删除、缺少技术字段的残缺记录',async()=>{
    const a=await account(),b=await account(),g=await checked(a,await image());
    const post=(await create(a,g.mediaId)).json().data.id;
    await expect(db.query('DELETE FROM question_images WHERE id=$1',[g.mediaId])).rejects.toThrow();
    await expect(db.query('UPDATE question_images SET post_id=NULL WHERE id=$1',[g.mediaId])).rejects.toThrow();
    const common=`INSERT INTO question_images(owner_id,purpose,declared_type,declared_bytes,token_hash,status,display_bytes,thumbnail_bytes,width,height,actual_type,post_id)
      VALUES($1,'POST_IMAGE','image/png',1,$2,'PROCESSING',$3,$3,$4,$5,$6,$7)`;
    for(const fields of [[null,1,'image/png'],[1,null,'image/png'],[1,1,null]]){
      await expect(db.query(common,[a.id,'a'.repeat(64),Buffer.from([1]),...fields,null])).rejects.toThrow();
    }
    await expect(db.query(common,[b.id,'a'.repeat(64),Buffer.from([1]),1,1,'image/png',post])).rejects.toThrow();
    expect((await db.query('SELECT id FROM question_images WHERE post_id=$1',[post])).rows).toHaveLength(1);
  },30000);
  it('上传凭证过期不可用，24小时未关联对象不可读且清理，已关联对象保留',async()=>{
    const a=await account(),bytes=await image(),token='a'.repeat(64),tokenHash=createHash('sha256').update(token).digest('hex'),old=randomUUID(),expiredGrant=randomUUID();
    await db.query(`INSERT INTO question_images(id,owner_id,purpose,declared_type,declared_bytes,token_hash,created_at,expires_at,cleanup_at)
      VALUES($1,$2,'POST_IMAGE','image/jpeg',$3,$4,clock_timestamp()-interval '25 hours',clock_timestamp()-interval '24 hours 50 minutes',clock_timestamp()-interval '1 hour'),
      ($5,$2,'POST_IMAGE','image/jpeg',$3,$4,clock_timestamp()-interval '11 minutes',clock_timestamp()-interval '1 minute',clock_timestamp()+interval '23 hours')`,[old,a.id,bytes.length,tokenHash,expiredGrant]);
    expect((await state(a,old)).statusCode).toBe(404);
    expect((await put(a,{mediaId:expiredGrant,uploadToken:token,expiresAt:''},bytes)).statusCode).toBe(409);
    const created=await app.inject({method:'POST',url:'/api/v1/questions',headers:headers(a),payload:original}),post=created.json().data.id,attached=randomUUID();
    await db.query(`INSERT INTO question_images(id,owner_id,purpose,declared_type,declared_bytes,token_hash,status,display_bytes,thumbnail_bytes,width,height,actual_type,created_at,expires_at,cleanup_at,post_id)
      VALUES($1,$2,'POST_IMAGE','image/jpeg',1,$3,'PROCESSING',$4,$4,1,1,'image/jpeg',clock_timestamp()-interval '25 hours',clock_timestamp()-interval '24 hours 50 minutes',clock_timestamp()-interval '1 hour',$5)`,[attached,a.id,tokenHash,Buffer.from([1]),post]);
    const service=new QuestionMediaService(db,auth);await service.cleanup();
    expect((await db.query('SELECT id FROM question_images WHERE id=$1',[old])).rows).toHaveLength(0);
    expect((await db.query('SELECT id FROM question_images WHERE id=$1',[attached])).rows).toHaveLength(1);
    expect((await state(a,attached)).statusCode).toBe(200);
  });
  it('并发处理返回429，完成后可重试；账号停用期间处理结果不能回写',async()=>{
    const a=await account(),bytes=await image(),g=(await createGrant(a,bytes)).json().data as Grant;expect((await put(a,g,bytes)).statusCode).toBe(200);
    let resume!:()=>void,started!:()=>void;
    const entered=new Promise<void>(resolve=>{started=resolve;}),wait=new Promise<void>(resolve=>{resume=resolve;});
    const delayed=new QuestionMediaService(db,auth,async()=>{started();await wait;return {contentType:'image/jpeg',width:1,height:1,display:Buffer.from([1]),thumbnail:Buffer.from([1])};});
    const first=delayed.complete(a.cookie,a.id,g.mediaId);await entered;
    await expect(delayed.complete(a.cookie,a.id,g.mediaId)).rejects.toMatchObject({status:429});
    await db.query("UPDATE users SET status='DELETION_PENDING' WHERE id=$1",[a.id]);resume();
    await expect(first).rejects.toMatchObject({status:401});
    expect((await db.query('SELECT status,display_bytes FROM question_images WHERE id=$1',[g.mediaId])).rows[0]).toMatchObject({status:'PROCESSING',display_bytes:null});
    await db.query("UPDATE users SET status='ACTIVE' WHERE id=$1",[a.id]);
    await expect(delayed.complete(a.cookie,a.id,g.mediaId)).rejects.toMatchObject({status:401});
    const fresh=issuer.issue('WEB_SESSION');
    await createStoredSession(db,{userId:a.id,deviceId:randomUUID(),refreshHash:fresh.storageHash(),lifetimeSeconds:3600});
    expect(await delayed.complete(`lumi_session=${fresh.reveal()}`,a.id,g.mediaId)).toMatchObject({status:'PROCESSING',technicalChecked:true});
  },30000);
});
