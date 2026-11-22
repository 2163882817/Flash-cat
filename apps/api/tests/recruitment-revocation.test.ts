import {afterAll,beforeAll,describe,expect,it} from 'vitest';
import {randomBytes,randomUUID} from 'node:crypto';
import {blockUser,unblockUser,createStoredSession} from '@lumi/database';
import type {AuthSettings} from '../src/identity/auth-types.js';
import {EmailAuthService} from '../src/identity/email-auth.js';
import {createCredentialIssuer} from '../src/identity/credentials.js';
import {RecruitmentModule,RecruitmentService} from '../src/recruitments/recruitments.js';
import {createSearchFixture} from './fixtures/public-search.js';
import {createApiApplication} from '../src/application.js';

const settings:AuthSettings={channel:'smtp',namespace:'local',environment:'test',secureCookie:false,
 origins:['http://127.0.0.1:5173'],policy:{userAgreementVersion:'v1',privacyPolicyVersion:'v1',userAgreementUrl:'/terms',privacyPolicyUrl:'/privacy'},
 encryptionKey:randomBytes(32),lookupKey:randomBytes(32),credentialKey:randomBytes(32),otpKey:randomBytes(32),sourceKey:randomBytes(32),csrfKey:randomBytes(32)};
const issuer=createCredentialIssuer({namespace:'local',activeKeyId:'v1',keys:[{id:'v1',secret:settings.credentialKey}]});
let fixture:Awaited<ReturnType<typeof createSearchFixture>>,app:Awaited<ReturnType<typeof createApiApplication>>;
let auth:EmailAuthService,platform:string,server:string;
async function actor(){
 const id=await fixture.user(),credential=issuer.issue('WEB_SESSION');
 await createStoredSession(fixture.db,{userId:id,deviceId:randomUUID(),refreshHash:credential.storageHash(),lifetimeSeconds:3600});
 const csrf=auth.configuration().csrfToken;
 return {id,headers:{origin:settings.origins[0],'x-csrf-token':csrf,cookie:`lumi_csrf=${csrf}; lumi_session=${credential.reveal()}`,'x-expected-account':id}};
}
type Actor=Awaited<ReturnType<typeof actor>>;
async function create(host:Actor,slots=3){
 const r=await app.inject({method:'POST',url:'/api/v1/recruitments',headers:{...host.headers,'idempotency-key':randomUUID()},payload:{title:'撤权隔离测试',target:'ACTIVITY',platformId:platform,scope:'SERVER',serverId:server,totalSlots:slots,deadlineAt:new Date(Date.now()+86400000).toISOString(),startsAt:null,requirements:'测试'}});
 expect(r.statusCode).toBe(201);return r.json().data.id as string;
}
async function action(id:string,who:Actor,payload:Record<string,unknown>,key=randomUUID()){
 return app.inject({method:'POST',url:`/api/v1/recruitments/${id}/applications`,headers:{...who.headers,'idempotency-key':key},payload});
}
async function apply(id:string,member:Actor,uid='uid-123'){
 const r=await action(id,member,{action:'apply',version:0,note:'一起协作',roleName:'测试角色',uid});
 expect(r.statusCode).toBe(201);return r.json().data;
}
async function approve(id:string,host:Actor,applicationId:string){
 const r=await action(id,host,{action:'approve',version:1,applicationId});
 expect(r.statusCode).toBe(201);return r.json().data;
}
const read=(id:string,who:Actor,endpoint:'members'|'messages'|'applications')=>app.inject({method:'GET',url:`/api/v1/recruitments/${id}/${endpoint}`,headers:who.headers});
const send=(id:string,who:Actor)=>app.inject({method:'POST',url:`/api/v1/recruitments/${id}/messages`,headers:{...who.headers,'idempotency-key':randomUUID()},payload:{body:'旧留言测试'}});

beforeAll(async()=>{
 fixture=await createSearchFixture();platform=randomUUID();server=randomUUID();
 await fixture.db.query('INSERT INTO game_platforms(id,name) VALUES($1,$2)',[platform,'撤权平台']);
 await fixture.db.query('INSERT INTO game_servers(id,platform_id,name) VALUES($1,$2,$3)',[server,platform,'撤权区']);
 auth=new EmailAuthService(fixture.db,{async send(){throw Error('external mail forbidden');}},settings);
 app=await createApiApplication(RecruitmentModule.configure(new RecruitmentService(fixture.db,auth,randomBytes(32))));
},120000);
afterAll(async()=>{await app?.close();await fixture?.close();});

