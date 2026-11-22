import {afterAll,beforeAll,describe,expect,it} from 'vitest';
import {randomBytes,randomUUID} from 'node:crypto';
import {blockUser,createStoredSession,recordRoleGrant} from '@lumi/database';
import type {AuthSettings} from '../src/identity/auth-types.js';
import type {AdminSettings} from '../src/admin/admin-config.js';
import {EmailAuthService} from '../src/identity/email-auth.js';
import {createCredentialIssuer} from '../src/identity/credentials.js';
import {AdminAuthService,provisionAdmin} from '../src/admin/admin-service.js';
import {AdminRecruitmentMessageModule,AdminRecruitmentMessageService} from '../src/admin/admin-recruitment-messages.js';
import {RecruitmentModule,RecruitmentService} from '../src/recruitments/recruitments.js';
import {createSearchFixture} from './fixtures/public-search.js';
import {createApiApplication} from '../src/application.js';

const settings:AuthSettings={channel:'smtp',namespace:'local',environment:'test',secureCookie:false,
 origins:['http://127.0.0.1:5173'],policy:{userAgreementVersion:'v1',privacyPolicyVersion:'v1',userAgreementUrl:'/terms',privacyPolicyUrl:'/privacy'},
 encryptionKey:randomBytes(32),lookupKey:randomBytes(32),credentialKey:randomBytes(32),otpKey:randomBytes(32),sourceKey:randomBytes(32),csrfKey:randomBytes(32)};
const adminSettings:AdminSettings={enabled:true,origin:'http://127.0.0.1:5174',namespace:'local',secureCookie:false,sessionKey:randomBytes(32),signingKey:randomBytes(32)};
const issuer=createCredentialIssuer({namespace:'local',activeKeyId:'v1',keys:[{id:'v1',secret:settings.credentialKey}]});
let fixture:Awaited<ReturnType<typeof createSearchFixture>>,app:Awaited<ReturnType<typeof createApiApplication>>,backend:typeof app;
let auth:EmailAuthService,admin:AdminAuthService,platform:string,server:string;
let reviewerHeaders:Record<string,string>,unprivilegedHeaders:Record<string,string>;
async function actor(){
 const id=await fixture.user(),credential=issuer.issue('WEB_SESSION');
 await createStoredSession(fixture.db,{userId:id,deviceId:randomUUID(),refreshHash:credential.storageHash(),lifetimeSeconds:3600});
 const csrf=auth.configuration().csrfToken;
 return {id,headers:{origin:settings.origins[0],'x-csrf-token':csrf,cookie:`lumi_csrf=${csrf}; lumi_session=${credential.reveal()}`,'x-expected-account':id}};
}
type Actor=Awaited<ReturnType<typeof actor>>;
async function create(host:Actor){
 const r=await app.inject({method:'POST',url:'/api/v1/recruitments',headers:{...host.headers,'idempotency-key':randomUUID()},payload:{title:'协作隔离测试',target:'ACTIVITY',platformId:platform,scope:'SERVER',serverId:server,totalSlots:5,deadlineAt:new Date(Date.now()+86400000).toISOString(),startsAt:null,requirements:'测试'}});
 expect(r.statusCode).toBe(201);return r.json().data.id as string;
}
async function apply(id:string,member:Actor){
 const r=await app.inject({method:'POST',url:`/api/v1/recruitments/${id}/applications`,headers:{...member.headers,'idempotency-key':randomUUID()},payload:{action:'apply',version:0,note:'一起协作'}});
 expect(r.statusCode).toBe(201);return r.json().data;
}
async function decide(id:string,host:Actor,applicationId:string,action:'approve'|'reject'){
 const r=await app.inject({method:'POST',url:`/api/v1/recruitments/${id}/applications`,headers:{...host.headers,'idempotency-key':randomUUID()},payload:{action,version:1,applicationId}});
 expect(r.statusCode).toBe(201);return r.json().data;
}
const get=(id:string,who:Actor,endpoint:'members'|'messages')=>app.inject({method:'GET',url:`/api/v1/recruitments/${id}/${endpoint}`,headers:who.headers});
const send=(id:string,who:Actor,body:string,key=randomUUID())=>app.inject({method:'POST',url:`/api/v1/recruitments/${id}/messages`,headers:{...who.headers,'idempotency-key':key},payload:{body}});

