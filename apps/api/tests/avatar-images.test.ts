import {afterAll,beforeAll,expect,it} from 'vitest';
import {randomBytes,randomUUID} from 'node:crypto';
import sharp from 'sharp';
import {createStoredSession,recordRoleGrant} from '@lumi/database';
import {createAuthDatabase} from '../src/identity/auth-database.js';
import {createCredentialIssuer} from '../src/identity/credentials.js';
import {EmailAuthService} from '../src/identity/email-auth.js';
import {ProfileService} from '../src/profile/profile.service.js';
import {AvatarMediaService} from '../src/media/avatar-media.service.js';
import {AdminAuthService,provisionAdmin} from '../src/admin/admin-service.js';
import {AdminProfileReviewService} from '../src/admin/admin-profile-review.js';
import {AdminModule} from '../src/admin/admin-module.js';
import {AppModule} from '../src/app.module.js';
import {createApiApplication} from '../src/application.js';
import type {AuthDatabase,AuthSettings} from '../src/identity/auth-types.js';
import type {AdminSettings} from '../src/admin/admin-config.js';

const settings:AuthSettings={channel:'smtp',namespace:'local',environment:'test',secureCookie:false,origins:['http://127.0.0.1:5173'],policy:{userAgreementVersion:'v1',privacyPolicyVersion:'v1',userAgreementUrl:'/terms',privacyPolicyUrl:'/privacy'},encryptionKey:randomBytes(32),lookupKey:randomBytes(32),credentialKey:randomBytes(32),otpKey:randomBytes(32),sourceKey:randomBytes(32),csrfKey:randomBytes(32)};
const adminSettings:AdminSettings={enabled:true,origin:'http://127.0.0.1:5174',namespace:'local',secureCookie:false,sessionKey:randomBytes(32),signingKey:randomBytes(32)};
const issuer=createCredentialIssuer({namespace:'local',activeKeyId:'v1',keys:[{id:'v1',secret:settings.credentialKey}]}),password='IsolatedReview#2026pass';
let db:AuthDatabase,app:Awaited<ReturnType<typeof createApiApplication>>,adminApp:typeof app,csrf:string,adminCsrf:string;

