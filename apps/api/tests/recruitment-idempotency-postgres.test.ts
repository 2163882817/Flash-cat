import {afterAll,beforeAll,expect,it} from 'vitest';
import {randomBytes,randomUUID} from 'node:crypto';
import {blockUser,createStoredSession} from '@lumi/database';
import {createAuthDatabase} from '../src/identity/auth-database.js';
import type {AuthDatabase,AuthSettings} from '../src/identity/auth-types.js';
import {EmailAuthService} from '../src/identity/email-auth.js';
import {createCredentialIssuer} from '../src/identity/credentials.js';
import {RecruitmentModule,RecruitmentService} from '../src/recruitments/recruitments.js';
import {createApiApplication} from '../src/application.js';

const databaseUrl=process.env.LUMI_RECRUITMENT_TEST_DATABASE_URL;
const settings:AuthSettings={channel:'smtp',namespace:'local',environment:'test',secureCookie:false,
 origins:['http://127.0.0.1:5173'],policy:{userAgreementVersion:'v1',privacyPolicyVersion:'v1',userAgreementUrl:'/terms',privacyPolicyUrl:'/privacy'},
 encryptionKey:randomBytes(32),lookupKey:randomBytes(32),credentialKey:randomBytes(32),otpKey:randomBytes(32),sourceKey:randomBytes(32),csrfKey:randomBytes(32)};
let db1:AuthDatabase,db2:AuthDatabase,app1:Awaited<ReturnType<typeof createApiApplication>>,app2:typeof app1;
let auth:EmailAuthService,platform:string,server:string;
const issuer=createCredentialIssuer({namespace:'local',activeKeyId:'v1',keys:[{id:'v1',secret:settings.credentialKey}]});
async function actor(){
 const id=randomUUID(),credential=issuer.issue('WEB_SESSION');
 await db1.query('INSERT INTO users(id) VALUES($1)',[id]);
 await db1.query('INSERT INTO profiles(user_id,nickname) VALUES($1,$2)',[id,'隔离用户']);
 await createStoredSession(db1,{userId:id,deviceId:randomUUID(),refreshHash:credential.storageHash(),lifetimeSeconds:3600});
 const csrf=auth.configuration().csrfToken;
 return {id,headers:{origin:settings.origins[0],'x-csrf-token':csrf,cookie:`lumi_csrf=${csrf}; lumi_session=${credential.reveal()}`,'x-expected-account':id}};
}

beforeAll(async()=>{
 if(!databaseUrl)return;
 const parsed=new URL(databaseUrl);
 if(!['127.0.0.1','localhost','[::1]'].includes(parsed.hostname)||parsed.pathname!=='/lumi_s6_test')throw Error('需使用本机独立 lumi_s6_test 测试数据库');
 db1=await createAuthDatabase({driver:'postgres',url:databaseUrl,environment:'test'});
 db2=await createAuthDatabase({driver:'postgres',url:databaseUrl,environment:'test'});
 const seed=randomBytes(32);
 auth=new EmailAuthService(db1,{async send(){throw Error('external mail forbidden');}},settings);
 const auth2=new EmailAuthService(db2,{async send(){throw Error('external mail forbidden');}},settings);
 app1=await createApiApplication(RecruitmentModule.configure(new RecruitmentService(db1,auth,seed)));
 app2=await createApiApplication(RecruitmentModule.configure(new RecruitmentService(db2,auth2,seed)));
 platform=randomUUID();server=randomUUID();
 await db1.query('INSERT INTO game_platforms(id,name) VALUES($1,$2)',[platform,'隔离平台'+platform]);
 await db1.query('INSERT INTO game_servers(id,platform_id,name) VALUES($1,$2,$3)',[server,platform,'隔离区']);
},30000);

it.skipIf(!databaseUrl)('真实 PostgreSQL 并发审批与拉黑后不保留成员权限或占用名额',async()=>{
 const host=await actor(),member=await actor();
 const created=await app1.inject({method:'POST',url:'/api/v1/recruitments',headers:{...host.headers,'idempotency-key':randomUUID()},payload:{title:'拉黑并发测试',target:'ACTIVITY',platformId:platform,scope:'SERVER',serverId:server,totalSlots:2,deadlineAt:new Date(Date.now()+86400000).toISOString(),startsAt:null,requirements:'测试'}});
 expect(created.statusCode).toBe(201);
 const id=created.json().data.id,url=`/api/v1/recruitments/${id}/applications`;
 const applied=await app1.inject({method:'POST',url,headers:{...member.headers,'idempotency-key':randomUUID()},payload:{action:'apply',version:0,note:'申请',uid:'private-uid'}});
 expect(applied.statusCode).toBe(201);
 const applicationId=applied.json().data.id;
 const [approval,blocked]=await Promise.all([
  app1.inject({method:'POST',url,headers:{...host.headers,'idempotency-key':randomUUID()},payload:{action:'approve',version:1,applicationId}}),
  blockUser(db2,{actorId:host.id,targetId:member.id}),
 ]);
 expect([201,403,409]).toContain(approval.statusCode);
 expect(blocked).toBe(true);
 const saved=await db1.query('SELECT status,identity_grant FROM recruitment_applications WHERE id=$1',[applicationId]);
 expect(['REMOVED','WITHDRAWN']).toContain((saved.rows[0] as {status:string}).status);
 expect((saved.rows[0] as {identity_grant:string|null}).identity_grant).toBeNull();
 expect((await db1.query('SELECT accepted_count FROM recruitments WHERE id=$1',[id])).rows[0]).toMatchObject({accepted_count:0});
 expect((await app1.inject({method:'GET',url:`/api/v1/recruitments/${id}/messages`,headers:member.headers})).statusCode).toBe(404);
},30000);
afterAll(async()=>{await app1?.close();await app2?.close();await db1?.close();await db2?.close();});

