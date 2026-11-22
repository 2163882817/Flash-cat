import {afterAll,beforeAll,describe,expect,it} from 'vitest';
import {randomBytes,randomUUID} from 'node:crypto';
import {createStoredSession} from '@lumi/database';
import {EmailAuthService} from '../src/identity/email-auth.js';
import type {AuthSettings} from '../src/identity/auth-types.js';
import {createCredentialIssuer} from '../src/identity/credentials.js';
import {RecruitmentService,RecruitmentModule} from '../src/recruitments/recruitments.js';
import {createSearchFixture} from './fixtures/public-search.js';
import {createApiApplication} from '../src/application.js';

// Synthetic platform and server IDs are used only in isolated PGlite.
let fixture:Awaited<ReturnType<typeof createSearchFixture>>,service:RecruitmentService;
let owner:string,other:string,platform:string,platform2:string,server:string,server2:string;
const future=(hours:number)=>new Date(Date.now()+hours*3600000).toISOString();
const payload=()=>({title:'隔离招募',target:'ACTIVITY',platformId:platform,scope:'SERVER',serverId:server,totalSlots:3,deadlineAt:future(24),startsAt:null,requirements:'测试要求'});
beforeAll(async()=>{
 fixture=await createSearchFixture();owner=await fixture.user();other=await fixture.user();platform=randomUUID();platform2=randomUUID();server=randomUUID();server2=randomUUID();
 await fixture.db.query('INSERT INTO game_platforms(id,name,active) VALUES($1,$2,true),($3,$4,true)',[platform,'测试平台甲',platform2,'测试平台乙']);
 await fixture.db.query('INSERT INTO game_servers(id,platform_id,name,active) VALUES($1,$2,$3,true),($4,$5,$6,true)',[server,platform,'测试区甲',server2,platform2,'测试区乙']);
 const auth={readCookie:(cookie:string|undefined)=>cookie,session:async(cookie:string|undefined)=>cookie?{id:cookie}:null,authorize:()=>{}} as unknown as EmailAuthService;
 service=new RecruitmentService(fixture.db,auth);
},120000);
afterAll(async()=>{await fixture?.close();});

describe('招募创建及公开读取',()=>{
 it('提交可安全重试，同一键修改内容冲突',async()=>{
  const body=payload(),key=randomUUID();
  const created=await service.create(owner,owner,body,key);
  expect(await service.create(owner,owner,body,key)).toEqual(created);
  await expect(service.create(owner,owner,{...body,title:'变更标题'},key)).rejects.toMatchObject({status:409});
  const otherCreated=await service.create(other,other,body,key);expect(otherCreated.id).not.toBe(created.id);
  expect(await service.read(created.id)).toMatchObject({id:created.id,title:'隔离招募'});
 });
 it('跨服能力须单独核实，区服必须属于选择的平台',async()=>{
  const cross={...payload(),scope:'CROSS_SERVER',serverId:null};
  await expect(service.create(owner,owner,cross,randomUUID())).rejects.toMatchObject({status:422});
  await fixture.db.query('INSERT INTO recruitment_crossplay(target,platform_id,source_url,verified_at) VALUES($1,$2,$3,$4)',['ACTIVITY',platform,'https://example.test/crossplay','2020-01-01T00:00:00Z']);
  const created=await service.create(owner,owner,cross,randomUUID());expect(created.id).toBeTruthy();
  await expect(service.create(owner,owner,{...cross,platformId:platform2},randomUUID())).rejects.toMatchObject({status:422});
  await expect(service.create(owner,owner,{...payload(),serverId:server2},randomUUID())).rejects.toMatchObject({status:422});
  expect((await service.create(owner,owner,{...payload(),scope:'UNKNOWN',serverId:null},randomUUID())).id).toBeTruthy();
 });
 it('截止时间与人数边界和输入字段校验',async()=>{
  const invalid=[{deadlineAt:future(-1)},{deadlineAt:future(24*8)},{deadlineAt:future(3),startsAt:future(2)},{totalSlots:1},{totalSlots:101},{title:'x'},{requirements:''}];
  for(const change of invalid)await expect(async()=>service.create(owner,owner,{...payload(),...change},randomUUID())).rejects.toMatchObject({status:expect.any(Number)});
 });
 it('公开列表按目标、平台和区服筛选，停用作者不可见',async()=>{
  const body={...payload(),target:'FRIENDS',title:'好友互动测试'},created=await service.create(other,other,body,randomUUID());
  const list=await service.list({target:'FRIENDS'});expect(list.items.map(item=>item.id)).toContain(created.id);
  expect((await service.list({target:'GUILD'})).items.map(item=>item.id)).not.toContain(created.id);
  expect((await service.list({platformId:platform2})).items.map(item=>item.id)).not.toContain(created.id);
  await fixture.db.query("UPDATE users SET status='DELETION_PENDING' WHERE id=$1",[other]);
  await expect(service.read(created.id)).rejects.toMatchObject({status:404});
  expect((await service.list({target:'FRIENDS'})).items.map(item=>item.id)).not.toContain(created.id);
 });
});

