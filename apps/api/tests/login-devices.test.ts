import {afterAll, beforeAll, expect, it} from 'vitest';
import {randomBytes, randomUUID} from 'node:crypto';
import {createStoredSession} from '@lumi/database';
import {createAuthDatabase} from '../src/identity/auth-database.js';
import {createCredentialIssuer} from '../src/identity/credentials.js';
import {EmailAuthService} from '../src/identity/email-auth.js';
import {createApiApplication} from '../src/application.js';
import {AppModule} from '../src/app.module.js';
import type {AuthDatabase, AuthSettings} from '../src/identity/auth-types.js';

const settings: AuthSettings = {
 channel:'smtp', namespace:'local', environment:'test', secureCookie:false,
 origins:['http://127.0.0.1:5173'],
 policy:{userAgreementVersion:'test-v1', privacyPolicyVersion:'test-v1', userAgreementUrl:'/terms', privacyPolicyUrl:'/privacy'},
 encryptionKey:randomBytes(32), lookupKey:randomBytes(32), credentialKey:randomBytes(32),
 otpKey:randomBytes(32), sourceKey:randomBytes(32), csrfKey:randomBytes(32)
};
const issuer = createCredentialIssuer({namespace:'local', activeKeyId:'v1', keys:[{id:'v1', secret:settings.credentialKey}]});
let db: AuthDatabase, service: EmailAuthService, app: Awaited<ReturnType<typeof createApiApplication>>;

beforeAll(async () => {
 db = await createAuthDatabase({driver:'pglite', environment:'test'});
 service = new EmailAuthService(db, {async send(){throw Error('external mail forbidden');}}, settings);
 app = await createApiApplication(AppModule.configure({channel:'smtp', environment:'test'}, service));
}, 30000);
afterAll(async () => { await app?.close(); });

async function issued(userId?: string) {
 const id = userId ?? randomUUID();
 if (!userId) {
  await db.query('INSERT INTO users(id) VALUES($1)', [id]);
  await db.query('INSERT INTO profiles(user_id,nickname) VALUES($1,$2)', [id, '隔离测试账号']);
 }
 const credential = issuer.issue('WEB_SESSION');
 const deviceId = randomUUID();
 await createStoredSession(db, {userId:id, deviceId, refreshHash:credential.storageHash(), lifetimeSeconds:3600});
 return {id, deviceId, raw:credential.reveal()};
}

it('已移除的设备管理接口对游客和已登录账号均返回404，不泄露或撤销任何会话', async () => {
 const caller = await issued(), sameOwner = await issued(caller.id), foreign = await issued();
 const config = await app.inject({method:'GET', url:'/api/v1/auth/config'});
 const csrf = config.json().data.csrfToken as string;
 const headers = {origin:settings.origins[0], 'x-csrf-token':csrf, cookie:`lumi_csrf=${csrf}; lumi_session=${caller.raw}`};
 for (const cookie of [undefined, headers.cookie]) {
  const read = await app.inject({method:'GET', url:'/api/v1/auth/devices', headers:cookie ? {cookie} : {}});
  expect(read.statusCode).toBe(404);
  for (const deviceId of [caller.deviceId, sameOwner.deviceId, foreign.deviceId]) {
   const write = await app.inject({method:'POST', url:`/api/v1/auth/devices/${deviceId}/revoke`, headers:cookie ? headers : {}, payload:{}});
   expect(write.statusCode).toBe(404);
   for (const privateValue of [caller.raw, sameOwner.raw, foreign.raw, caller.id, foreign.id]) expect(write.body).not.toContain(privateValue);
  }
 }
 for (const account of [caller, sameOwner, foreign]) expect(await service.session(account.raw)).toMatchObject({id:account.id});
});

it('移除设备管理后，当前会话读取、刷新和退出仍可用且不影响另一个会话', async () => {
 const caller = await issued(), other = await issued(caller.id);
 const csrf = (await app.inject({method:'GET', url:'/api/v1/auth/config'})).json().data.csrfToken as string;
 const headers = {origin:settings.origins[0], 'x-csrf-token':csrf, cookie:`lumi_csrf=${csrf}; lumi_session=${caller.raw}`};
 const before = await app.inject({method:'GET', url:'/api/v1/auth/session', headers});
 expect(before.statusCode).toBe(200);expect(before.json().data.user.id).toBe(caller.id);
 const refresh = await app.inject({method:'POST', url:'/api/v1/auth/refresh', headers, payload:{}});
 expect(refresh.statusCode).toBe(200);
 const setCookie = refresh.headers['set-cookie'];
 const cookies = Array.isArray(setCookie) ? setCookie : [String(setCookie)];
 const refreshedCookie = cookies.find(value => value.startsWith('lumi_session='))!.split(';')[0];
 const afterHeaders = {...headers, cookie:`lumi_csrf=${csrf}; ${refreshedCookie}`};
 expect((await app.inject({method:'GET', url:'/api/v1/auth/session', headers:afterHeaders})).json().data.user.id).toBe(caller.id);
 const logout = await app.inject({method:'POST', url:'/api/v1/auth/logout', headers:afterHeaders, payload:{}});
 expect(logout.statusCode).toBe(200);expect(logout.headers['set-cookie']).toContain('Max-Age=0');
 expect((await app.inject({method:'GET', url:'/api/v1/auth/session', headers:afterHeaders})).json().data.user).toBeNull();
 expect(await service.session(other.raw)).toMatchObject({id:other.id});
});