beforeAll(async()=>{
 db=await createAuthDatabase({driver:'pglite',environment:'test'});
 const auth=new EmailAuthService(db,{async send(){throw Error('external mail forbidden');}},settings);
 const profile=new ProfileService(db,auth),media=new AvatarMediaService(db,auth);
 app=await createApiApplication(AppModule.configure({channel:'smtp',environment:'test'},auth,profile,undefined,undefined,undefined,undefined,undefined,undefined,undefined,undefined,undefined,undefined,undefined,undefined,undefined,undefined,undefined,media));
 const admin=new AdminAuthService(db,adminSettings);
 adminApp=await createApiApplication(AdminModule.configure(admin,new AdminProfileReviewService(db,admin)),undefined,'api/admin/v1');
 csrf=(await app.inject({method:'GET',url:'/api/v1/auth/config'})).json().data.csrfToken;
 adminCsrf=(await adminApp.inject({method:'GET',url:'/api/admin/v1/auth/config'})).json().data.csrfToken;
},30000);
afterAll(async()=>{await adminApp?.close();await app?.close();});
async function account(){
 const id=randomUUID();await db.query('INSERT INTO users(id) VALUES($1)',[id]);await db.query('INSERT INTO profiles(user_id,nickname) VALUES($1,$2)',[id,'营地冒险家']);
 const credential=issuer.issue('WEB_SESSION');await createStoredSession(db,{userId:id,deviceId:randomUUID(),refreshHash:credential.storageHash(),lifetimeSeconds:3600});
 return {id,cookie:'lumi_session='+credential.reveal()};
}
type Actor=Awaited<ReturnType<typeof account>>;
const headers=(a:Actor)=>({origin:settings.origins[0],'x-csrf-token':csrf,cookie:a.cookie+'; lumi_csrf='+csrf,'x-expected-account':a.id});
let serial=0;
async function reviewer(role:'DATA_EDITOR'|'BOARD_MODERATOR'='DATA_EDITOR'){
 const user=await account(),loginName='avatar-reviewer-'+(++serial),boardId=role==='BOARD_MODERATOR'?randomUUID():null;
 if(boardId)await db.query('INSERT INTO boards(id,slug,name) VALUES($1,$2,$3)',[boardId,'avatar-'+boardId.slice(0,8),'头像测试板块']);
 await recordRoleGrant(db,{userId:user.id,grantedById:user.id,roleCode:role,scope:boardId?'BOARD':'GLOBAL',boardId,grantReason:'隔离测试'});
 await provisionAdmin(db,{userId:user.id,loginName,password,reason:'隔离测试'});
 const res=await adminApp.inject({method:'POST',url:'/api/admin/v1/auth/login',headers:{origin:adminSettings.origin,'x-csrf-token':adminCsrf,cookie:'lumi_admin_csrf='+adminCsrf},payload:{loginName,password}});
 expect(res.statusCode).toBe(200);
 const raw=res.headers['set-cookie'],cookies=Array.isArray(raw)?raw:[String(raw)];
 return {loginName,cookie:cookies.find(value=>value.startsWith('lumi_admin_session='))!.split(';')[0]};
}
type Reviewer=Awaited<ReturnType<typeof reviewer>>;
const adminHeaders=(a:Reviewer)=>({origin:adminSettings.origin,'x-csrf-token':adminCsrf,cookie:a.cookie+'; lumi_admin_csrf='+adminCsrf,'x-expected-admin':a.loginName});
type Grant={mediaId:string;uploadToken:string};
const bytes=()=>sharp({create:{width:16,height:12,channels:3,background:'#bcabcc'}}).png().toBuffer();
const grant=(a:Actor,b:Buffer,over:Record<string,unknown>={})=>app.inject({method:'POST',url:'/api/v1/avatar-images',headers:headers(a),payload:{purpose:'PROFILE_AVATAR',contentType:'image/png',sizeBytes:b.length,...over}});
const putBytes=(a:Actor,g:Grant,b:Buffer)=>app.inject({method:'PUT',url:`/api/v1/avatar-images/${g.mediaId}/bytes`,headers:{...headers(a),'content-type':'application/octet-stream','x-upload-token':g.uploadToken},payload:b});
const complete=(a:Actor,id:string)=>app.inject({method:'POST',url:`/api/v1/avatar-images/${id}/complete`,headers:headers(a),payload:{}});
const preview=(a:Actor,id:string)=>app.inject({method:'GET',url:`/api/v1/avatar-images/${id}/preview`,headers:{cookie:a.cookie,'x-expected-account':a.id}});
async function upload(a:Actor,b:Buffer){const response=await grant(a,b);expect(response.statusCode).toBe(201);const g=response.json().data as Grant;expect((await putBytes(a,g,b)).statusCode).toBe(200);const finished=await complete(a,g.mediaId);expect(finished.statusCode).toBe(201);expect(finished.json().data.technicalChecked).toBe(true);return g;}
const update=(a:Actor,payload:Record<string,unknown>)=>app.inject({method:'PUT',url:'/api/v1/me/profile',headers:headers(a),payload});
const own=(a:Actor)=>app.inject({method:'GET',url:'/api/v1/me/profile',headers:{cookie:a.cookie}});
const publicProfile=(id:string)=>app.inject({method:'GET',url:'/api/v1/users/'+id});
const pendingId=async(userId:string)=>((await db.query("SELECT id FROM profile_revisions WHERE user_id=$1 AND status='PENDING_REVIEW'",[userId])).rows[0] as {id:string}).id;
const decide=(a:Reviewer,id:string,action:'approve'|'reject',payload:Record<string,unknown>={})=>adminApp.inject({method:'POST',url:`/api/admin/v1/profile-reviews/${id}/${action}`,headers:adminHeaders(a),payload});

it('头像上传限制格式、大小、账号及一次性上传令牌',async()=>{
 const a=await account(),other=await account(),png=await bytes();
 for(const bad of [{purpose:'COMMENT_IMAGE'},{contentType:'image/svg+xml'},{sizeBytes:0},{sizeBytes:10485761}])expect((await grant(a,png,bad)).statusCode).toBe(400);
 const g=(await grant(a,png)).json().data as Grant;
 expect((await putBytes(other,g,png)).statusCode).toBeGreaterThanOrEqual(400);
 expect((await putBytes(a,{...g,uploadToken:'0'.repeat(64)},png)).statusCode).toBe(403);
 expect((await preview(other,g.mediaId)).statusCode).toBeGreaterThanOrEqual(400);
 expect((await update(a,{nickname:'营地冒险家',bio:'',avatarMediaId:g.mediaId})).statusCode).toBeGreaterThanOrEqual(400);
 expect((await putBytes(a,g,png)).statusCode).toBe(200);
 expect((await complete(a,g.mediaId)).json().data.technicalChecked).toBe(true);
 expect((await preview(a,g.mediaId)).statusCode).toBe(200);
 expect((await preview(other,g.mediaId)).statusCode).toBeGreaterThanOrEqual(400);
 expect((await update(other,{nickname:'营地冒险家',bio:'',avatarMediaId:g.mediaId})).statusCode).toBeGreaterThanOrEqual(400);
});

