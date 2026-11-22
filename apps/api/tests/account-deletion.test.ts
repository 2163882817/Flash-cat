import {afterAll,beforeAll,describe,expect,it} from 'vitest';
import {randomBytes} from 'node:crypto';
import {recordRoleGrant} from '@lumi/database';
import {createAuthDatabase} from '../src/identity/auth-database.js';
import {EmailAuthService} from '../src/identity/email-auth.js';
import {createEmailProtector} from '../src/identity/email-protection.js';
import {ProfileService} from '../src/profile/profile.service.js';
import {AdminAuthService,provisionAdmin} from '../src/admin/admin-service.js';
import {createApiApplication} from '../src/application.js';
import {AppModule} from '../src/app.module.js';
import type {AuthDatabase,AuthSettings,EmailDelivery} from '../src/identity/auth-types.js';

describe('账号注销与撤回：隔离数据库和测试邮件',()=>{
  let db:AuthDatabase,service:EmailAuthService;
  const letters:EmailDelivery[]=[],policy={userAgreementVersion:'v1',privacyPolicyVersion:'v1',userAgreementUrl:'/terms',privacyPolicyUrl:'/privacy'};
  const settings:AuthSettings={channel:'smtp',namespace:'local',environment:'test',origins:['http://127.0.0.1:5173'],secureCookie:false,policy,encryptionKey:randomBytes(32),lookupKey:randomBytes(32),credentialKey:randomBytes(32),otpKey:randomBytes(32),sourceKey:randomBytes(32),csrfKey:randomBytes(32)};
  const protector=createEmailProtector({namespace:'local',activeEncryptionKeyId:'v1',encryptionKeys:[{id:'v1',secret:settings.encryptionKey}],lookupKey:{id:'v1',secret:settings.lookupKey}});
  let count=0,sourceCount=0;
  const source=()=>`deletion-isolated-${++sourceCount}`;
  const cool=async(email:string)=>db.query("UPDATE auth_rate_events SET created_at=created_at-interval '61 seconds' WHERE bucket='ADDRESS' AND bucket_key=$1",[protector.lookup(email)]);
  const payload=(m:EmailDelivery)=>({email:m.email,challengeId:m.challengeId,code:m.code});
  const status=async(id:string)=>(await db.query('SELECT status,notifications_suspended FROM users WHERE id=$1',[id])).rows[0];
  const requestRows=async(id:string)=>(await db.query('SELECT status,requested_at,withdraw_until,withdrawn_at FROM account_deletion_requests WHERE user_id=$1 ORDER BY requested_at',[id])).rows;
  async function account(){
    const email=`delete-fixture-${++count}@example.test`;
    await service.request({email,purpose:'REGISTER'},source());const delivery=letters.at(-1)!;
    const account=await service.authenticate({...payload(delivery),acceptedUserAgreement:true,acceptedPrivacyPolicy:true,ageBand:'AT_LEAST_14',userAgreementVersion:'v1',privacyPolicyVersion:'v1'},'REGISTER',source());
    return {email,id:account.user.id,raw:account.credential.reveal()};
  }
  async function issueDelete(a:Awaited<ReturnType<typeof account>>){await cool(a.email);await service.requestDeletionCode({email:a.email},a.raw,source());return letters.at(-1)!;}
  async function issueRestore(email:string){await cool(email);await service.requestRestoreCode({email},source());return letters.at(-1)!;}
  async function startDeletion(a:Awaited<ReturnType<typeof account>>){const letter=await issueDelete(a);return service.submitDeletion({...payload(letter),confirmed:true},a.raw,source());}
  beforeAll(async()=>{db=await createAuthDatabase({driver:'pglite',environment:'test'});service=new EmailAuthService(db,{async send(value){letters.push(value);}},settings);},30000);
  afterAll(async()=>{await service?.onModuleDestroy();});

  it('仅当前会话和本人邮箱可请求注销码，不允许将注销或撤回当普通登录用途',async()=>{
    const a=await account(),b=await account();
    await expect(service.requestDeletionCode({email:a.email},null,source())).rejects.toMatchObject({status:401});
    await expect(service.requestDeletionCode({email:b.email},a.raw,source())).rejects.toMatchObject({status:422});
    for(const purpose of ['DELETE','RESTORE'])await expect(service.request({email:a.email,purpose},source())).rejects.toMatchObject({status:400});
    await expect(service.authenticate({email:a.email},'DELETE' as 'LOGIN',source())).rejects.toMatchObject({status:400});
    expect(await status(a.id)).toEqual({status:'ACTIVE',notifications_suspended:false});
  });
  it('有效注销立即暂停通知、撤销所有设备和后台会话，游客和本人无法读取资料',async()=>{
    const a=await account();await cool(a.email);await service.request({email:a.email,purpose:'LOGIN'},source());const login=letters.at(-1)!;
    const second=await service.authenticate(payload(login),'LOGIN',source());
    await recordRoleGrant(db,{userId:a.id,grantedById:a.id,roleCode:'DATA_EDITOR',scope:'GLOBAL',grantReason:'隔离测试授权'});
    await provisionAdmin(db,{userId:a.id,loginName:'delete-admin-'+count,password:'IsolatedReview#2026pass',reason:'隔离测试'});
    const admin=new AdminAuthService(db,{enabled:true,origin:'http://127.0.0.1:5174',namespace:'local',secureCookie:false,sessionKey:randomBytes(32),signingKey:randomBytes(32)});
    const adminSession=await admin.login({loginName:'delete-admin-'+count,password:'IsolatedReview#2026pass'},source());
    const result=await startDeletion(a);
    expect(typeof result.withdrawUntil).toBe('string');
    expect(Date.parse(result.withdrawUntil!)-Date.now()).toBeGreaterThan(6.99*24*60*60*1000);
    expect(await status(a.id)).toEqual({status:'DELETION_PENDING',notifications_suspended:true});
    expect(await service.session(a.raw)).toBeNull();expect(await service.session(second.credential.reveal())).toBeNull();
    expect((await admin.status(adminSession.credential)).authenticated).toBe(false);
    expect((await db.query('SELECT revoked_at FROM sessions WHERE user_id=$1',[a.id])).rows.every(row=>(row as {revoked_at:unknown}).revoked_at!==null)).toBe(true);
    const profiles=new ProfileService(db,service);
    await expect(profiles.readOwn('lumi_session='+a.raw)).rejects.toMatchObject({status:401});
    await expect(profiles.readPublic(a.id)).rejects.toMatchObject({status:404});
    await expect(service.refresh({},a.raw)).rejects.toMatchObject({status:401});
    expect(await requestRows(a.id)).toHaveLength(1);
    const restore=await issueRestore(a.email);await service.restoreDeletion(payload(restore),source());
    expect(await service.session(a.raw)).toBeNull();expect(await service.session(second.credential.reveal())).toBeNull();
    expect((await admin.status(adminSession.credential)).authenticated).toBe(false);
  },30000);
  it('错码5次失效、换邮箱与错误用途和过期码不能改变账号',async()=>{
    const a=await account(),b=await account(),m=await issueDelete(a),bad=m.code==='000000'?'000001':'000000';
    await expect(service.submitDeletion({...payload(m),email:b.email,confirmed:true},a.raw,source())).rejects.toMatchObject({status:422});
    await expect(service.restoreDeletion(payload(m),source())).rejects.toMatchObject({status:422});
    for(let i=0;i<5;i++)await expect(service.submitDeletion({...payload(m),code:bad,confirmed:true},a.raw,source())).rejects.toMatchObject({status:422});
    expect((await db.query('SELECT failed_attempts,invalidated_at FROM auth_email_challenges WHERE id=$1',[m.challengeId])).rows[0]).toMatchObject({failed_attempts:5,invalidated_at:expect.anything()});
    await expect(service.submitDeletion({...payload(m),confirmed:true},a.raw,source())).rejects.toMatchObject({status:422});
    await cool(a.email);await service.requestDeletionCode({email:a.email},a.raw,source());const expired=letters.at(-1)!;
    await db.query("UPDATE auth_email_challenges SET created_at=created_at-interval '6 minutes',expires_at=expires_at-interval '6 minutes' WHERE id=$1",[expired.challengeId]);
    await expect(service.submitDeletion({...payload(expired),confirmed:true},a.raw,source())).rejects.toMatchObject({status:422});
    expect(await status(a.id)).toEqual({status:'ACTIVE',notifications_suspended:false});expect(await requestRows(a.id)).toHaveLength(0);
  });
  it('7天内凭独立撤回码恢复账号，但旧设备和后台凭据不会恢复',async()=>{
    const a=await account();await startDeletion(a);
    await cool(a.email);await service.request({email:a.email,purpose:'LOGIN'},source());const pendingLogin=letters.at(-1)!;
    await expect(service.authenticate(payload(pendingLogin),'LOGIN',source())).rejects.toMatchObject({status:422});
    const restore=await issueRestore(a.email);
    expect(await service.restoreDeletion(payload(restore),source())).toEqual({restored:true});
    expect(await status(a.id)).toEqual({status:'ACTIVE',notifications_suspended:false});
    expect((await requestRows(a.id))[0]).toMatchObject({status:'WITHDRAWN',withdrawn_at:expect.anything()});
    expect(await service.session(a.raw)).toBeNull();await expect(service.refresh({},a.raw)).rejects.toMatchObject({status:401});
    await expect(service.restoreDeletion(payload(restore),source())).rejects.toMatchObject({status:422});
  });
  it('撤回窗口到期后验证码不能恢复，且账号仍停用',async()=>{
    const a=await account();
    // Construct an already-expired fixture: the real record is immutable and must not be rewritten.
    await db.query("INSERT INTO account_deletion_requests(user_id,requested_at,withdraw_until) SELECT $1,t,t+interval '7 days' FROM (SELECT clock_timestamp()-interval '8 days' AS t) clock",[a.id]);
    await db.query("UPDATE users SET status='DELETION_PENDING',notifications_suspended=true WHERE id=$1",[a.id]);
    const restore=await issueRestore(a.email);
    await expect(service.restoreDeletion(payload(restore),source())).rejects.toMatchObject({status:422});
    expect(await status(a.id)).toEqual({status:'DELETION_PENDING',notifications_suspended:true});
  });
  it('注销前的撤回验证码无法用于新的注销窗口',async()=>{
    const a=await account();const old=await issueRestore(a.email);await startDeletion(a);
    await expect(service.restoreDeletion(payload(old),source())).rejects.toMatchObject({status:422});
    expect(await status(a.id)).toEqual({status:'DELETION_PENDING',notifications_suspended:true});
  });
  it('撤回码错五次失效；新的有效码并发撤回最多成功一次',async()=>{
    const a=await account();await startDeletion(a);
    const failed=await issueRestore(a.email),bad=failed.code==='000000'?'000001':'000000';
    for(let i=0;i<5;i++)await expect(service.restoreDeletion({...payload(failed),code:bad},source())).rejects.toMatchObject({status:422});
    await expect(service.restoreDeletion(payload(failed),source())).rejects.toMatchObject({status:422});
    expect((await db.query('SELECT failed_attempts,invalidated_at FROM auth_email_challenges WHERE id=$1',[failed.challengeId])).rows[0]).toMatchObject({failed_attempts:5,invalidated_at:expect.anything()});
    const restore=await issueRestore(a.email),results=await Promise.allSettled([service.restoreDeletion(payload(restore),source()),service.restoreDeletion(payload(restore),source())]);
    expect(results.filter(result=>result.status==='fulfilled')).toHaveLength(1);
    expect(await status(a.id)).toEqual({status:'ACTIVE',notifications_suspended:false});
    expect((await requestRows(a.id))[0]).toMatchObject({status:'WITHDRAWN'});
  });
  it('邮件失败不会生成可用验证码或改变账号状态',async()=>{
    const a=await account();await cool(a.email);
    const bad=new EmailAuthService(db,{async send(value){letters.push(value);throw Error('isolated SMTP failure');}},settings);
    await expect(bad.requestDeletionCode({email:a.email},a.raw,source())).rejects.toMatchObject({status:503});
    const mail=letters.at(-1)!;
    await expect(service.submitDeletion({...payload(mail),confirmed:true},a.raw,source())).rejects.toMatchObject({status:422});
    expect(await status(a.id)).toEqual({status:'ACTIVE',notifications_suspended:false});
  });
  it('注销写入故障时验证码消费、注销请求和用户状态全部回滚',async()=>{
    const a=await account(),m=await issueDelete(a);
    const faulty:AuthDatabase={...db,transaction:run=>db.transaction(tx=>run({query:(sql,values)=>{if(sql.includes("UPDATE users SET status='DELETION_PENDING'"))throw Error('isolated database failure');return tx.query(sql,values);}}))};
    const failing=new EmailAuthService(faulty,{async send(){}},settings);
    await expect(failing.submitDeletion({...payload(m),confirmed:true},a.raw,source())).rejects.toThrow('isolated database failure');
    expect(await status(a.id)).toEqual({status:'ACTIVE',notifications_suspended:false});expect(await requestRows(a.id)).toHaveLength(0);
    expect((await db.query('SELECT consumed_at FROM auth_email_challenges WHERE id=$1',[m.challengeId])).rows[0]).toEqual({consumed_at:null});
    await expect(service.submitDeletion({...payload(m),confirmed:true},a.raw,source())).resolves.toHaveProperty('withdrawUntil');
  });
  it.each(['DELETE','RESTORE'] as const)('%s 验证码在等待用户锁期间过期不能被消费或改动账号',async purpose=>{
    const a=await account();
    if(purpose==='RESTORE')await startDeletion(a);
    const m=purpose==='DELETE'?await issueDelete(a):await issueRestore(a.email);
    let injected=false;
    const delayed:AuthDatabase={...db,transaction:run=>db.transaction(tx=>run({query:async(sql,values)=>{
      const result=await tx.query(sql,values);
      if(!injected&&sql.includes('SELECT id,status,deleted_at FROM users')&&sql.includes('FOR UPDATE')){
        injected=true;
        await tx.query("UPDATE auth_email_challenges SET created_at=created_at-interval '6 minutes',expires_at=expires_at-interval '6 minutes' WHERE id=$1",[m.challengeId]);
      }
      return result;
    }}))};
    const worker=new EmailAuthService(delayed,{async send(){}},settings);
    const action=purpose==='DELETE'?worker.submitDeletion({...payload(m),confirmed:true},a.raw,source()):worker.restoreDeletion(payload(m),source());
    await expect(action).rejects.toMatchObject({status:422});expect(injected).toBe(true);
    expect((await db.query('SELECT consumed_at FROM auth_email_challenges WHERE id=$1',[m.challengeId])).rows[0]).toEqual({consumed_at:null});
    expect(await status(a.id)).toEqual({status:purpose==='DELETE'?'ACTIVE':'DELETION_PENDING',notifications_suspended:purpose==='RESTORE'});
    if(purpose==='DELETE')expect(await requestRows(a.id)).toHaveLength(0);
    else expect((await requestRows(a.id))[0]).toMatchObject({status:'PENDING'});
  });
  it('同一个有效注销码并发提交最多成功一次',async()=>{
    const a=await account(),m=await issueDelete(a),body={...payload(m),confirmed:true};
    const results=await Promise.allSettled([service.submitDeletion(body,a.raw,source()),service.submitDeletion(body,a.raw,source())]);
    expect(results.filter(result=>result.status==='fulfilled')).toHaveLength(1);
    expect(await requestRows(a.id)).toHaveLength(1);
  });
  it('HTTP强制CSRF、成功后清除会话；匿名撤回成功不签发新会话',async()=>{
    const a=await account(),app=await createApiApplication(AppModule.configure({channel:'smtp',environment:'test'},service,new ProfileService(db,service)));
    try{
      const config=await app.inject({method:'GET',url:'/api/v1/auth/config'}),csrf=config.json().data.csrfToken,csrfCookie='lumi_csrf='+csrf;
      const headers={origin:settings.origins[0],'x-csrf-token':csrf,cookie:csrfCookie+'; lumi_session='+a.raw};
      expect((await app.inject({method:'POST',url:'/api/v1/auth/deletion/request',payload:{email:a.email}})).statusCode).toBe(403);
      await cool(a.email);expect((await app.inject({method:'POST',url:'/api/v1/auth/deletion/request',headers,payload:{email:a.email}})).statusCode).toBe(202);
      const m=letters.at(-1)!;
      const submitted=await app.inject({method:'POST',url:'/api/v1/auth/deletion/submit',headers,payload:{...payload(m),confirmed:true}});
      expect(submitted.statusCode).toBe(200);expect(String(submitted.headers['set-cookie'])).toContain('Max-Age=0');
      await cool(a.email);
      const guest={origin:settings.origins[0],'x-csrf-token':csrf,cookie:csrfCookie};
      expect((await app.inject({method:'POST',url:'/api/v1/auth/deletion/restore/request',headers:guest,payload:{email:a.email}})).statusCode).toBe(202);
      const restore=letters.at(-1)!,response=await app.inject({method:'POST',url:'/api/v1/auth/deletion/restore',headers:guest,payload:payload(restore)});
      expect(response.statusCode).toBe(200);expect(response.json().data).toEqual({restored:true});expect(response.headers['set-cookie']).toBeUndefined();
      expect(await service.session(a.raw)).toBeNull();
    }finally{await app.close();}
  },30000);
});
