import {afterAll,beforeAll,expect,it} from 'vitest';
import {randomBytes,randomUUID} from 'node:crypto';
import {createStoredSession} from '@lumi/database';
import {createAuthDatabase} from '../src/identity/auth-database.js';
import {createCredentialIssuer} from '../src/identity/credentials.js';
import {EmailAuthService} from '../src/identity/email-auth.js';
import {createApiApplication} from '../src/application.js';
import {AppModule} from '../src/app.module.js';
import type {AuthDatabase,AuthSettings} from '../src/identity/auth-types.js';

const settings:AuthSettings={channel:'smtp',namespace:'local',environment:'test',secureCookie:true,origins:['https://camp.example'],
  policy:{userAgreementVersion:'test-v1',privacyPolicyVersion:'test-v1',userAgreementUrl:'/terms',privacyPolicyUrl:'/privacy'},
  encryptionKey:randomBytes(32),lookupKey:randomBytes(32),credentialKey:randomBytes(32),otpKey:randomBytes(32),sourceKey:randomBytes(32),csrfKey:randomBytes(32)};
const issuer=createCredentialIssuer({namespace:'local',activeKeyId:'v1',keys:[{id:'v1',secret:settings.credentialKey}]});
let db:AuthDatabase,service:EmailAuthService,app:Awaited<ReturnType<typeof createApiApplication>>;
beforeAll(async()=>{
  db=await createAuthDatabase({driver:'pglite',environment:'test'});
  service=new EmailAuthService(db,{async send(){throw Error('unexpected email');}},settings);
  app=await createApiApplication(AppModule.configure({channel:'smtp',environment:'test'},service));
},30000);
afterAll(async()=>{await app?.close();});
async function issued(seconds=3600,userId?:string){
  const id=userId??randomUUID();
  if(!userId){await db.query('INSERT INTO users(id) VALUES($1)',[id]);await db.query('INSERT INTO profiles(user_id,nickname) VALUES($1,$2)',[id,'刷新测试用户']);}
  const credential=issuer.issue('WEB_SESSION');
  const session=await createStoredSession(db,{userId:id,deviceId:randomUUID(),refreshHash:credential.storageHash(),lifetimeSeconds:seconds});
  return {credential,session,user:{id,nickname:'刷新测试用户'}};
}
async function heads(sessionId:string){return (await db.query('SELECT count(*)::int AS count FROM session_refresh_tokens WHERE session_id=$1 AND consumed_at IS NULL',[sessionId])).rows[0] as {count:number};}

it('轮换真实凭据，保持原设备、会话、族、创建时间与绝对到期时间',async()=>{
  const initial=await issued(2_592_000);
  const first=await service.refresh({},initial.credential.reveal());
  expect(first.credential.reveal()).not.toBe(initial.credential.reveal());
  expect(first.expiresAt).toBe(initial.session.expiresAt);
  expect(first.maxAge).toBeGreaterThan(0);expect(first.maxAge).toBeLessThan(2_592_000);
  expect(await service.session(initial.credential.reveal())).toBeNull();
  expect(await service.session(first.credential.reveal())).toEqual(initial.user);
  const second=await service.refresh({},first.credential.reveal());
  expect(second.expiresAt).toBe(first.expiresAt);
  expect(await heads(initial.session.id)).toEqual({count:1});
  const stored=(await db.query('SELECT device_id,family_id,created_at,expires_at FROM sessions WHERE id=$1',[initial.session.id])).rows[0] as Record<string,unknown>;
  expect(stored.device_id).toBe(initial.session.deviceId);expect(stored.family_id).toBe(initial.session.familyId);
  expect(new Date(stored.created_at as Date).toISOString()).toBe(initial.session.createdAt);
  expect(new Date(stored.expires_at as Date).toISOString()).toBe(initial.session.expiresAt);
});

it('旧凭据重放返回失败但提交撤销，且不影响同用户其他设备和其他账号',async()=>{
  const initial=await issued(),otherDevice=await issued(3600,initial.user.id),otherUser=await issued();
  const next=await service.refresh({},initial.credential.reveal());
  await expect(service.refresh({},initial.credential.reveal())).rejects.toMatchObject({status:401});
  expect(await service.session(next.credential.reveal())).toBeNull();
  expect(await service.session(otherDevice.credential.reveal())).toEqual(initial.user);
  expect(await service.session(otherUser.credential.reveal())).toEqual(otherUser.user);
  const row=(await db.query('SELECT revoked_at FROM sessions WHERE id=$1',[initial.session.id])).rows[0] as {revoked_at:unknown};
  expect(row.revoked_at).not.toBeNull();
});

it('并发提交同一旧凭据最多成功一次，随后旧凭据重放使新凭据失效',async()=>{
  const initial=await issued();
  const results=await Promise.allSettled([service.refresh({},initial.credential.reveal()),service.refresh({},initial.credential.reveal())]);
  expect(results.filter(result=>result.status==='fulfilled')).toHaveLength(1);
  expect(results.filter(result=>result.status==='rejected')).toHaveLength(1);
  const success=results.find(result=>result.status==='fulfilled');
  if(success?.status!=='fulfilled')throw Error('rotation failed');
  expect(await service.session(success.value.credential.reveal())).toBeNull();
});