beforeAll(async()=>{
 fixture=await createSearchFixture();platform=randomUUID();server=randomUUID();
 await fixture.db.query('INSERT INTO game_platforms(id,name) VALUES($1,$2)',[platform,'隔离协作平台']);
 await fixture.db.query('INSERT INTO game_servers(id,platform_id,name) VALUES($1,$2,$3)',[server,platform,'隔离协作区']);
 auth=new EmailAuthService(fixture.db,{async send(){throw Error('external mail forbidden');}},settings);
 admin=new AdminAuthService(fixture.db,adminSettings);
 app=await createApiApplication(RecruitmentModule.configure(new RecruitmentService(fixture.db,auth,randomBytes(32))));
 backend=await createApiApplication(AdminRecruitmentMessageModule.configure(new AdminRecruitmentMessageService(fixture.db,admin)),undefined,'api/admin/v1');
 async function reviewer(role:'OPERATOR'|'DATA_EDITOR',loginName:string){
  const user=await fixture.user();
  await recordRoleGrant(fixture.db,{userId:user,grantedById:user,roleCode:role,scope:'GLOBAL',grantReason:'隔离测试'});
  await provisionAdmin(fixture.db,{userId:user,loginName,password:'IsolatedReview#2026pass',reason:'隔离测试'});
  const result=await admin.login({loginName,password:'IsolatedReview#2026pass'},'127.0.0.1','isolated-test');
  const csrf=admin.configuration().csrfToken;
  return {origin:adminSettings.origin,'x-csrf-token':csrf,cookie:`lumi_admin_csrf=${csrf}; lumi_admin_session=${result.credential}`,'x-expected-admin':loginName};
 }
 reviewerHeaders=await reviewer('OPERATOR','collaboration-operator');
 unprivilegedHeaders=await reviewer('DATA_EDITOR','collaboration-editor');
},120000);
afterAll(async()=>{await backend?.close();await app?.close();await fixture?.close();});

