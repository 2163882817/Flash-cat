import {afterAll,beforeAll,describe,expect,it} from 'vitest';
import {randomUUID} from 'node:crypto';
import {publishGameplayRuleset} from '@lumi/database';
import type {EmailAuthService} from '../src/identity/email-auth.js';
import {createSearchFixture} from './fixtures/public-search.js';
import {LineupInteractionService,LineupInteractionModule} from '../src/lineups/lineup-interactions.js';
import {createApiApplication} from '../src/application.js';

// Synthetic records live only in the isolated PGlite fixture.
let fixture:Awaited<ReturnType<typeof createSearchFixture>>,service:LineupInteractionService;
let author:string,alice:string,bob:string,entry:string,publication:string,reviewer:string,ruleId:string,lineup:string,unapproved:string;
const evidence={sourceUrl:'https://example.test/rules',checkedAt:'2020-01-01T00:00:00Z',verifiedBy:'tester_one',reviewedBy:'tester_two',reason:'synthetic'};
const definition=()=>({schemaVersion:1,gameplayId:'synthetic-mode',gameVersion:null,slots:[{key:'main',label:'主位',required:true,allowedCharacters:[{entryId:entry,formId:null}]}],maxCopiesPerEntry:1,buildFields:[]});
const payload=(title:string)=>({gameplayId:'synthetic-mode',rulesetId:ruleId,gameVersion:null,title,strategy:'测试思路',season:'',stage:'',investment:'UNSPECIFIED',investmentNotes:'',sequence:'',limitations:'',testingNotes:'',slots:[{slotKey:'main',entryId:entry,formId:null,build:{},notes:''}],alternatives:[],relatedPostId:null});
async function createLineup(approved=true){const id=randomUUID();await fixture.db.query('INSERT INTO lineups(id,author_id) VALUES($1,$2)',[id,author]);await addRevision(id,1,approved);return id;}
async function addRevision(id:string,n:number,approved=true){const r=await fixture.db.query('INSERT INTO lineup_revisions(lineup_id,revision_no,draft_version,ruleset_id,payload,catalog_publications) VALUES($1,$2,$2,$3,$4,$5) RETURNING id',[id,n,ruleId,JSON.stringify(payload('测试阵容 '+n)),JSON.stringify({[entry]:publication})]);const revisionId=(r.rows[0] as {id:string}).id;if(approved)await fixture.db.query("INSERT INTO lineup_review_decisions(revision_id,admin_id,state,reason) VALUES($1,$2,'APPROVED','隔离审核')",[revisionId,reviewer]);return revisionId;}
beforeAll(async()=>{
 fixture=await createSearchFixture();author=await fixture.user();alice=await fixture.user();bob=await fixture.user();entry=fixture.catalogIds[0]!;publication=await fixture.publishCatalog(entry);
 const r=await fixture.db.query("SELECT id FROM admin_accounts WHERE login_name='search-test-moderator'",[]);reviewer=(r.rows[0] as {id:string}).id;
 ruleId=(await publishGameplayRuleset(fixture.db,{definition:definition(),evidence,expectedVersion:0})).id;
 lineup=await createLineup();unapproved=await createLineup(false);
 const auth={readCookie:(cookie:string|undefined)=>cookie,session:async(cookie:string|undefined)=>cookie?{id:cookie}:null,authorize:()=>{}} as unknown as EmailAuthService;
 service=new LineupInteractionService(fixture.db,auth);
},120000);
afterAll(async()=>{await fixture?.close();});