it('拒绝缺失、伪造、错误用途或其他密钥签发的 Cookie，不创建会话',async()=>{
  const initial=await issued(),otherIssuer=createCredentialIssuer({namespace:'local',activeKeyId:'v1',keys:[{id:'v1',secret:randomBytes(32)}]});
  for(const raw of [null,'not-a-credential',issuer.issue('REFRESH').reveal(),issuer.issue('WEB_SESSION').reveal(),otherIssuer.issue('WEB_SESSION').reveal()]){
    await expect(service.refresh({},raw)).rejects.toMatchObject({status:401});
  }
  expect(await service.session(initial.credential.reveal())).toEqual(initial.user);
  expect(await heads(initial.session.id)).toEqual({count:1});
});

it.each(['RESTRICTED','DELETION_PENDING','DELETED'])('%s 账号不能轮换或恢复会话',async status=>{
  const initial=await issued();await db.query('UPDATE users SET status=$1 WHERE id=$2',[status,initial.user.id]);
  await expect(service.refresh({},initial.credential.reveal())).rejects.toMatchObject({status:401});
  expect(await service.session(initial.credential.reveal())).toBeNull();
});

it('已退出的会话不能刷新',async()=>{
  const initial=await issued();await service.logout(initial.credential.reveal());
  await expect(service.refresh({},initial.credential.reveal())).rejects.toMatchObject({status:401});
});

it('超过原始期限后拒绝，不能通过刷新重新获得三十天',async()=>{
  const initial=await issued(1);
  await new Promise(resolve=>setTimeout(resolve,1100));
  await expect(service.refresh({},initial.credential.reveal())).rejects.toMatchObject({status:401});
  expect(await service.session(initial.credential.reveal())).toBeNull();
});

it('拒绝客户端指定身份、期限或新令牌，原凭据仍有效',async()=>{
  const initial=await issued();
  for(const value of [null,[],{userId:initial.user.id},{expiresAt:'2099-01-01'},{refreshToken:'private'}]){
    await expect(service.refresh(value,initial.credential.reveal())).rejects.toMatchObject({status:400});
  }
  expect(await service.session(initial.credential.reveal())).toEqual(initial.user);
});

it('轮换后发生数据库故障时整体回滚，不消费旧凭据',async()=>{
  const initial=await issued();
  const failing:AuthDatabase={...db,transaction:run=>db.transaction(tx=>run({...tx,query:async(sql,values)=>{
    if(sql.includes('AS remaining_seconds'))throw Error('test-only transaction failure');
    return tx.query(sql,values);
  }}))};
  const failedService=new EmailAuthService(failing,{async send(){}},settings);
  await expect(failedService.refresh({},initial.credential.reveal())).rejects.toThrow('test-only transaction failure');
  expect(await service.session(initial.credential.reveal())).toEqual(initial.user);
  expect(await heads(initial.session.id)).toEqual({count:1});
});

it('HTTP 校验 Origin/CSRF，仅通过 HttpOnly Cookie 换发凭据，错误不发 Cookie',async()=>{
  const initial=await issued();
  const config=await app.inject({method:'GET',url:'/api/v1/auth/config'}),csrf=config.json().data.csrfToken;
  const headers={origin:settings.origins[0],'x-csrf-token':csrf,cookie:`lumi_csrf=${csrf}; lumi_session=${initial.credential.reveal()}`};
  for(const invalid of [{cookie:headers.cookie},{...headers,origin:'https://evil.example'},{...headers,'x-csrf-token':'invalid'}]){
    const response=await app.inject({method:'POST',url:'/api/v1/auth/refresh',headers:invalid,payload:{}});
    expect(response.statusCode).toBe(403);expect(response.headers['set-cookie']).toBeUndefined();
  }
  const refreshed=await app.inject({method:'POST',url:'/api/v1/auth/refresh',headers,payload:{}});
  expect(refreshed.statusCode).toBe(200);expect(refreshed.json().data).toEqual({user:initial.user,expiresAt:initial.session.expiresAt});
  const cookie=String(refreshed.headers['set-cookie']);
  for(const attribute of ['Path=/api/v1','HttpOnly','SameSite=Lax','Secure'])expect(cookie).toContain(attribute);
  const raw=cookie.split(';')[0].slice('lumi_session='.length);
  expect(Number(cookie.match(/Max-Age=(\d+)/)?.[1])).toBeLessThanOrEqual(3600);
  expect(refreshed.body).not.toContain(raw);expect(refreshed.body).not.toContain(initial.credential.storageHash());
  expect(refreshed.headers['cache-control']).toContain('no-store');
  expect(await service.session(raw)).toEqual(initial.user);
  const replay=await app.inject({method:'POST',url:'/api/v1/auth/refresh',headers,payload:{}});
  expect(replay.statusCode).toBe(401);expect(replay.headers['set-cookie']).toBeUndefined();expect(await service.session(raw)).toBeNull();
});
