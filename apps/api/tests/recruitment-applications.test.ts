import {afterAll,beforeAll,describe,expect,it} from 'vitest';
import {randomBytes,randomUUID} from 'node:crypto';
import {blockUser,createStoredSession} from '@lumi/database';
import {EmailAuthService} from '../src/identity/email-auth.js';
import type {AuthSettings} from '../src/identity/auth-types.js';
import {createCredentialIssuer} from '../src/identity/credentials.js';
import {RecruitmentModule,RecruitmentService} from '../src/recruitments/recruitments.js';
import {createSearchFixture} from './fixtures/public-search.js';
import {createApiApplication} from '../src/application.js';

const settings:AuthSettings={channel:'smtp',namespace:'local',environment:'test',secureCookie:false,
 origins:['http://127.0.0.1:5173'],policy:{userAgreementVersion:'v1',privacyPolicyVersion:'v1',userAgreementUrl:'/terms',privacyPolicyUrl:'/privacy'},
 encryptionKey:randomBytes(32),lookupKey:randomBytes(32),credentialKey:randomBytes(32),otpKey:randomBytes(32),sourceKey:randomBytes(32),csrfKey:randomBytes(32)};
let fixture:Awaited<ReturnType<typeof createSearchFixture>>;
let app:Awaited<ReturnType<typeof createApiApplication>>;
let platform:string,server:string;
const issuer=createCredentialIssuer({namespace:'local',activeKeyId:'v1',keys:[{id:'v1',secret:settings.credentialKey}]});

async function actor(){
 const id=await fixture.user(),credential=issuer.issue('WEB_SESSION');
 await createStoredSession(fixture.db,{userId:id,deviceId:randomUUID(),refreshHash:credential.storageHash(),lifetimeSeconds:3600});
 const csrf=auth.configuration().csrfToken;
 return {id,headers:{origin:settings.origins[0],'x-csrf-token':csrf,cookie:`lumi_csrf=${csrf}; lumi_session=${credential.reveal()}`,'x-expected-account':id,'idempotency-key':randomUUID()}};
}
type Actor=Awaited<ReturnType<typeof actor>>;
let auth:EmailAuthService;
async function create(owner:Actor,totalSlots=2){
 const response=await app.inject({method:'POST',url:'/api/v1/recruitments',headers:{...owner.headers,'idempotency-key':randomUUID()},payload:{title:'报名隔离测试',target:'ACTIVITY',platformId:platform,scope:'SERVER',serverId:server,totalSlots,deadlineAt:new Date(Date.now()+86400000).toISOString(),startsAt:null,requirements:'一起玩'}});
 expect(response.statusCode).toBe(201);
 return response.json().data.id as string;
}
const url=(id:string)=>`/api/v1/recruitments/${id}/applications`;
const read=(id:string,who:Actor)=>app.inject({method:'GET',url:url(id),headers:who.headers});
const write=(id:string,who:Actor,payload:Record<string,unknown>,key=randomUUID())=>app.inject({method:'POST',url:url(id),headers:{...who.headers,'idempotency-key':key},payload});

beforeAll(async()=>{
 fixture=await createSearchFixture();platform=randomUUID();server=randomUUID();
 await fixture.db.query('INSERT INTO game_platforms(id,name) VALUES($1,$2)',[platform,'隔离报名平台']);
 await fixture.db.query('INSERT INTO game_servers(id,platform_id,name) VALUES($1,$2,$3)',[server,platform,'隔离报名区']);
 auth=new EmailAuthService(fixture.db,{async send(){throw Error('external mail forbidden');}},settings);
 app=await createApiApplication(RecruitmentModule.configure(new RecruitmentService(fixture.db,auth,randomBytes(32))));
},120000);
afterAll(async()=>{await app?.close();await fixture?.close();});