it('伪装格式和损坏图片不得进入可提交状态',async()=>{
 const a=await account(),bad=Buffer.from('this is not a PNG');
 const g=(await grant(a,bad)).json().data as Grant;expect((await putBytes(a,g,bad)).statusCode).toBe(200);
 const completed=await complete(a,g.mediaId);expect(completed.json().data).toMatchObject({status:'REJECTED',technicalChecked:false});
 expect((await preview(a,g.mediaId)).statusCode).toBe(404);
 expect((await update(a,{nickname:'营地冒险家',bio:'',avatarMediaId:g.mediaId})).statusCode).toBeGreaterThanOrEqual(400);
});


const publicImage=(owner:string,id:string)=>app.inject({method:'GET',url:`/api/v1/users/${owner}/avatar/${id}`});
const adminImage=(id:string,variant:string,a?:Reviewer)=>adminApp.inject({method:'GET',url:`/api/admin/v1/profile-reviews/${id}/avatar/${variant}`,...a?{headers:adminHeaders(a)}:{}});

it('头像提交和昵称修订同审，待审头像仅本人和授权审核者可读',async()=>{
 const a=await account(),other=await account(),editor=await reviewer(),moderator=await reviewer('BOARD_MODERATOR'),g=await upload(a,await bytes());
 const first=await update(a,{nickname:'营地冒险家',bio:'',avatarMediaId:g.mediaId});
 expect(first.statusCode).toBe(200);expect(first.json().data.publishedProfile.avatarMediaId).toBeNull();
 expect(first.json().data.pendingProfile.avatarMediaId).toBe(g.mediaId);
 const id=await pendingId(a.id);
 expect((await publicProfile(a.id)).json().data.avatarMediaId).toBeNull();
 expect((await publicImage(a.id,g.mediaId)).statusCode).toBe(404);
 expect((await publicImage(other.id,g.mediaId)).statusCode).toBe(404);
 expect((await preview(a,g.mediaId)).statusCode).toBe(200);
 expect((await preview(other,g.mediaId)).statusCode).toBeGreaterThanOrEqual(400);
 expect((await adminImage(id,'submitted')).statusCode).toBe(401);
 expect((await adminImage(id,'submitted',moderator)).statusCode).toBe(403);
 const adminPreview=await adminImage(id,'submitted',editor);expect(adminPreview.statusCode).toBe(200);expect(adminPreview.headers['content-type']).toContain('image/webp');
 expect((await adminImage(id,'public',editor)).statusCode).toBe(404);
 expect((await update(a,{nickname:'营地冒险家',bio:'',avatarMediaId:g.mediaId})).statusCode).toBe(200);
 expect((await db.query('SELECT id FROM profile_revisions WHERE user_id=$1',[a.id])).rows).toHaveLength(1);
 const combined=await update(a,{nickname:'审核中的昵称',bio:'与头像共同审核'});expect(combined.statusCode).toBe(200);
 expect(combined.json().data.pendingProfile).toMatchObject({nickname:'审核中的昵称',avatarMediaId:g.mediaId});
 const next=await pendingId(a.id);expect(next).not.toBe(id);expect((await adminImage(id,'submitted',editor)).statusCode).toBe(404);
 expect((await decide(editor,next,'approve')).statusCode).toBe(200);
 expect((await own(a)).json().data.pendingProfile).toBeNull();expect((await publicProfile(a.id)).json().data).toMatchObject({nickname:'审核中的昵称',avatarMediaId:g.mediaId});
 const shown=await publicImage(a.id,g.mediaId);expect(shown.statusCode).toBe(200);expect(shown.headers['content-type']).toContain('image/webp');expect(shown.headers['cache-control']).toContain('no-store');expect(shown.headers['set-cookie']).toBeUndefined();
},30000);