it('HTTP 路由验证 CSRF、登录和公开字典、列表及详情',async()=>{
 const settings:AuthSettings={channel:'smtp',namespace:'local',environment:'test',secureCookie:false,
  origins:['http://127.0.0.1:5173'],policy:{userAgreementVersion:'v1',privacyPolicyVersion:'v1',userAgreementUrl:'/terms',privacyPolicyUrl:'/privacy'},
  encryptionKey:randomBytes(32),lookupKey:randomBytes(32),credentialKey:randomBytes(32),otpKey:randomBytes(32),sourceKey:randomBytes(32),csrfKey:randomBytes(32)};
 const auth=new EmailAuthService(fixture.db,{async send(){throw Error('external mail forbidden');}},settings);
 const app=await createApiApplication(RecruitmentModule.configure(new RecruitmentService(fixture.db,auth)));
 try{
  const issuer=createCredentialIssuer({namespace:'local',activeKeyId:'v1',keys:[{id:'v1',secret:settings.credentialKey}]});
  const credential=issuer.issue('WEB_SESSION');
  await createStoredSession(fixture.db,{userId:owner,deviceId:randomUUID(),refreshHash:credential.storageHash(),lifetimeSeconds:3600});
  const csrf=auth.configuration().csrfToken;
  const headers={origin:settings.origins[0],'x-csrf-token':csrf,cookie:`lumi_csrf=${csrf}; lumi_session=${credential.reveal()}`,'x-expected-account':owner,'idempotency-key':randomUUID()};
  const dictionary=await app.inject({method:'GET',url:'/api/v1/recruitments/dictionary'});
  expect(dictionary.statusCode).toBe(200);
  expect(dictionary.json().data.platforms).toEqual(expect.arrayContaining([expect.objectContaining({id:platform})]));
  expect((await app.inject({method:'POST',url:'/api/v1/recruitments',headers:{...headers,'x-csrf-token':'bad'},payload:payload()})).statusCode).toBe(403);
  expect((await app.inject({method:'POST',url:'/api/v1/recruitments',headers:{...headers,cookie:`lumi_csrf=${csrf}`},payload:payload()})).statusCode).toBe(401);
  const body=payload();
  const created=await app.inject({method:'POST',url:'/api/v1/recruitments',headers,payload:body});
  expect(created.statusCode).toBe(201);
  const item=created.json().data;
  expect(item).toMatchObject({title:body.title,platformId:platform,serverId:server});
  const list=await app.inject({method:'GET',url:`/api/v1/recruitments?target=${body.target}&platformId=${platform}`});
  expect(list.statusCode).toBe(200);
  expect(list.json().data.items).toEqual(expect.arrayContaining([expect.objectContaining({id:item.id})]));
  const detail=await app.inject({method:'GET',url:`/api/v1/recruitments/${item.id}`});
  expect(detail.statusCode).toBe(200);
  expect(detail.json().data).toMatchObject({id:item.id,title:body.title});
 }finally{await app.close();}
});

