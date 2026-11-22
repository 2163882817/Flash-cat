import {afterAll,beforeAll,expect,it} from 'vitest';
import {randomBytes,randomUUID} from 'node:crypto';
import {createStoredSession} from '@lumi/database';
import {createAuthDatabase} from '../src/identity/auth-database.js';
import {createCredentialIssuer} from '../src/identity/credentials.js';
import {EmailAuthService} from '../src/identity/email-auth.js';
import {ProfileService} from '../src/profile/profile.service.js';
import {createApiApplication} from '../src/application.js';
import {AppModule} from '../src/app.module.js';
import type {AuthDatabase,AuthSettings} from '../src/identity/auth-types.js';

const settings:AuthSettings={channel:'smtp',namespace:'local',environment:'test',secureCookie:false,origins:['http://127.0.0.1:5173'],policy:{userAgreementVersion:'test-v1',privacyPolicyVersion:'test-v1',userAgreementUrl:'/terms',privacyPolicyUrl:'/privacy'},encryptionKey:randomBytes(32),lookupKey:randomBytes(32),credentialKey:randomBytes(32),otpKey:randomBytes(32),sourceKey:randomBytes(32),csrfKey:randomBytes(32)};
const issuer=createCredentialIssuer({namespace:'local',activeKeyId:'v1',keys:[{id:'v1',secret:settings.credentialKey}]});
let db:AuthDatabase,auth:EmailAuthService,app:Awaited<ReturnType<typeof createApiApplication>>;
beforeAll(async()=>{db=await createAuthDatabase({driver:'pglite',environment:'test'});auth=new EmailAuthService(db,{async send(){throw Error('unexpected mail');}},settings);app=await createApiApplication(AppModule.configure({channel:'smtp',environment:'test'},auth,new ProfileService(db,auth)));},30000);
afterAll(async()=>{await app?.close();});
async function account(nickname='营地冒险家',lifetimeSeconds=3600){
  const id=randomUUID();await db.query('INSERT INTO users(id) VALUES($1)',[id]);await db.query('INSERT INTO profiles(user_id,nickname) VALUES($1,$2)',[id,nickname]);
  const credential=issuer.issue('WEB_SESSION'),session=await createStoredSession(db,{userId:id,deviceId:randomUUID(),refreshHash:credential.storageHash(),lifetimeSeconds});
  return {id,raw:credential.reveal(),session,cookie:`lumi_session=${credential.reveal()}`};
}
const own=(cookie?:string,url='/api/v1/me/profile')=>app.inject({method:'GET',url,headers:cookie?{cookie}:{}});
const publicRead=(id:string)=>app.inject({method:'GET',url:'/api/v1/users/'+id});
it('系统初始资料可匿名读取，响应白名单且读取不创建会话或写Cookie',async()=>{
  const a=await account(),before=await db.query('SELECT id FROM sessions',[]),response=await publicRead(a.id);
  expect(response.statusCode).toBe(200);expect(response.headers['cache-control']).toContain('no-store');expect(response.headers['set-cookie']).toBeUndefined();
  expect(response.json().data).toEqual({userId:a.id,nickname:'营地冒险家',avatarMediaId:null,bio:'',interestIds:[],gameProfile:null});
  expect((await db.query('SELECT id FROM sessions',[])).rows).toEqual(before.rows);
});
it('本人读取当前资料与公开版本，匿名接口只返回公开快照',async()=>{
  const a=await account(),media=randomUUID(),interest=randomUUID();
  await db.query('UPDATE profiles SET nickname=$1,bio=$2,avatar_media_id=$3,interest_ids=$4 WHERE user_id=$5',['私密昵称','未审核的个人简介',media,[interest],a.id]);
  const privateResponse=await own(a.cookie);expect(privateResponse.statusCode).toBe(200);expect(privateResponse.headers['set-cookie']).toBeUndefined();expect(privateResponse.headers['cache-control']).toContain('no-store');
  expect(privateResponse.json().data).toEqual({userId:a.id,publishedProfile:{nickname:'营地冒险家',avatarMediaId:null,bio:'',interestIds:[]},pendingProfile:{nickname:'私密昵称',bio:'未审核的个人简介',avatarMediaId:media,interestIds:[interest]},gameProfile:null});
  const json=(await publicRead(a.id)).body;for(const secret of ['私密昵称','未审核的个人简介',media,interest,a.raw,a.session.id,'pendingProfile','refreshHash','email'])expect(json).not.toContain(secret);
});
it('查询参数不能指定他人的私有资料，公开读取不依赖访问者身份',async()=>{
  const a=await account(),b=await account('他人的私密资料');
  const response=await own(a.cookie,'/api/v1/me/profile?userId='+b.id);expect(response.json().data.userId).toBe(a.id);expect(response.body).not.toContain(b.id);
  expect((await app.inject({method:'GET',url:'/api/v1/users/'+a.id,headers:{cookie:b.cookie}})).json().data).toEqual((await publicRead(a.id)).json().data);
});
it('首次自定义且未公开的资料本人可见，匿名查询统一404',async()=>{
  const a=await account('尚未公开昵称');expect((await own(a.cookie)).json().data).toMatchObject({publishedProfile:null,pendingProfile:{nickname:'尚未公开昵称'}});
  const hidden=await publicRead(a.id),unknown=await publicRead(randomUUID()),invalid=await publicRead('invalid');
  expect(hidden.statusCode).toBe(404);expect(hidden.json()).toMatchObject({code:'NOT_FOUND',message:'内容不存在或不可用'});for(const response of [unknown,invalid]){expect(response.statusCode).toBe(404);expect(response.json().code).toBe(hidden.json().code);expect(response.json().message).toBe(hidden.json().message);}
});
it.each(['RESTRICTED','DELETION_PENDING','DELETED'])('%s账号无法公开或私下读取',async status=>{
  const a=await account();await db.query('UPDATE users SET status=$1 WHERE id=$2',[status,a.id]);expect((await own(a.cookie)).statusCode).toBe(401);expect((await publicRead(a.id)).statusCode).toBe(404);
});
it('软删除后不展示旧公开快照',async()=>{const a=await account();await db.query('UPDATE users SET deleted_at=CURRENT_TIMESTAMP WHERE id=$1',[a.id]);expect((await publicRead(a.id)).statusCode).toBe(404);expect((await own(a.cookie)).statusCode).toBe(401);});
it('缺失、伪造、重复与撤销Cookie无法读取本人资料',async()=>{
  const a=await account();for(const cookie of [undefined,'lumi_session=bad',a.cookie+'; '+a.cookie])expect((await own(cookie)).statusCode).toBe(401);
  await auth.logout(a.raw);expect((await own(a.cookie)).statusCode).toBe(401);
});
it('刷新已消费凭据无法读私有资料，新凭据保持可用',async()=>{
  const a=await account(),next=await auth.refresh({},a.raw);expect((await own(a.cookie)).statusCode).toBe(401);expect((await own('lumi_session='+next.credential.reveal())).statusCode).toBe(200);
});
it('不开放资料写接口，也不把私有社区资料复制到公开快照',async()=>{
  const a=await account();expect((await app.inject({method:'PATCH',url:'/api/v1/me/profile',headers:{cookie:a.cookie},payload:{nickname:'越权公开'}})).statusCode).toBe(404);
  expect((await publicRead(a.id)).json().data.nickname).toBe('营地冒险家');
});
it('过期凭据不能读私有资料，公开接口仍只展示公开值',async()=>{
  const a=await account('营地冒险家',1);await new Promise(resolve=>setTimeout(resolve,1100));expect((await own(a.cookie)).statusCode).toBe(401);expect((await publicRead(a.id)).statusCode).toBe(200);
});
it('本轮不读取游戏角色或UID，即使旧数据有公开标记也不会意外输出密文',async()=>{
  const a=await account();await db.query("INSERT INTO game_profiles(user_id,role_name,encrypted_uid,visibility,uid_visibility) VALUES($1,$2,$3,'PUBLIC','PUBLIC')",[a.id,'私有游戏角色','private-encrypted-uid']);
  for(const response of [await own(a.cookie),await publicRead(a.id)]){expect(response.json().data.gameProfile).toBeNull();expect(response.body).not.toContain('私有游戏角色');expect(response.body).not.toContain('private-encrypted-uid');}
});
