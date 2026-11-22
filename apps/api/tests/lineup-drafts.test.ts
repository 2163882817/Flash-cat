import {afterAll,beforeAll,describe,expect,it} from 'vitest';
import {randomUUID} from 'node:crypto';
import {publishGameplayRuleset} from '@lumi/database';
import type {EmailAuthService} from '../src/identity/email-auth.js';
import {LineupDraftService} from '../src/lineups/lineup-draft.service.js';
import {createSearchFixture} from './fixtures/public-search.js';

// Only the isolated PGlite database and synthetic rules are used.
let fixture:Awaited<ReturnType<typeof createSearchFixture>>,service:LineupDraftService;
let owner:string,other:string,entry:string,unpublished:string,publication:string,rulesetId:string,postId:string;
const evidence={sourceUrl:'https://example.test/rule',checkedAt:'2020-01-01T00:00:00Z',verifiedBy:'test_one',reviewedBy:'test_two',reason:'synthetic'};
const definition=(version:string|null=null)=>({schemaVersion:1,gameplayId:'synthetic-mode',gameVersion:version,slots:[{key:'main',label:'Main',required:true,allowedCharacters:[{entryId:entry,formId:null},{entryId:unpublished,formId:null}]}],maxCopiesPerEntry:1,buildFields:[{key:'rank',label:'Rank',required:true,type:'integer',min:0,max:3}]});
const payload=()=>({gameplayId:'synthetic-mode',rulesetId,gameVersion:null,title:'测试阵容',strategy:'测试思路',slots:[{slotKey:'main',entryId:entry,formId:null,build:{rank:1}}],relatedPostId:postId});
const save=(actor:string,id:string,body:unknown,revision=0)=>service.save(actor,actor,id,body,revision?`"${revision}"`:undefined,revision?undefined:'*');
const status=(code:number)=>({status:code});
beforeAll(async()=>{
 fixture=await createSearchFixture();owner=await fixture.user();other=await fixture.user();
 [entry,unpublished]=fixture.catalogIds as [string,string];publication=await fixture.publishCatalog(entry);postId=await fixture.post('测试公开帖子');
 const auth={readCookie:(cookie:string|undefined)=>cookie,session:async(cookie:string|undefined)=>cookie?{id:cookie}:null,authorize:()=>{}} as unknown as EmailAuthService;
 service=new LineupDraftService(fixture.db,auth);
},120000);
afterAll(async()=>{await fixture?.close();});
describe('私人阵容草稿',()=>{
 it('未发布规则时拒绝编辑',async()=>{
  expect(await service.editorOptions(owner,owner)).toEqual({items:[]});
  rulesetId=randomUUID();await expect(save(owner,randomUUID(),payload())).rejects.toMatchObject(status(409));
 });
 it('保存和读取当前规则草稿并固定公开资料修订，隔离账户',async()=>{
  const ruleset=await publishGameplayRuleset(fixture.db,{definition:definition(),evidence,expectedVersion:0});rulesetId=ruleset.id;
  expect((await service.editorOptions(owner,owner)).items).toEqual([expect.objectContaining({id:rulesetId,version:1})]);
  const id=randomUUID(),created=await save(owner,id,payload());
  expect(created).toMatchObject({id,version:1,payload:expect.objectContaining({title:'测试阵容'})});
  expect(await service.read(owner,owner,id)).toMatchObject({id,version:1});
  const rows=await fixture.db.query('SELECT catalog_publications FROM lineup_drafts WHERE id=$1',[id]);
  expect(JSON.stringify((rows.rows[0] as {catalog_publications:unknown}).catalog_publications)).toContain(publication);
  await expect(service.read(other,other,id)).rejects.toMatchObject(status(404));
  expect((await service.list(owner,owner)).items.map(item=>item.id)).toContain(id);
  expect((await service.list(other,other)).items.map(item=>item.id)).not.toContain(id);
  await expect(service.read(undefined,owner,id)).rejects.toMatchObject(status(401));
  await expect(save(owner,id,payload())).rejects.toMatchObject(status(409));
  expect(await save(owner,id,{...payload(),title:'更新'},1)).toMatchObject({id,version:2});
  await expect(save(owner,id,payload(),1)).rejects.toMatchObject(status(409));
  await expect(service.remove(owner,owner,id,'"1"')).rejects.toMatchObject(status(409));
  await service.remove(owner,owner,id,'"2"');await expect(service.read(owner,owner,id)).rejects.toMatchObject(status(404));
 });
 it('拒绝规则不允许的槽位与养成、未公开资料、未核实形态和帖子',async()=>{
  const valid=payload();
  const cases=[
   {...valid,slots:[{...valid.slots[0],build:{rank:9}}]},
   {...valid,slots:[{...valid.slots[0],slotKey:'unknown'}]},
   {...valid,slots:[{...valid.slots[0],entryId:unpublished}]},
   {...valid,slots:[{...valid.slots[0],formId:randomUUID()}]},
   {...valid,relatedPostId:randomUUID()},
   {...valid,alternatives:[{...valid.slots[0],build:{rank:9}}]},
  ];
  for(const body of cases)await expect(save(owner,randomUUID(),body)).rejects.toMatchObject(status(422));
 });
 it('规则更新后拒绝旧规则写入',async()=>{
  const old=payload(),id=randomUUID();
  const stored=await save(owner,id,old);
  await publishGameplayRuleset(fixture.db,{definition:definition('synthetic-v2'),evidence,expectedVersion:1});
  await expect(save(owner,id,{...old,title:'不得保存'},1)).rejects.toMatchObject(status(409));
  expect(await service.read(owner,owner,id)).toEqual(stored);
  expect((await service.editorOptions(owner,owner)).items).toEqual([expect.objectContaining({version:2,gameVersion:'synthetic-v2'})]);
 });
});