describe('招募撤权及名额',()=>{
 it('发起人移除后成员旧链接失效、名额释放且记录通知',async()=>{
  const host=await actor(),member=await actor(),other=await actor(),id=await create(host);
  const application=await apply(id,member),otherApplication=await apply(id,other);
  await approve(id,host,application.id);await approve(id,host,otherApplication.id);
  expect((await send(id,member)).statusCode).toBe(201);
  const key=randomUUID(),payload={action:'remove',version:2,applicationId:application.id};
  expect((await action(id,host,payload,key)).statusCode).toBe(201);
  expect((await action(id,host,payload,key)).statusCode).toBe(201);
  expect((await read(id,member,'messages')).statusCode).toBe(404);
  expect((await read(id,member,'members')).statusCode).toBe(404);
  expect((await send(id,member)).statusCode).toBe(404);
  const saved=await fixture.db.query('SELECT status,identity_grant,version FROM recruitment_applications WHERE id=$1',[application.id]);
  expect(saved.rows[0]).toMatchObject({status:'REMOVED',identity_grant:null,version:3});
  const count=await fixture.db.query('SELECT accepted_count FROM recruitments WHERE id=$1',[id]);
  expect(count.rows[0]).toMatchObject({accepted_count:1});
  const events=await fixture.db.query("SELECT kind,recipient_id FROM recruitment_notification_events WHERE application_id=$1 AND source_version=3",[application.id]);
  expect(events.rows).toEqual(expect.arrayContaining([expect.objectContaining({kind:'RECRUITMENT_MEMBER_LEFT',recipient_id:other.id})]));
 });

 it('撤回角色资料只影响当前招募，即时阻止发起人读取',async()=>{
  const host=await actor(),member=await actor(),one=await create(host),two=await create(host);
  const first=await apply(one,member,'uid-first');await apply(two,member,'uid-second');
  expect(JSON.stringify((await read(one,host,'applications')).json().data)).toContain('uid-first');
  const key=randomUUID(),payload={action:'revokeGrant',version:first.version};
  expect((await action(one,member,payload,key)).statusCode).toBe(201);
  expect((await action(one,member,payload,key)).statusCode).toBe(201);
  expect(JSON.stringify((await read(one,host,'applications')).json().data)).not.toContain('uid-first');
  expect(JSON.stringify((await read(two,host,'applications')).json().data)).toContain('uid-second');
 });

 it('发起人联系资料仅限本招募已通过成员，撤回与移除即时生效',async()=>{
  const host=await actor(),member=await actor(),pending=await actor(),one=await create(host),two=await create(host);
  const application=await apply(one,member);await approve(one,host,application.id);
  await apply(one,pending);
  const contact=(payload:object)=>app.inject({method:'POST',url:`/api/v1/recruitments/${one}/contact`,
    headers:{...host.headers,'idempotency-key':randomUUID()},payload});
  const published=await contact({version:0,uid:'host-private-uid',roleName:'发起人'});
  expect(published.statusCode).toBe(201);
  expect(JSON.stringify((await read(one,member,'applications')).json().data.hostGrant)).toContain('host-private-uid');
  expect(JSON.stringify((await read(one,pending,'applications')).json().data)).not.toContain('host-private-uid');
  expect(JSON.stringify((await read(two,member,'applications')).json().data)).not.toContain('host-private-uid');
  expect((await action(one,host,{action:'remove',applicationId:application.id,version:2})).statusCode).toBe(201);
  expect(JSON.stringify((await read(one,member,'applications')).json().data)).not.toContain('host-private-uid');
  expect((await contact({version:1})).statusCode).toBe(201);
  expect(JSON.stringify((await read(one,host,'applications')).json().data)).not.toContain('host-private-uid');
 });

 it('拉黑并解除拉黑后原成员关系不会恢复，可将释放的名额批准给其他人',async()=>{
  const host=await actor(),member=await actor(),other=await actor(),id=await create(host,2);
  const application=await apply(id,member),waiting=await apply(id,other);
  await approve(id,host,application.id);
  await blockUser(fixture.db,{actorId:host.id,targetId:member.id});
  await unblockUser(fixture.db,{actorId:host.id,targetId:member.id});
  expect((await read(id,member,'messages')).statusCode).toBe(404);
  const row=await fixture.db.query('SELECT status,identity_grant FROM recruitment_applications WHERE id=$1',[application.id]);
  expect(row.rows[0]).toMatchObject({status:'REMOVED',identity_grant:null});
  await approve(id,host,waiting.id);
  expect((await read(id,other,'members')).statusCode).toBe(200);
 });

 for(const status of ['RESTRICTED','DELETION_PENDING'] as const){
  it(`账号转为 ${status} 时撤销成员资格和资料授权`,async()=>{
   const host=await actor(),member=await actor(),id=await create(host);
   const application=await apply(id,member);await approve(id,host,application.id);
   await fixture.db.query('UPDATE users SET status=$2 WHERE id=$1',[member.id,status]);
   const row=await fixture.db.query('SELECT status,identity_grant FROM recruitment_applications WHERE id=$1',[application.id]);
   expect(row.rows[0]).toMatchObject({status:'REMOVED',identity_grant:null});
   expect((await fixture.db.query('SELECT accepted_count FROM recruitments WHERE id=$1',[id])).rows[0]).toMatchObject({accepted_count:0});
   expect((await read(id,member,'messages')).statusCode).toBe(401);
  });
 }
 it('注销会关闭本人尚无报名的未到期招募，恢复账号后招募保持关闭',async()=>{
  const host=await actor(),id=await create(host);
  await fixture.db.query("UPDATE users SET status='DELETION_PENDING' WHERE id=$1",[host.id]);
  const closed=await fixture.db.query('SELECT closed_at FROM recruitments WHERE id=$1',[id]);
  expect((closed.rows[0] as {closed_at:Date|null}).closed_at).not.toBeNull();
  await fixture.db.query("UPDATE users SET status='ACTIVE' WHERE id=$1",[host.id]);
  const restored=await fixture.db.query('SELECT closed_at FROM recruitments WHERE id=$1',[id]);
  expect((restored.rows[0] as {closed_at:Date|null}).closed_at).not.toBeNull();
 });
});