it.skipIf(!databaseUrl)('真实 PostgreSQL 独立连接对最后名额及同键请求进行并发控制',async()=>{
 const owner=await actor(),a=await actor(),b=await actor();
 const created=await app1.inject({method:'POST',url:'/api/v1/recruitments',headers:{...owner.headers,'idempotency-key':randomUUID()},payload:{title:'并发测试',target:'ACTIVITY',platformId:platform,scope:'SERVER',serverId:server,totalSlots:2,deadlineAt:new Date(Date.now()+86400000).toISOString(),startsAt:null,requirements:'测试'}});
 expect(created.statusCode).toBe(201);
 const id=created.json().data.id,url=`/api/v1/recruitments/${id}/applications`;
 const key=randomUUID(),body={action:'apply',version:0,note:'并发申请'};
 const same=await Promise.all([app1.inject({method:'POST',url,headers:{...a.headers,'idempotency-key':key},payload:body}),app2.inject({method:'POST',url,headers:{...a.headers,'idempotency-key':key},payload:body})]);
 expect(same.map(response=>response.statusCode)).toEqual([201,201]);
 expect(same[0].json().data).toEqual(same[1].json().data);
 const first=same[0].json().data;
 const secondResponse=await app1.inject({method:'POST',url,headers:{...b.headers,'idempotency-key':randomUUID()},payload:{...body,note:'第二位'}});
 expect(secondResponse.statusCode).toBe(201);
 const second=secondResponse.json().data;
 const firstKey=randomUUID(),secondKey=randomUUID();
 const approvalBodies=[{action:'approve',version:1,applicationId:first.id},{action:'approve',version:1,applicationId:second.id}];
 const approvalKeys=[firstKey,secondKey];
 const approvals=await Promise.all([
  app1.inject({method:'POST',url,headers:{...owner.headers,'idempotency-key':firstKey},payload:approvalBodies[0]}),
  app2.inject({method:'POST',url,headers:{...owner.headers,'idempotency-key':secondKey},payload:approvalBodies[1]}),
 ]);
 expect(approvals.map(response=>response.statusCode).sort()).toEqual([201,409]);
 const counts=await db1.query("SELECT status,count(*)::int AS count FROM recruitment_applications WHERE recruitment_id=$1 GROUP BY status ORDER BY status",[id]);
 expect(counts.rows).toEqual([{status:'APPROVED',count:1},{status:'PENDING',count:1}]);
 const history=await db1.query('SELECT count(*)::int AS count FROM application_events WHERE application_id=$1',[first.id]);
 expect((history.rows[0] as {count:number}).count).toBe(approvals[0].statusCode===201?2:1);
 const winner=approvals[0].statusCode===201?0:1,loser=1-winner;
 const winnerActor=winner===0?a:b;
 const left=await app1.inject({method:'POST',url,headers:{...winnerActor.headers,'idempotency-key':randomUUID()},payload:{action:'leave',version:2}});
 expect(left.statusCode).toBe(201);
 expect(left.json().data).toMatchObject({status:'LEFT',version:3});
 const replay=await app2.inject({method:'POST',url,headers:{...owner.headers,'idempotency-key':approvalKeys[winner]},payload:approvalBodies[winner]});
 expect(replay.statusCode).toBe(201);
 expect(replay.json().data).toEqual(approvals[winner].json().data);
 const retry=await app2.inject({method:'POST',url,headers:{...owner.headers,'idempotency-key':approvalKeys[loser]},payload:approvalBodies[loser]});
 expect(retry.statusCode).toBe(201);
 expect(retry.json().data).toMatchObject({status:'APPROVED',version:2});
 const final=await db1.query('SELECT status,version FROM recruitment_applications WHERE id=$1',[approvalBodies[winner].applicationId]);
 expect(final.rows).toEqual([{status:'LEFT',version:3}]);
 const finalCounts=await db1.query('SELECT status,count(*)::int AS count FROM recruitment_applications WHERE recruitment_id=$1 GROUP BY status ORDER BY status',[id]);
 expect(finalCounts.rows).toEqual([{status:'APPROVED',count:1},{status:'LEFT',count:1}]);
},30000);