describe('招募成员及审核留言',()=>{
 it('审核权限控制发布、驳回及隐藏，作者可查看本人驳回留言',async()=>{
  const host=await actor(),member=await actor(),id=await create(host);
  const application=await apply(id,member);await decide(id,host,application.id,'approve');
  const message=await send(id,member,'审核后可见');
  expect(message.statusCode).toBe(201);
  const messageId=message.json().data.id;
  const path='/api/admin/v1/recruitment-message-reviews';
  expect((await backend.inject({method:'GET',url:path})).statusCode).toBe(401);
  expect((await backend.inject({method:'GET',url:path,headers:unprivilegedHeaders})).statusCode).toBe(403);
  const queue=await backend.inject({method:'GET',url:path,headers:reviewerHeaders});
  expect(queue.statusCode).toBe(200);
  expect(queue.json().data.items).toEqual(expect.arrayContaining([expect.objectContaining({id:messageId,status:'PENDING_REVIEW'})]));
  const decision=(action:string,version:number)=>backend.inject({method:'POST',url:`${path}/${messageId}/${action}`,headers:reviewerHeaders,payload:{expectedVersion:version,reason:'隔离审核'}});
  expect((await decision('approve',1)).statusCode).toBe(200);
  expect((await get(id,host,'messages')).json().data.items).toEqual(expect.arrayContaining([expect.objectContaining({id:messageId,status:'PUBLISHED'})]));
  expect((await decision('hide',1)).statusCode).toBe(409);
  expect((await decision('hide',2)).statusCode).toBe(200);
  expect(JSON.stringify((await get(id,host,'messages')).json().data)).not.toContain('审核后可见');
  const rejected=await send(id,member,'等待驳回');
  const reject=await backend.inject({method:'POST',url:`${path}/${rejected.json().data.id}/reject`,headers:reviewerHeaders,payload:{expectedVersion:1,reason:'隔离驳回'}});
  expect(reject.statusCode).toBe(200);
  expect((await get(id,member,'messages')).json().data.items).toEqual(expect.arrayContaining([expect.objectContaining({id:rejected.json().data.id,status:'REJECTED',decisionReason:'隔离驳回'})]));
  expect(JSON.stringify((await get(id,host,'messages')).json().data)).not.toContain('等待驳回');
 });
 it('只有发起人和通过成员可读写，留言待审时仅作者可见',async()=>{
  const host=await actor(),member=await actor(),pending=await actor(),stranger=await actor(),id=await create(host);
  const application=await apply(id,member);
  await decide(id,host,application.id,'approve');
  const pendingApplication=await apply(id,pending);
  const applicationUrl=`/api/v1/recruitments/${id}/applications`;
  const pendingList=await app.inject({method:'GET',url:`${applicationUrl}?state=PENDING`,headers:host.headers});
  expect(pendingList.statusCode).toBe(200);
  expect(pendingList.json().data.items.map((item:{id:string})=>item.id)).toEqual([pendingApplication.id]);
  const approvedList=await app.inject({method:'GET',url:`${applicationUrl}?state=APPROVED`,headers:host.headers});
  expect(approvedList.json().data.items.map((item:{id:string})=>item.id)).toEqual([application.id]);
  expect((await app.inject({method:'GET',url:`${applicationUrl}?state=PENDING`,headers:member.headers})).statusCode).toBe(400);
  for(const who of [pending,stranger]){
   expect((await get(id,who,'members')).statusCode).toBe(404);
   expect((await get(id,who,'messages')).statusCode).toBe(404);
   expect((await send(id,who,'没有权限')).statusCode).toBe(404);
  }
  const members=await get(id,member,'members');
  expect(members.statusCode).toBe(200);
  expect(members.headers['cache-control']).toContain('no-store');
  expect((await app.inject({method:'GET',url:`/api/v1/recruitments/${id}/members`})).statusCode).toBe(401);
  expect((await get(id,{...member,headers:{...member.headers,'x-expected-account':host.id}},'messages')).statusCode).toBe(412);
  expect(members.json().data.items).toHaveLength(2);
  expect(members.json().data.items.filter((item:{host:boolean})=>item.host)).toHaveLength(1);
  expect((await app.inject({method:'POST',url:`/api/v1/recruitments/${id}/messages`,headers:member.headers,payload:{body:'缺少幂等键'}})).statusCode).toBe(400);
  expect((await send(id,member,'x'.repeat(501))).statusCode).toBe(400);
  const key=randomUUID(),first=await send(id,member,'等待审核的留言',key);
  expect(first.statusCode).toBe(201);
  expect(first.json().data.status).toBe('PENDING_REVIEW');
  expect((await send(id,member,'等待审核的留言',key)).json().data).toEqual(first.json().data);
  expect((await send(id,member,'修改了的留言',key)).statusCode).toBe(409);
  const own=await get(id,member,'messages'),peer=await get(id,host,'messages');
  expect(own.headers['cache-control']).toContain('no-store');
  expect(own.json().data.items).toEqual(expect.arrayContaining([expect.objectContaining({id:first.json().data.id,status:'PENDING_REVIEW'})]));
  expect(JSON.stringify(peer.json().data)).not.toContain('等待审核的留言');
 });

 it('截止后已通过成员仍可协作和退出，退出后立即失去访问',async()=>{
  const host=await actor(),member=await actor(),id=await create(host);
  const application=await apply(id,member);await decide(id,host,application.id,'approve');
  await fixture.db.query("UPDATE recruitments SET created_at=statement_timestamp()-interval '2 days',deadline_at=statement_timestamp()-interval '1 day' WHERE id=$1",[id]);
  expect((await get(id,member,'members')).statusCode).toBe(200);
  expect((await send(id,member,'活动协作留言')).statusCode).toBe(201);
  const leave=await app.inject({method:'POST',url:`/api/v1/recruitments/${id}/applications`,headers:{...member.headers,'idempotency-key':randomUUID()},payload:{action:'leave',version:2}});
  expect(leave.statusCode).toBe(201);
  expect((await get(id,member,'messages')).statusCode).toBe(404);
  expect((await send(id,member,'退出之后')).statusCode).toBe(404);
 });

 it('发起人拉黑成员以及关闭招募立即撤销协作访问',async()=>{
  const host=await actor(),member=await actor(),id=await create(host);
  const application=await apply(id,member);await decide(id,host,application.id,'approve');
  await blockUser(fixture.db,{actorId:host.id,targetId:member.id});
  expect((await get(id,member,'messages')).statusCode).toBe(404);
  const closing=await app.inject({method:'POST',url:`/api/v1/recruitments/${id}/close`,headers:host.headers,payload:{version:1,reason:'结束协作'}});
  expect(closing.statusCode).toBe(201);
  expect((await get(id,host,'members')).statusCode).toBe(404);
  expect((await send(id,host,'关闭之后')).statusCode).toBe(404);
 });
});