it('发起人通过 HTTP 编辑、关闭和另建招募，版本与时效约束生效',async()=>{
 const settings:AuthSettings={channel:'smtp',namespace:'local',environment:'test',secureCookie:false,
  origins:['http://127.0.0.1:5173'],policy:{userAgreementVersion:'v1',privacyPolicyVersion:'v1',userAgreementUrl:'/terms',privacyPolicyUrl:'/privacy'},
  encryptionKey:randomBytes(32),lookupKey:randomBytes(32),credentialKey:randomBytes(32),otpKey:randomBytes(32),sourceKey:randomBytes(32),csrfKey:randomBytes(32)};
 const auth=new EmailAuthService(fixture.db,{async send(){throw Error('external mail forbidden');}},settings);
 const app=await createApiApplication(RecruitmentModule.configure(new RecruitmentService(fixture.db,auth)));
 try{
  const stranger=await fixture.user();
  const issuer=createCredentialIssuer({namespace:'local',activeKeyId:'v1',keys:[{id:'v1',secret:settings.credentialKey}]});
  async function headersFor(userId:string){
   const credential=issuer.issue('WEB_SESSION');
   await createStoredSession(fixture.db,{userId,deviceId:randomUUID(),refreshHash:credential.storageHash(),lifetimeSeconds:3600});
   const csrf=auth.configuration().csrfToken;
   return {origin:settings.origins[0],'x-csrf-token':csrf,cookie:`lumi_csrf=${csrf}; lumi_session=${credential.reveal()}`,'x-expected-account':userId,'idempotency-key':randomUUID()};
  }
  const ownerHeaders=await headersFor(owner),strangerHeaders=await headersFor(stranger);
  const original=payload();
  const create=await app.inject({method:'POST',url:'/api/v1/recruitments',headers:ownerHeaders,payload:original});
  expect(create.statusCode).toBe(201);
  const id=create.json().data.id;
  const manageUrl=`/api/v1/recruitments/${id}/manage`;
  expect((await app.inject({method:'GET',url:manageUrl})).statusCode).toBe(401);
  expect((await app.inject({method:'GET',url:manageUrl,headers:strangerHeaders})).statusCode).toBe(404);
  expect((await app.inject({method:'GET',url:manageUrl,headers:{...ownerHeaders,'x-expected-account':stranger}})).statusCode).toBe(412);
  const manage=await app.inject({method:'GET',url:manageUrl,headers:ownerHeaders});
  expect(manage.statusCode).toBe(200);
  expect(manage.headers['cache-control']).toContain('no-store');
  expect(manage.headers['cache-control']).toContain('private');
  expect(manage.json().data).toMatchObject({id,version:1,closeReason:null,title:original.title});
  const changed={...original,title:'编辑后的招募',target:'FRIENDS',platformId:platform2,serverId:server2,totalSlots:6,
   deadlineAt:future(36),startsAt:future(40),requirements:'更新后的要求'};
  const editUrl=`/api/v1/recruitments/${id}/edit`;
  expect((await app.inject({method:'POST',url:editUrl,headers:strangerHeaders,payload:{version:1,input:changed}})).statusCode).toBe(404);
  const edit=await app.inject({method:'POST',url:editUrl,headers:ownerHeaders,payload:{version:1,input:changed}});
  expect([200,201]).toContain(edit.statusCode);
  expect(edit.json().data).toMatchObject({...changed,id,version:2});
  expect((await app.inject({method:'POST',url:editUrl,headers:ownerHeaders,payload:{version:1,input:original}})).statusCode).toBe(409);
  const invalid=await app.inject({method:'POST',url:editUrl,headers:ownerHeaders,payload:{version:2,input:{...changed,deadlineAt:future(49),startsAt:future(48)}}});
  expect([400,422]).toContain(invalid.statusCode);
  const wrongServer=await app.inject({method:'POST',url:editUrl,headers:ownerHeaders,payload:{version:2,input:{...changed,serverId:server}}});
  expect(wrongServer.statusCode).toBe(422);
  const closeUrl=`/api/v1/recruitments/${id}/close`;
  expect((await app.inject({method:'POST',url:closeUrl,headers:ownerHeaders,payload:{version:1,reason:'行程调整'}})).statusCode).toBe(409);
  expect((await app.inject({method:'POST',url:closeUrl,headers:strangerHeaders,payload:{version:2,reason:'行程调整'}})).statusCode).toBe(404);
  const closed=await app.inject({method:'POST',url:closeUrl,headers:ownerHeaders,payload:{version:2,reason:'行程调整'}});
  expect([200,201]).toContain(closed.statusCode);
  expect(closed.json().data).toMatchObject({id,version:3,closed:true,closeReason:'行程调整'});
  const repeated=await app.inject({method:'POST',url:closeUrl,headers:ownerHeaders,payload:{version:2,reason:'行程调整'}});
  expect([200,201]).toContain(repeated.statusCode);
  expect(repeated.json().data).toMatchObject({id,version:3,closeReason:'行程调整'});
  expect((await app.inject({method:'POST',url:closeUrl,headers:ownerHeaders,payload:{version:2,reason:'其他原因'}})).statusCode).toBe(409);
  const list=await app.inject({method:'GET',url:'/api/v1/recruitments?target=FRIENDS'});
  expect(list.json().data.items.map((item:{id:string})=>item.id)).not.toContain(id);
  const detail=await app.inject({method:'GET',url:`/api/v1/recruitments/${id}`});
  expect(detail.statusCode).toBe(200);
  expect(detail.json().data).toMatchObject({id,closed:true,open:false});
  expect(detail.json().data).not.toHaveProperty('closeReason');
  expect((await app.inject({method:'POST',url:editUrl,headers:ownerHeaders,payload:{version:3,input:changed}})).statusCode).toBe(409);
  const copy=await app.inject({method:'POST',url:'/api/v1/recruitments',headers:{...ownerHeaders,'idempotency-key':randomUUID()},payload:{...changed,deadlineAt:future(24),startsAt:null}});
  expect(copy.statusCode).toBe(201);
  expect(copy.json().data.id).not.toBe(id);
  const expired=copy.json().data.id;
  await fixture.db.query("UPDATE recruitments SET created_at=statement_timestamp()-interval '2 days',deadline_at=statement_timestamp()-interval '1 day' WHERE id=$1",[expired]);
  const expiredEdit=await app.inject({method:'POST',url:`/api/v1/recruitments/${expired}/edit`,headers:ownerHeaders,payload:{version:1,input:original}});
  expect(expiredEdit.statusCode).toBe(409);
  expect((await app.inject({method:'POST',url:`/api/v1/recruitments/${expired}/close`,headers:ownerHeaders,payload:{version:1,reason:'行程调整'}})).statusCode).toBe(409);
  const expiredDetail=await app.inject({method:'GET',url:`/api/v1/recruitments/${expired}`});
  expect(expiredDetail.json().data).toMatchObject({id:expired,open:false});
  const raceCreate=await app.inject({method:'POST',url:'/api/v1/recruitments',headers:{...ownerHeaders,'idempotency-key':randomUUID()},payload:original});
  const raceId=raceCreate.json().data.id;
  const competing=await Promise.all([
   app.inject({method:'POST',url:`/api/v1/recruitments/${raceId}/edit`,headers:ownerHeaders,payload:{version:1,input:changed}}),
   app.inject({method:'POST',url:`/api/v1/recruitments/${raceId}/close`,headers:ownerHeaders,payload:{version:1,reason:'结束招募'}}),
  ]);
  expect(competing.map(response=>response.statusCode).sort()).toEqual([201,409]);
 }finally{await app.close();}
},30000);