it('更换和恢复默认头像均先审后展示，驳回不改旧公开头像',async()=>{
 const a=await account(),editor=await reviewer(),first=await upload(a,await bytes());
 expect((await update(a,{nickname:'营地冒险家',bio:'',avatarMediaId:first.mediaId})).statusCode).toBe(200);
 expect((await decide(editor,await pendingId(a.id),'approve')).statusCode).toBe(200);
 const next=await upload(a,await bytes());expect((await update(a,{nickname:'营地冒险家',bio:'',avatarMediaId:next.mediaId})).statusCode).toBe(200);
 let revision=await pendingId(a.id);
 expect((await publicImage(a.id,first.mediaId)).statusCode).toBe(200);
 expect((await publicImage(a.id,next.mediaId)).statusCode).toBe(404);
 expect((await adminImage(revision,'public',editor)).statusCode).toBe(200);
 expect((await adminImage(revision,'submitted',editor)).statusCode).toBe(200);
 expect((await decide(editor,revision,'reject',{reason:'请更换头像'})).statusCode).toBe(200);
 expect((await publicImage(a.id,first.mediaId)).statusCode).toBe(200);
 expect((await adminImage(revision,'submitted',editor)).statusCode).toBe(404);
 expect((await preview(a,next.mediaId)).statusCode).toBe(200);
 expect((await update(a,{nickname:'营地冒险家',bio:'',avatarMediaId:next.mediaId})).statusCode).toBe(200);
 revision=await pendingId(a.id);expect((await decide(editor,revision,'approve')).statusCode).toBe(200);
 expect((await publicImage(a.id,first.mediaId)).statusCode).toBe(404);
 expect((await publicImage(a.id,next.mediaId)).statusCode).toBe(200);
 expect((await update(a,{nickname:'营地冒险家',bio:'',avatarMediaId:null})).statusCode).toBe(200);
 expect((await publicImage(a.id,next.mediaId)).statusCode).toBe(200);
 revision=await pendingId(a.id);expect((await decide(editor,revision,'approve')).statusCode).toBe(200);
 expect((await publicProfile(a.id)).json().data.avatarMediaId).toBeNull();expect((await publicImage(a.id,next.mediaId)).statusCode).toBe(404);
},30000);

it('账号停用后公开头像地址即时拒读',async()=>{
 const a=await account(),editor=await reviewer(),g=await upload(a,await bytes());
 expect((await update(a,{nickname:'营地冒险家',bio:'',avatarMediaId:g.mediaId})).statusCode).toBe(200);
 expect((await decide(editor,await pendingId(a.id),'approve')).statusCode).toBe(200);
 expect((await publicImage(a.id,g.mediaId)).statusCode).toBe(200);
 await db.query("UPDATE users SET status='DELETION_PENDING' WHERE id=$1",[a.id]);
 expect((await publicImage(a.id,g.mediaId)).statusCode).toBe(404);
 expect((await preview(a,g.mediaId)).statusCode).toBe(401);
},30000);


it('上传入口强制当前账号和来源，重复上传只接受相同字节',async()=>{
 const a=await account(),other=await account(),png=await bytes();
 const payload={purpose:'PROFILE_AVATAR',contentType:'image/png',sizeBytes:png.length};
 const endpoint='/api/v1/avatar-images';
 expect((await app.inject({method:'POST',url:endpoint,payload})).statusCode).toBe(403);
 expect((await app.inject({method:'POST',url:endpoint,headers:{...headers(a),origin:'https://untrusted.example'},payload})).statusCode).toBe(403);
 expect((await app.inject({method:'POST',url:endpoint,headers:{...headers(a),'x-expected-account':other.id},payload})).statusCode).toBe(412);
 expect((await app.inject({method:'POST',url:endpoint,headers:{...headers(a),cookie:'lumi_csrf='+csrf},payload})).statusCode).toBe(401);
 const g=(await grant(a,png)).json().data as Grant;
 expect((await putBytes(a,g,png)).statusCode).toBe(200);
 expect((await putBytes(a,g,png)).statusCode).toBe(200);
 const altered=Buffer.from(png);altered[altered.length-1]^=1;
 expect((await putBytes(a,g,altered)).statusCode).toBe(409);
 const one=await complete(a,g.mediaId),two=await complete(a,g.mediaId);
 expect(one.json().data).toEqual(two.json().data);
},30000);

it('声明类型与实际解码类型必须一致，图像校验结果不可改写',async()=>{
 const a=await account(),png=await bytes();
 const mismatched=(await grant(a,png,{contentType:'image/jpeg'})).json().data as Grant;
 expect((await putBytes(a,mismatched,png)).statusCode).toBe(200);
 expect((await complete(a,mismatched.mediaId)).json().data).toMatchObject({status:'REJECTED',technicalChecked:false});
 expect((await update(a,{nickname:'营地冒险家',bio:'',avatarMediaId:mismatched.mediaId})).statusCode).toBe(400);
 const good=await upload(a,png);
 await expect(db.query("UPDATE avatar_images SET thumbnail_bytes=$2 WHERE id=$1",[good.mediaId,Buffer.from('altered')])).rejects.toThrow();
 await expect(db.query('UPDATE avatar_images SET owner_id=$2 WHERE id=$1',[good.mediaId,randomUUID()])).rejects.toThrow();
},30000);