it('编辑选项仅展示当前公开资料，不暴露来源证据和形态',async()=>{
 const hidden=fixture.catalogIds[2]!;
 await fixture.publishCatalog(hidden);
 await fixture.db.query('ALTER TABLE catalog_entries DISABLE TRIGGER catalog_pointer_guard',[]);
 try {await fixture.db.query('UPDATE catalog_entries SET published_publication_id=NULL WHERE id=$1',[hidden]);}
 finally {await fixture.db.query('ALTER TABLE catalog_entries ENABLE TRIGGER catalog_pointer_guard',[]);}
 const form=randomUUID();
 const alt={...definition(),gameplayId:'another-mode',slots:[{key:'main',label:'Main',required:true,allowedCharacters:[{entryId:entry,formId:null},{entryId:entry,formId:form},{entryId:unpublished,formId:null},{entryId:hidden,formId:null}]}]};
 const rule=await publishGameplayRuleset(fixture.db,{definition:alt,evidence,expectedVersion:0});
 const options=await service.editorOptions(owner,owner);
 const item=options.items.find(x=>x.id===rule.id);
 expect(item?.slots[0].characters).toEqual([{entryId:entry,name:'隔离资料1'}]);
 expect(JSON.stringify(options)).not.toContain(evidence.sourceUrl);
 expect(JSON.stringify(options)).not.toContain(evidence.verifiedBy);
 expect(JSON.stringify(options)).not.toContain(form);
 await expect(service.editorOptions(undefined,owner)).rejects.toMatchObject(status(401));
 await expect(service.editorOptions(other,owner)).rejects.toMatchObject(status(412));
});

it('HTTP 接口执行会话、来源和 CSRF 验证',async()=>{
 const {randomBytes}=await import('node:crypto');
 const {EmailAuthService:RealAuth}=await import('../src/identity/email-auth.js');
 const {createCredentialIssuer}=await import('../src/identity/credentials.js');
 const {createStoredSession}=await import('@lumi/database');
 const {createApiApplication}=await import('../src/application.js');
 const {LineupDraftModule}=await import('../src/lineups/lineup-draft.module.js');
 const settings={channel:'smtp' as const,namespace:'local' as const,environment:'test' as const,secureCookie:false,origins:['http://127.0.0.1:5173'],policy:{userAgreementVersion:'v1',privacyPolicyVersion:'v1',userAgreementUrl:'/terms',privacyPolicyUrl:'/privacy'},encryptionKey:randomBytes(32),lookupKey:randomBytes(32),credentialKey:randomBytes(32),otpKey:randomBytes(32),sourceKey:randomBytes(32),csrfKey:randomBytes(32)};
 const auth=new RealAuth(fixture.db,{async send(){throw Error('unexpected');}},settings);
 const issuer=createCredentialIssuer({namespace:'local',activeKeyId:'v1',keys:[{id:'v1',secret:settings.credentialKey}]});
 const credential=issuer.issue('WEB_SESSION');await createStoredSession(fixture.db,{userId:owner,deviceId:randomUUID(),refreshHash:credential.storageHash(),lifetimeSeconds:3600});
 const token=auth.configuration().csrfToken,cookie=`lumi_session=${credential.reveal()}; lumi_csrf=${token}`;
 const app=await createApiApplication(LineupDraftModule.configure(new LineupDraftService(fixture.db,auth)));
 try {
  const optionsUrl='/api/v1/me/lineup-drafts/editor-options';
  expect((await app.inject({method:'GET',url:optionsUrl,headers:{'x-expected-account':owner}})).statusCode).toBe(401);
  const optionResponse=await app.inject({method:'GET',url:optionsUrl,headers:{cookie,'x-expected-account':owner}});
  expect(optionResponse.statusCode).toBe(200);expect(optionResponse.json().data.items).toHaveLength(2);
  expect(optionResponse.headers['cache-control']).toContain('no-store');
  const id=randomUUID(),url=`/api/v1/me/lineup-drafts/${id}`;
  const rules=(await fixture.db.query("SELECT id FROM gameplay_rulesets WHERE gameplay_id='synthetic-mode' ORDER BY version DESC LIMIT 1",[])).rows[0] as {id:string};
  const data={...payload(),rulesetId:rules.id,gameVersion:'synthetic-v2'};
  const headers={origin:settings.origins[0],cookie,'x-csrf-token':token,'x-expected-account':owner,'if-none-match':'*'};
  expect((await app.inject({method:'PUT',url,headers:{...headers,origin:'https://evil.invalid'},payload:data})).statusCode).toBe(403);
  expect((await app.inject({method:'PUT',url,headers:{...headers,'x-csrf-token':'bad'},payload:data})).statusCode).toBe(403);
  const response=await app.inject({method:'PUT',url,headers,payload:data});expect(response.statusCode).toBe(200);expect(response.headers['cache-control']).toContain('no-store');
  expect((await app.inject({method:'GET',url,headers:{cookie,'x-expected-account':owner}})).json().data.id).toBe(id);
  expect((await app.inject({method:'GET',url,headers:{'x-expected-account':owner}})).statusCode).toBe(401);
  expect((await app.inject({method:'GET',url,headers:{cookie,'x-expected-account':other}})).statusCode).toBe(412);
  expect((await app.inject({method:'DELETE',url,headers:{...headers,'if-match':'"1"'}})).statusCode).toBe(200);
 } finally {await app.close();}
});