describe('招募报名 HTTP',()=>{
 it('报名与审批按容量限制，授权信息仅自己和发起人可见',async()=>{
  const owner=await actor(),a=await actor(),b=await actor(),outsider=await actor(),id=await create(owner);
  expect((await app.inject({method:'GET',url:url(id)})).statusCode).toBe(401);
  expect((await read(id,{...a,headers:{...a.headers,'x-expected-account':b.id}})).statusCode).toBe(412);
  expect((await write(id,owner,{action:'apply',version:0,note:'自己报名'})).statusCode).toBe(403);
  const first=await write(id,a,{action:'apply',version:0,note:'第一位申请',roleName:'授权角色',uid:'private-uid-123'});
  expect(first.statusCode).toBe(201);
  const one=first.json().data;
  expect(one).toMatchObject({status:'PENDING',version:1});
  const stored=await fixture.db.query('SELECT identity_grant FROM recruitment_applications WHERE id=$1',[one.id]);
  expect(String((stored.rows[0] as {identity_grant:string}).identity_grant)).not.toContain('private-uid-123');
  const second=await write(id,b,{action:'apply',version:0,note:'第二位申请'});
  expect(second.statusCode).toBe(201);
  const two=second.json().data;
  expect(two).toMatchObject({status:'PENDING',version:1});
  const owned=(await read(id,owner)).json().data;
  expect(owned.owner).toBe(true);
  expect(owned.items).toEqual(expect.arrayContaining([expect.objectContaining({id:one.id,roleName:'授权角色',uid:'private-uid-123'})]));
  const third=(await read(id,outsider)).json().data;
  expect(third.items).toEqual([]);
  expect(JSON.stringify(third)).not.toContain('private-uid-123');
  const other=(await read(id,b)).json().data;
  expect(JSON.stringify(other)).not.toContain('private-uid-123');
  expect(JSON.stringify(other)).not.toContain('第一位申请');
  expect((await write(id,b,{action:'approve',applicationId:one.id,version:1})).statusCode).toBe(403);
  expect((await write(id,owner,{action:'approve',applicationId:randomUUID(),version:1})).statusCode).toBe(404);
  const approved=await write(id,owner,{action:'approve',applicationId:one.id,version:1});
  expect(approved.statusCode).toBe(201);
  expect(approved.json().data).toMatchObject({id:one.id,status:'APPROVED',version:2});
  expect((await app.inject({method:'GET',url:`/api/v1/recruitments/${id}`})).json().data.full).toBe(true);
  expect((await app.inject({method:'GET',url:'/api/v1/recruitments'})).json().data.items.map((item:{id:string})=>item.id)).not.toContain(id);
  expect((await write(id,owner,{action:'approve',applicationId:two.id,version:1})).statusCode).toBe(409);
  expect((await read(id,b)).json().data.items).toEqual(expect.arrayContaining([expect.objectContaining({id:two.id,status:'PENDING'})]));
  const left=await write(id,a,{action:'leave',version:2});
  expect(left.statusCode).toBe(201);
  expect(left.json().data).toMatchObject({status:'LEFT',version:3});
  const approvedSecond=await write(id,owner,{action:'approve',applicationId:two.id,version:1});
  expect(approvedSecond.statusCode).toBe(201);
  expect(approvedSecond.json().data.status).toBe('APPROVED');
  expect(JSON.stringify((await read(id,owner)).json().data)).not.toContain('private-uid-123');
  expect((await write(id,a,{action:'apply',version:3,note:'再次申请'})).statusCode).toBe(429);
 });

 it('撤回、拒绝、冷却和状态历史',async()=>{
  const owner=await actor(),a=await actor(),b=await actor(),id=await create(owner,3);
  const applied=(await write(id,a,{action:'apply',version:0,note:'我想参加'})).json().data;
  const withdrawn=await write(id,a,{action:'withdraw',version:1});
  expect(withdrawn.statusCode).toBe(201);
  expect(withdrawn.json().data).toMatchObject({id:applied.id,status:'WITHDRAWN',version:2});
  expect((await write(id,a,{action:'apply',version:2,note:'重新申请'})).statusCode).toBe(429);
  const history=(await read(id,a)).json().data;
  expect(JSON.stringify(history)).toContain('PENDING');
  expect(JSON.stringify(history)).toContain('WITHDRAWN');
  await fixture.db.query("UPDATE recruitment_applications SET updated_at=statement_timestamp()-interval '11 minutes' WHERE id=$1",[applied.id]);
  const again=await write(id,a,{action:'apply',version:2,note:'重新申请'});
  expect(again.statusCode).toBe(201);
  expect(again.json().data).toMatchObject({id:applied.id,status:'PENDING',version:3});
  expect(again.json().data.history.map((entry:{status:string})=>entry.status)).toEqual(['PENDING','WITHDRAWN','PENDING']);
  const second=(await write(id,b,{action:'apply',version:0,note:'报名说明'})).json().data;
  const rejected=await write(id,owner,{action:'reject',applicationId:second.id,version:1});
  expect(rejected.statusCode).toBe(201);
  expect(rejected.json().data).toMatchObject({status:'REJECTED',version:2});
  expect((await write(id,owner,{action:'approve',applicationId:second.id,version:1})).statusCode).toBe(409);
 });

 it('拉黑或过期后不能报名或审批',async()=>{
  const owner=await actor(),a=await actor(),b=await actor(),id=await create(owner,3);
  const application=(await write(id,a,{action:'apply',version:0,note:'申请'})).json().data;
  await blockUser(fixture.db,{actorId:owner.id,targetId:b.id});
  expect((await write(id,b,{action:'apply',version:0,note:'被拉黑的申请'})).statusCode).toBe(403);
  await fixture.db.query("UPDATE recruitments SET created_at=statement_timestamp()-interval '2 days',deadline_at=statement_timestamp()-interval '1 day' WHERE id=$1",[id]);
  expect((await write(id,owner,{action:'approve',applicationId:application.id,version:1})).statusCode).toBe(409);
  const c=await actor();
  expect((await write(id,c,{action:'apply',version:0,note:'过期申请'})).statusCode).toBe(409);
  expect((await read(id,a)).json().data.items[0].status).toBe('INVALID');
 });

 it('同一剩余名额的并发审批只能成功一次，反向拉黑阻止审批',async()=>{
  const owner=await actor(),a=await actor(),b=await actor(),id=await create(owner);
  const first=(await write(id,a,{action:'apply',version:0,note:'申请甲'})).json().data;
  const second=(await write(id,b,{action:'apply',version:0,note:'申请乙'})).json().data;
  const results=await Promise.all([
   write(id,owner,{action:'approve',applicationId:first.id,version:1}),
   write(id,owner,{action:'approve',applicationId:second.id,version:1}),
  ]);
  expect(results.map(result=>result.statusCode).sort()).toEqual([201,409]);
  const pending=results[0].statusCode===409?a:b;
  const pendingId=results[0].statusCode===409?first.id:second.id;
  await blockUser(fixture.db,{actorId:pending.id,targetId:owner.id});
  expect((await write(id,owner,{action:'approve',applicationId:pendingId,version:1})).statusCode).toBe(403);
 });

 it('幂等键必填，重复请求返回原回执，冲突和失败可安全处理',async()=>{
  const owner=await actor(),a=await actor(),id=await create(owner);
  const body={action:'apply',version:0,note:'幂等测试'},key=randomUUID();
  const {['idempotency-key']:_unused,...withoutKey}=a.headers;
  expect((await app.inject({method:'POST',url:url(id),headers:withoutKey,payload:body})).statusCode).toBe(400);
  const concurrent=await Promise.all([write(id,a,body,key),write(id,a,body,key)]);
  expect(concurrent.map(response=>response.statusCode)).toEqual([201,201]);
  const receipt=concurrent[0].json().data;
  expect(concurrent[1].json().data).toEqual(receipt);
  expect(receipt).toMatchObject({status:'PENDING',version:1});
  expect(receipt).not.toHaveProperty('note');
  expect(receipt).not.toHaveProperty('uid');
  expect((await write(id,a,{...body,note:'不同内容'},key)).statusCode).toBe(409);
  expect((await write(id,a,{...body,note:'  幂等测试  '},key)).json().data).toEqual(receipt);
  const failedKey=randomUUID();
  expect((await write(id,owner,{action:'approve',version:2,applicationId:receipt.id},failedKey)).statusCode).toBe(409);
  const approved=await write(id,owner,{action:'approve',version:1,applicationId:receipt.id},failedKey);
  expect(approved.statusCode).toBe(201);
  expect(approved.json().data).toMatchObject({status:'APPROVED',version:2});
  expect((await write(id,a,body,key)).json().data).toEqual(receipt);
  const events=await fixture.db.query('SELECT count(*)::int AS count FROM application_events WHERE application_id=$1',[receipt.id]);
  expect((events.rows[0] as {count:number}).count).toBe(2);
  await fixture.db.query("UPDATE recruitments SET created_at=statement_timestamp()-interval '2 days',deadline_at=statement_timestamp()-interval '1 day' WHERE id=$1",[id]);
  expect((await write(id,a,body,key)).json().data).toEqual(receipt);
 });

 it('同一幂等键可用于同一用户的不同动作',async()=>{
  const owner=await actor(),a=await actor(),id=await create(owner),key=randomUUID();
  const apply=await write(id,a,{action:'apply',version:0,note:'报名'},key);
  expect(apply.statusCode).toBe(201);
  const withdraw=await write(id,a,{action:'withdraw',version:1},key);
  expect(withdraw.statusCode).toBe(201);
  expect(withdraw.json().data).toMatchObject({id:apply.json().data.id,status:'WITHDRAWN',version:2});
 });

 it('过期的幂等记录不再回放旧回执，原键可用于新的有效请求',async()=>{
  const owner=await actor(),a=await actor(),id=await create(owner),key=randomUUID();
  const initial={action:'apply',version:0,note:'首次报名'};
  const first=await write(id,a,initial,key);
  expect(first.statusCode).toBe(201);
  const applicationId=first.json().data.id;
  expect((await write(id,a,{action:'withdraw',version:1})).statusCode).toBe(201);
  await fixture.db.query("UPDATE recruitment_application_requests SET expires_at=statement_timestamp()-interval '1 second' WHERE operator_id=$1 AND action='apply' AND request_key=$2",[a.id,key]);
  expect((await write(id,a,initial,key)).statusCode).toBe(409);
  await fixture.db.query("UPDATE recruitment_applications SET updated_at=statement_timestamp()-interval '11 minutes' WHERE id=$1",[applicationId]);
  const reapplied=await write(id,a,{action:'apply',version:2,note:'重新报名'},key);
  expect(reapplied.statusCode).toBe(201);
  expect(reapplied.json().data).toMatchObject({id:applicationId,status:'PENDING',version:3});
 });
});