describe('阵容收藏和有帮助',()=>{
 it('收藏按账号隔离，版本冲突和同请求重放安全',async()=>{
  expect(await service.bookmark(lineup,alice,alice,{active:true,expectedVersion:0})).toMatchObject({active:true,version:1});
  expect(await service.bookmark(lineup,alice,alice,{active:true,expectedVersion:0})).toMatchObject({active:true,version:1});
  await expect(service.bookmark(lineup,alice,alice,{active:false,expectedVersion:0})).rejects.toMatchObject({status:409});
  expect((await service.read(lineup,alice,alice)).bookmark).toMatchObject({active:true,version:1});
  expect((await service.read(lineup,bob,bob)).bookmark.active).toBe(false);
  expect((await service.list(alice,alice,{})).items.map(item=>item.id)).toContain(lineup);
  expect((await service.list(bob,bob,{})).items).toEqual([]);
  await expect(service.bookmark(unapproved,alice,alice,{active:true,expectedVersion:0})).rejects.toMatchObject({status:404});
 });
 it('有帮助按阵容计一次，不能自评并跨修订保持',async()=>{
  await expect(service.markHelpful(lineup,author,author)).rejects.toMatchObject({status:403});
  expect(await service.markHelpful(lineup,alice,alice)).toMatchObject({marked:true,count:1});
  expect(await service.markHelpful(lineup,alice,alice)).toMatchObject({marked:true,count:1});
  await addRevision(lineup,2);
  expect(await service.markHelpful(lineup,bob,bob)).toMatchObject({marked:true,count:2});
  expect((await service.read(lineup,alice,alice)).helpful).toMatchObject({marked:true,count:2});
  await expect(service.markHelpful(unapproved,alice,alice)).rejects.toMatchObject({status:404});
 });
 it('停用或拉黑投票者不计入数量，拉黑作者阻止新增正向操作',async()=>{
  await fixture.db.query("UPDATE users SET status='RESTRICTED' WHERE id=$1",[bob]);
  expect((await service.read(lineup,alice,alice)).helpful.count).toBe(1);
  await fixture.db.query('INSERT INTO blocks(blocker_id,blocked_id) VALUES($1,$2)',[author,alice]);
  expect((await service.read(lineup)).helpful.count).toBe(0);
  const other=await fixture.user();await fixture.db.query('INSERT INTO blocks(blocker_id,blocked_id) VALUES($1,$2)',[author,other]);
  await expect(service.markHelpful(lineup,other,other)).rejects.toMatchObject({status:403});
  await expect(service.bookmark(lineup,other,other,{active:true,expectedVersion:0})).rejects.toMatchObject({status:403});
 });
 it('不可见收藏保留占位并允许移除',async()=>{
  const page=await service.list(alice,alice,{});expect(page.items).toContainEqual(expect.objectContaining({id:lineup,lineup:null}));
  expect(await service.bookmark(lineup,alice,alice,{active:false,expectedVersion:1})).toMatchObject({active:false,version:2});
  expect((await service.list(alice,alice,{})).items).toEqual([]);
 });
});


it('HTTP 路由检查会话、来源和 CSRF',async()=>{
 const {randomBytes}=await import('node:crypto');
 const {EmailAuthService:RealAuth}=await import('../src/identity/email-auth.js');
 const {createCredentialIssuer}=await import('../src/identity/credentials.js');
 const {createStoredSession}=await import('@lumi/database');
 const settings={channel:'smtp' as const,namespace:'local' as const,environment:'test' as const,secureCookie:false,origins:['http://127.0.0.1:5173'],policy:{userAgreementVersion:'v1',privacyPolicyVersion:'v1',userAgreementUrl:'/terms',privacyPolicyUrl:'/privacy'},encryptionKey:randomBytes(32),lookupKey:randomBytes(32),credentialKey:randomBytes(32),otpKey:randomBytes(32),sourceKey:randomBytes(32),csrfKey:randomBytes(32)};
 const auth=new RealAuth(fixture.db,{async send(){throw Error('unexpected');}},settings);
 const user=await fixture.user(),issuer=createCredentialIssuer({namespace:'local',activeKeyId:'v1',keys:[{id:'v1',secret:settings.credentialKey}]}),credential=issuer.issue('WEB_SESSION');
 await createStoredSession(fixture.db,{userId:user,deviceId:randomUUID(),refreshHash:credential.storageHash(),lifetimeSeconds:3600});
 const csrf=auth.configuration().csrfToken,cookie=`lumi_session=${credential.reveal()}; lumi_csrf=${csrf}`;
 const app=await createApiApplication(LineupInteractionModule.configure(new LineupInteractionService(fixture.db,auth)));
 try{
  const read=await app.inject({method:'GET',url:`/api/v1/lineups/${lineup}/interactions`});expect(read.statusCode).toBe(200);expect(read.json().data.bookmark.active).toBe(false);
  expect((await app.inject({method:'GET',url:'/api/v1/me/lineup-bookmarks',headers:{'x-expected-account':user}})).statusCode).toBe(401);
  const headers={cookie,origin:settings.origins[0],'x-csrf-token':csrf,'x-expected-account':user};
  const target=`/api/v1/lineups/${lineup}/bookmark`,body={active:true,expectedVersion:0};
  expect((await app.inject({method:'PUT',url:target,headers:{...headers,origin:'https://bad.test'},payload:body})).statusCode).toBe(403);
  expect((await app.inject({method:'PUT',url:target,headers:{...headers,'x-csrf-token':'bad'},payload:body})).statusCode).toBe(403);
  const saved=await app.inject({method:'PUT',url:target,headers,payload:body});expect(saved.statusCode).toBe(200);
  const list=await app.inject({method:'GET',url:'/api/v1/me/lineup-bookmarks',headers:{cookie,'x-expected-account':user}});
  expect(list.statusCode).toBe(200);expect(list.headers['cache-control']).toContain('no-store');expect(list.json().data.items[0].id).toBe(lineup);
 }finally{await app.close();}
});
