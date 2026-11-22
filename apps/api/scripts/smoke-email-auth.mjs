import assert from 'node:assert/strict';
import {randomBytes,randomUUID} from 'node:crypto';
import {resolve} from 'node:path';
import {createAuthDatabase} from '../dist/identity/auth-database.js';
import {EmailAuthService} from '../dist/identity/email-auth.js';
import {createApiApplication} from '../dist/application.js';
import {AppModule} from '../dist/app.module.js';
const settings={channel:'smtp',environment:'test',namespace:'local',origins:['http://127.0.0.1:5173'],secureCookie:false,policy:{userAgreementVersion:'dev-user-agreement-v1',privacyPolicyVersion:'dev-privacy-v1',userAgreementUrl:'/auth-policy?document=terms',privacyPolicyUrl:'/auth-policy?document=privacy'},...Object.fromEntries(['encryptionKey','lookupKey','credentialKey','otpKey','sourceKey','csrfKey'].map(name=>[name,randomBytes(32)]))};
const dataDir=resolve('../../artifacts/qa/email-auth-persistence-'+randomUUID());
let db=await createAuthDatabase({driver:'pglite',environment:'test',dataDir});
const deliveries=[],service=new EmailAuthService(db,{async send(value){deliveries.push(value);}},settings);
const app=await createApiApplication(AppModule.configure({channel:'smtp',environment:'test'},service));
let cookie;
try{
  await app.listen(0,'127.0.0.1');const origin=await app.getUrl();
  const response=await fetch(origin+'/api/v1/auth/config'),{data:config}=await response.json();
  const headers={Origin:settings.origins[0],'Content-Type':'application/json','X-CSRF-Token':config.csrfToken,Cookie:`lumi_csrf=${config.csrfToken}`};
  assert.equal((await fetch(origin+'/api/v1/auth/email/request',{method:'POST',headers,body:JSON.stringify({email:'player@example.test',purpose:'REGISTER'})})).status,202);
  const delivery=deliveries[0],body={email:delivery.email,challengeId:delivery.challengeId,code:delivery.code,ageBand:'AT_LEAST_14',acceptedUserAgreement:true,acceptedPrivacyPolicy:true,userAgreementVersion:config.policy.userAgreementVersion,privacyPolicyVersion:config.policy.privacyPolicyVersion};
  const registered=await fetch(origin+'/api/v1/auth/email/register',{method:'POST',headers,body:JSON.stringify(body)});assert.equal(registered.status,201);cookie=registered.headers.get('set-cookie').split(';')[0];
  assert.match(cookie,/^lumi_session=/);assert.equal((await fetch(origin+'/api/v1/auth/email/register',{method:'POST',headers,body:JSON.stringify(body)})).status,422);
}finally{await app.close();}
db=await createAuthDatabase({driver:'pglite',environment:'test',dataDir});
const reopened=new EmailAuthService(db,{async send(){}},settings);
try{assert.ok(await reopened.session(cookie.slice('lumi_session='.length)));await reopened.logout(cookie.slice('lumi_session='.length));assert.equal(await reopened.session(cookie.slice('lumi_session='.length)),null);console.log(JSON.stringify({nativeHttp:true,persistenceAcrossRestart:true,replayRejected:true,logoutRevoked:true,emailSent:false,secretsPrinted:false}));}
finally{await reopened.onModuleDestroy();}
