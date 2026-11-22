import {afterAll,beforeAll,describe,it,expect} from 'vitest';
import {randomBytes,randomUUID} from 'node:crypto';
import {createAuthDatabase} from '../src/identity/auth-database.js';
import {EmailAuthService} from '../src/identity/email-auth.js';
import {createEmailProtector} from '../src/identity/email-protection.js';
import {createApiApplication} from '../src/application.js';
import {AppModule} from '../src/app.module.js';
import type {AuthDatabase,AuthSettings,EmailDelivery} from '../src/identity/auth-types.js';

describe('邮箱注册与登录事务',()=>{
  let db:AuthDatabase,service:EmailAuthService;
  const letters:EmailDelivery[]=[],policy={userAgreementVersion:'dev-user-agreement-v1',privacyPolicyVersion:'dev-privacy-v1',userAgreementUrl:'/auth-policy?document=terms',privacyPolicyUrl:'/auth-policy?document=privacy'};
  const settings:AuthSettings={channel:'smtp',namespace:'local',environment:'test',origins:['http://127.0.0.1:5173'],secureCookie:false,policy,encryptionKey:randomBytes(32),lookupKey:randomBytes(32),credentialKey:randomBytes(32),otpKey:randomBytes(32),sourceKey:randomBytes(32),csrfKey:randomBytes(32)};
  let sourceId=0,emailId=0;
  const source=()=>`test-source-${++sourceId}`,email=()=>`player${++emailId}@example.test`;
  const registration=(delivery:EmailDelivery)=>({email:delivery.email,challengeId:delivery.challengeId,code:delivery.code,acceptedUserAgreement:true,acceptedPrivacyPolicy:true,ageBand:'AT_LEAST_14',...{userAgreementVersion:policy.userAgreementVersion,privacyPolicyVersion:policy.privacyPolicyVersion}});
  async function issue(address=email(),purpose:'REGISTER'|'LOGIN'='REGISTER') {await service.request({email:address,purpose},source());return letters.at(-1)!;}
  async function counts(){return (await db.query('SELECT (SELECT count(*)::int FROM users) AS users,(SELECT count(*)::int FROM login_identities) AS identities,(SELECT count(*)::int FROM sessions) AS sessions,(SELECT count(*)::int FROM consent_records) AS consents',[])).rows[0];}
  async function coolDown(address:string){const protector=createEmailProtector({namespace:'local',activeEncryptionKeyId:'v1',encryptionKeys:[{id:'v1',secret:settings.encryptionKey}],lookupKey:{id:'v1',secret:settings.lookupKey}});await db.query("UPDATE auth_rate_events SET created_at=created_at-interval '61 seconds' WHERE bucket='ADDRESS' AND bucket_key=$1",[protector.lookup(address)]);}
  beforeAll(async()=>{db=await createAuthDatabase({driver:'pglite',environment:'test'});service=new EmailAuthService(db,{async send(value){letters.push(value);}},settings);},30000);
  afterAll(async()=>{await service?.onModuleDestroy();});
  it('缺失、未获取或伪造验证码不创建账号',async()=>{const before=await counts();await expect(service.authenticate({email:email()},'REGISTER',source())).rejects.toMatchObject({status:400});await expect(service.authenticate(registration({email:email(),challengeId:randomUUID(),code:'123456',purpose:'REGISTER',expiresAt:new Date().toISOString()}),'REGISTER',source())).rejects.toMatchObject({status:422});expect(await counts()).toEqual(before);});
  it('五次错误提交持久累计并作废，即使之后匹配也不能注册',async()=>{const delivery=await issue(),before=await counts();const wrong=delivery.code==='000000'?'000001':'000000';for(let i=0;i<5;i++)await expect(service.authenticate({...registration(delivery),code:wrong},'REGISTER',source())).rejects.toMatchObject({status:422});const row=(await db.query('SELECT failed_attempts,invalidated_at FROM auth_email_challenges WHERE id=$1',[delivery.challengeId])).rows[0] as {failed_attempts:number;invalidated_at:unknown};expect(row.failed_attempts).toBe(5);expect(row.invalidated_at).not.toBeNull();await expect(service.authenticate(registration(delivery),'REGISTER',source())).rejects.toMatchObject({status:422});expect(await counts()).toEqual(before);});
  it('更换邮箱和用途均无法使用原验证码',async()=>{const delivery=await issue(),before=await counts();await expect(service.authenticate({...registration(delivery),email:email()},'REGISTER',source())).rejects.toMatchObject({status:422});await expect(service.authenticate({email:delivery.email,challengeId:delivery.challengeId,code:delivery.code},'LOGIN',source())).rejects.toMatchObject({status:422});expect(await counts()).toEqual(before);});
  it('过期验证码不能注册',async()=>{const delivery=await issue(),before=await counts();await db.query("UPDATE auth_email_challenges SET created_at=created_at-interval '6 minutes',expires_at=expires_at-interval '6 minutes' WHERE id=$1",[delivery.challengeId]);await expect(service.authenticate(registration(delivery),'REGISTER',source())).rejects.toMatchObject({status:422});expect(await counts()).toEqual(before);});
  it.each([{acceptedUserAgreement:false},{acceptedPrivacyPolicy:false},{ageBand:'UNDER_14'},{userAgreementVersion:'old'},{privacyPolicyVersion:'old'}])('协议及年龄不符合时拒绝注册 %#',async change=>{const delivery=await issue(),before=await counts();await expect(service.authenticate({...registration(delivery),...change},'REGISTER',source())).rejects.toMatchObject({status:422});expect(await counts()).toEqual(before);});
  it('有效邮件验证码原子创建账号、密文身份、同意与会话；重放失败',async()=>{
    const delivery=await issue(),result=await service.authenticate(registration(delivery),'REGISTER',source());
    expect(await service.session(result.credential.reveal())).toEqual(result.user);expect(result.user.nickname).toBe('营地冒险家');
    const rows=await db.query('SELECT provider,encrypted_identifier,identifier_hmac FROM login_identities WHERE user_id=$1',[result.user.id]);expect(JSON.stringify(rows.rows)).not.toContain(delivery.email);expect(JSON.stringify(rows.rows)).toContain('lumi.e1.local.v1.');
    expect((await db.query('SELECT count(*)::int AS count FROM consent_records WHERE user_id=$1',[result.user.id])).rows[0]).toEqual({count:2});
    const stored=JSON.stringify((await db.query('SELECT * FROM auth_email_challenges WHERE id=$1',[delivery.challengeId])).rows);expect(stored).not.toContain(delivery.code);expect(stored).not.toContain(delivery.email);
    const before=await counts();await expect(service.authenticate(registration(delivery),'REGISTER',source())).rejects.toMatchObject({status:422});expect(await counts()).toEqual(before);
    await service.logout(result.credential.reveal());expect(await service.session(result.credential.reveal())).toBeNull();
  });
  it('LOGIN 不会自动注册未知邮箱',async()=>{const delivery=await issue(email(),'LOGIN'),before=await counts();await expect(service.authenticate({email:delivery.email,challengeId:delivery.challengeId,code:delivery.code},'LOGIN',source())).rejects.toMatchObject({status:422});expect(await counts()).toEqual(before);});
  it('同一正确验证码同时提交只创建一个账号和会话',async()=>{const delivery=await issue(),before=await counts() as {users:number;identities:number;sessions:number;consents:number};const results=await Promise.allSettled([service.authenticate(registration(delivery),'REGISTER',source()),service.authenticate(registration(delivery),'REGISTER',source())]);expect(results.filter(result=>result.status==='fulfilled')).toHaveLength(1);expect(await counts()).toEqual({users:before.users+1,identities:before.identities+1,sessions:before.sessions+1,consents:before.consents+2});});
  it('最长支持的 254 字符邮箱能完成加密存储与规范检索',async()=>{const address='x'.repeat(64)+'@'+'a'.repeat(63)+'.'+'b'.repeat(63)+'.'+'c'.repeat(57)+'.com';expect(address).toHaveLength(254);const delivery=await issue(address),result=await service.authenticate(registration(delivery),'REGISTER',source());expect(await service.session(result.credential.reveal())).toEqual(result.user);});
  it('已有邮箱可再次验证码登录，重复注册不覆盖身份',async()=>{const delivery=await issue(),registered=await service.authenticate(registration(delivery),'REGISTER',source());await coolDown(delivery.email);const login=await issue(delivery.email,'LOGIN');const result=await service.authenticate({email:login.email.toUpperCase(),challengeId:login.challengeId,code:login.code},'LOGIN',source());expect(result.user).toEqual(registered.user);await coolDown(delivery.email);const repeat=await issue(delivery.email),before=await counts();await expect(service.authenticate(registration(repeat),'REGISTER',source())).rejects.toMatchObject({status:422});expect(await counts()).toEqual(before);});
  it('重发使旧验证码失效，60 秒限制注册/登录共享',async()=>{const delivery=await issue();await expect(service.request({email:delivery.email,purpose:'LOGIN'},source())).rejects.toMatchObject({status:429});await coolDown(delivery.email);const replacement=await issue(delivery.email);await expect(service.authenticate(registration(delivery),'REGISTER',source())).rejects.toMatchObject({status:422});await expect(service.authenticate(registration(replacement),'REGISTER',source())).resolves.toHaveProperty('user');});
  it('SMTP 失败使挑战失效，不创建账号',async()=>{const failed=new EmailAuthService(db,{async send(value){letters.push(value);throw Error('private smtp failure');}},settings),before=await counts();await expect(failed.request({email:email(),purpose:'REGISTER'},source())).rejects.toMatchObject({status:503});await expect(service.authenticate(registration(letters.at(-1)!),'REGISTER',source())).rejects.toMatchObject({status:422});expect(await counts()).toEqual(before);});
  it('会话写入故障回滚账号、身份、同意记录及验证码消费',async()=>{
    const delivery=await issue(),before=await counts();
    const faulty:AuthDatabase={...db,transaction:run=>db.transaction(tx=>run({query:(sql,values)=>{if(sql.includes('INSERT INTO sessions'))throw Error('injected');return tx.query(sql,values);}}))};
    const failing=new EmailAuthService(faulty,{async send(){}},settings);await expect(failing.authenticate(registration(delivery),'REGISTER',source())).rejects.toThrow('injected');expect(await counts()).toEqual(before);expect((await db.query('SELECT consumed_at FROM auth_email_challenges WHERE id=$1',[delivery.challengeId])).rows[0]).toEqual({consumed_at:null});
  });
  it('来源请求次数限制不能通过切换邮箱绕过',async()=>{const same=source();for(let i=0;i<10;i++)await expect(service.request({email:'invalid',purpose:'REGISTER'},same)).rejects.toMatchObject({status:400});await expect(service.request({email:email(),purpose:'REGISTER'},same)).rejects.toMatchObject({status:429});});
  it('HTTP 只有匹配验证码才发放 Cookie，校验 Origin/CSRF，退出撤销会话',async()=>{
    const httpDb=await createAuthDatabase({driver:'pglite',environment:'test'}),sent:EmailDelivery[]=[];
    const httpService=new EmailAuthService(httpDb,{async send(value){sent.push(value);}},settings);
    const app=await createApiApplication(AppModule.configure({channel:'smtp',environment:'test'},httpService));
    try{
      const instance=app.getHttpAdapter().getInstance(),config=await instance.inject({method:'GET',url:'/api/v1/auth/config'}),csrf=config.json().data.csrfToken;
      const headers={origin:settings.origins[0],'x-csrf-token':csrf,cookie:`lumi_csrf=${csrf}`};
      expect(config.headers['cache-control']).toContain('no-store');expect(config.headers['set-cookie']).toContain('HttpOnly');
      expect((await instance.inject({method:'POST',url:'/api/v1/auth/email/request',payload:{email:email(),purpose:'REGISTER'}})).statusCode).toBe(403);
      expect((await instance.inject({method:'POST',url:'/api/v1/auth/email/request',headers:{...headers,origin:'https://evil.example'},payload:{email:email(),purpose:'REGISTER'}})).statusCode).toBe(403);
      const requested=await instance.inject({method:'POST',url:'/api/v1/auth/email/request',headers,payload:{email:email(),purpose:'REGISTER'}});expect(requested.statusCode).toBe(202);expect(requested.body).not.toContain(sent[0].code);
      const wrong=await instance.inject({method:'POST',url:'/api/v1/auth/email/register',headers,payload:{...registration(sent[0]),code:'wrong'}});expect(wrong.statusCode).toBe(400);expect(wrong.headers['set-cookie']).toBeUndefined();
      const registered=await instance.inject({method:'POST',url:'/api/v1/auth/email/register',headers,payload:registration(sent[0])});expect(registered.statusCode).toBe(201);expect(registered.headers['set-cookie']).toContain('HttpOnly');expect(registered.headers['set-cookie']).toContain('SameSite=Lax');
      const sessionCookie=String(registered.headers['set-cookie']).split(';')[0],cookie=headers.cookie+'; '+sessionCookie;
      expect((await instance.inject({method:'GET',url:'/api/v1/auth/session',headers:{cookie}})).json().data.user.id).toBe(registered.json().data.user.id);
      expect((await instance.inject({method:'POST',url:'/api/v1/auth/logout',headers:{...headers,cookie},payload:{}})).statusCode).toBe(200);
      expect((await instance.inject({method:'GET',url:'/api/v1/auth/session',headers:{cookie}})).json().data.user).toBeNull();
    }finally{await app.close();}
  },30000);
});
