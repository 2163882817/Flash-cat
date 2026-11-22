import assert from 'node:assert/strict';
import {randomBytes,randomUUID} from 'node:crypto';
import {resolve} from 'node:path';
import {createStoredSession} from '@lumi/database';
import {createAuthDatabase} from '../dist/identity/auth-database.js';
import {createCredentialIssuer} from '../dist/identity/credentials.js';
import {EmailAuthService} from '../dist/identity/email-auth.js';
import {createApiApplication} from '../dist/application.js';
import {AppModule} from '../dist/app.module.js';

// Compiled HTTP + real on-disk test database. Never read .env or connect SMTP.
const settings={channel:'smtp',environment:'test',namespace:'local',origins:['http://127.0.0.1:5173'],secureCookie:false,
  policy:{userAgreementVersion:'test-v1',privacyPolicyVersion:'test-v1',userAgreementUrl:'/terms',privacyPolicyUrl:'/privacy'},
  ...Object.fromEntries(['encryptionKey','lookupKey','credentialKey','otpKey','sourceKey','csrfKey'].map(key=>[key,randomBytes(32)]))};
const issuer=createCredentialIssuer({namespace:'local',activeKeyId:'v1',keys:[{id:'v1',secret:settings.credentialKey}]});
const dataDir=resolve('../../artifacts/qa/session-refresh-db-'+randomUUID());
let db=await createAuthDatabase({driver:'pglite',environment:'test',dataDir});
const userId=randomUUID(),old=issuer.issue('WEB_SESSION');
await db.query('INSERT INTO users(id) VALUES($1)',[userId]);
await db.query('INSERT INTO profiles(user_id,nickname) VALUES($1,$2)',[userId,'刷新验收账号']);
const initial=await createStoredSession(db,{userId,deviceId:randomUUID(),refreshHash:old.storageHash(),lifetimeSeconds:3600});
const sender={async send(){throw Error('unexpected email delivery');}};
async function open(database){
  const service=new EmailAuthService(database,sender,settings);
  const app=await createApiApplication(AppModule.configure({channel:'smtp',environment:'test'},service));
  await app.listen(0,'127.0.0.1');
  return {app,origin:await app.getUrl()};
}
async function headers(origin,raw){
  const response=await fetch(origin+'/api/v1/auth/config'),{data}=await response.json();
  return {Origin:settings.origins[0],'Content-Type':'application/json','X-CSRF-Token':data.csrfToken,Cookie:`lumi_csrf=${data.csrfToken}; lumi_session=${raw}`};
}
let live=await open(db),next;
try{
  const response=await fetch(live.origin+'/api/v1/auth/refresh',{method:'POST',headers:await headers(live.origin,old.reveal()),body:'{}'});
  assert.equal(response.status,200);
  const body=await response.json();assert.equal(body.data.expiresAt,initial.expiresAt);
  next=response.headers.get('set-cookie').split(';')[0].slice('lumi_session='.length);
  assert.notEqual(next,old.reveal());assert.equal(JSON.stringify(body).includes(next),false);
}finally{await live.app.close();}
db=await createAuthDatabase({driver:'pglite',environment:'test',dataDir});live=await open(db);
try{
  const session=await fetch(live.origin+'/api/v1/auth/session',{headers:{Cookie:`lumi_session=${next}`}});
  assert.equal((await session.json()).data.user.id,userId);
  const replay=await fetch(live.origin+'/api/v1/auth/refresh',{method:'POST',headers:await headers(live.origin,old.reveal()),body:'{}'});
  assert.equal(replay.status,401);assert.equal(replay.headers.get('set-cookie'),null);
  const invalid=await fetch(live.origin+'/api/v1/auth/session',{headers:{Cookie:`lumi_session=${next}`}});
  assert.equal((await invalid.json()).data.user,null);
  console.log(JSON.stringify({nativeHttp:true,compiledCode:true,persistenceAcrossRestart:true,replayRevocationCommitted:true,absoluteExpiryUnchanged:true,externalEmailSent:false,credentialsPrinted:false}));
}finally{await live.app.close();}
