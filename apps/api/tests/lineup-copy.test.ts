import {afterAll,beforeAll,describe,expect,it} from 'vitest';
import {randomBytes,randomUUID} from 'node:crypto';
import {publishGameplayRuleset,recordRoleGrant} from '@lumi/database';
import type {EmailAuthService} from '../src/identity/email-auth.js';
import {LineupDraftService} from '../src/lineups/lineup-draft.service.js';
import {LineupDraftModule} from '../src/lineups/lineup-draft.module.js';
import {PublicLineupService} from '../src/lineups/public-lineup.js';
import {createSearchFixture} from './fixtures/public-search.js';
import {createApiApplication} from '../src/application.js';
import {AdminAuthService,provisionAdmin} from '../src/admin/admin-service.js';
import {AdminLineupReviewService} from '../src/admin/admin-lineup-review.js';

// Only synthetic records in the isolated PGlite fixture.
let fixture:Awaited<ReturnType<typeof createSearchFixture>>,drafts:LineupDraftService,publicLineups:PublicLineupService;
let author:string,recipient:string,other:string,entry:string,publication:string,reviewer:string,ruleId:string,postId:string,lineup:string,first:string,second:string,pending:string;
const evidence={sourceUrl:'https://example.test/rules',checkedAt:'2020-01-01T00:00:00Z',verifiedBy:'tester_one',reviewedBy:'tester_two',reason:'synthetic'};
const definition=(name='原槽位')=>({schemaVersion:1,gameplayId:'synthetic-mode',gameVersion:null,slots:[{key:'main',label:name,required:true,allowedCharacters:[{entryId:entry,formId:null}]}],maxCopiesPerEntry:1,buildFields:[]});
const payload=(title:string)=>({gameplayId:'synthetic-mode',rulesetId:ruleId,gameVersion:null,title,strategy:'隔离思路',season:'',stage:'',investment:'UNSPECIFIED',investmentNotes:'',sequence:'',limitations:'',testingNotes:'',slots:[{slotKey:'main',entryId:entry,formId:null,build:{},notes:''}],alternatives:[],relatedPostId:postId});
async function revision(id:string,n:number,title:string,state?:'APPROVED'|'REJECTED'){
 const result=await fixture.db.query('INSERT INTO lineup_revisions(lineup_id,revision_no,draft_version,ruleset_id,payload,catalog_publications) VALUES($1,$2,$2,$3,$4,$5) RETURNING id',[id,n,ruleId,JSON.stringify(payload(title)),JSON.stringify({[entry]:publication})]);
 const revisionId=(result.rows[0] as {id:string}).id;if(state)await fixture.db.query('INSERT INTO lineup_review_decisions(revision_id,admin_id,state,reason) VALUES($1,$2,$3,$4)',[revisionId,reviewer,state,'隔离审核']);return revisionId;
}
beforeAll(async()=>{
 fixture=await createSearchFixture();author=await fixture.user();recipient=await fixture.user();other=await fixture.user();entry=fixture.catalogIds[0]!;publication=await fixture.publishCatalog(entry);postId=await fixture.post('公开关联帖子');
 const mod=await fixture.db.query("SELECT id FROM admin_accounts WHERE login_name='search-test-moderator'",[]);reviewer=(mod.rows[0] as {id:string}).id;
 ruleId=(await publishGameplayRuleset(fixture.db,{definition:definition(),evidence,expectedVersion:0})).id;
 lineup=randomUUID();await fixture.db.query('INSERT INTO lineups(id,author_id) VALUES($1,$2)',[lineup,author]);
 first=await revision(lineup,1,'初版阵容','APPROVED');second=await revision(lineup,2,'新版阵容','APPROVED');pending=await revision(lineup,3,'待审核');
 const auth={readCookie:(cookie:string|undefined)=>cookie,session:async(cookie:string|undefined)=>cookie?{id:cookie}:null,authorize:()=>{}} as unknown as EmailAuthService;
 drafts=new LineupDraftService(fixture.db,auth);publicLineups=new PublicLineupService(fixture.db);
},120000);
afterAll(async()=>{await fixture?.close();});
let copyId:string,copiedRevision:string;
describe('复制为社区草稿',()=>{
 it('只能复制指定的已公开修订，重试幂等且账号隔离',async()=>{
  copyId=randomUUID();
  await expect(drafts.copy(undefined,recipient,randomUUID(),{lineupId:lineup,revisionId:first})).rejects.toMatchObject({status:401});
  await expect(drafts.copy(recipient,recipient,randomUUID(),{lineupId:lineup,revisionId:pending})).rejects.toMatchObject({status:404});
  await expect(drafts.copy(recipient,recipient,randomUUID(),{lineupId:randomUUID(),revisionId:first})).rejects.toMatchObject({status:404});
  await expect(async()=>drafts.copy(recipient,recipient,randomUUID(),{lineupId:lineup})).rejects.toMatchObject({status:400});
  const before=await publicLineups.read(lineup,{revision:first});
  const copied=await drafts.copy(recipient,recipient,copyId,{lineupId:lineup,revisionId:first});
  expect(copied).toMatchObject({id:copyId,version:1,payload:expect.objectContaining({title:'初版阵容',rulesetId:ruleId})});
  expect(copied.attribution).toMatchObject({source:{lineupId:lineup,revisionId:first,authorId:author},original:{lineupId:lineup,revisionId:first,authorId:author}});
  expect(await drafts.copy(recipient,recipient,copyId,{lineupId:lineup,revisionId:first})).toEqual(copied);
  await expect(drafts.copy(recipient,recipient,copyId,{lineupId:lineup,revisionId:second})).rejects.toMatchObject({status:409});
  await expect(drafts.read(other,other,copyId)).rejects.toMatchObject({status:404});
  expect(await publicLineups.read(lineup,{revision:first})).toEqual(before);
 });
 it('保留来源通过保存、提交、审批和再次复制',async()=>{
  const original=await drafts.read(recipient,recipient,copyId);
  const saved=await drafts.save(recipient,recipient,copyId,{...original.payload,title:'我的改编'},'"1"',undefined);
  expect(saved.attribution).toEqual(original.attribution);
  const submission=await drafts.submit(recipient,recipient,copyId,'"2"');copiedRevision=submission.id;
  const reviewerUser=await fixture.user();
  await recordRoleGrant(fixture.db,{userId:reviewerUser,grantedById:reviewerUser,roleCode:'OPERATOR',scope:'GLOBAL',boardId:null,grantReason:'隔离测试'});
  await provisionAdmin(fixture.db,{userId:reviewerUser,loginName:'copy-reviewer',password:'SyntheticReview#2026',reason:'隔离测试'});
  const admin=new AdminAuthService(fixture.db,{enabled:true,origin:'http://127.0.0.1:5174',namespace:'local',secureCookie:false,sessionKey:randomBytes(32),signingKey:randomBytes(32)});
  const login=await admin.login({loginName:'copy-reviewer',password:'SyntheticReview#2026'},'isolated');
  const review=await new AdminLineupReviewService(fixture.db,admin).read('lumi_admin_session='+login.credential,'copy-reviewer',copiedRevision);
  expect(review.attribution).toEqual(original.attribution);
  await fixture.db.query("INSERT INTO lineup_review_decisions(revision_id,admin_id,state,reason) VALUES($1,$2,'APPROVED','隔离审核')",[copiedRevision,reviewer]);
  const shown=await publicLineups.read(copyId,{});expect(shown.attribution).toEqual(original.attribution);
  const recopy=await drafts.copy(other,other,randomUUID(),{lineupId:copyId,revisionId:copiedRevision});
  expect(recopy.attribution).toMatchObject({source:{lineupId:copyId,revisionId:copiedRevision,authorId:recipient},original:{lineupId:lineup,revisionId:first,authorId:author}});
 });
 it('冲突另存仅继承本人草稿来源',async()=>{
  const original=await drafts.read(recipient,recipient,copyId);
  const fork=await drafts.save(recipient,recipient,randomUUID(),{...original.payload,forkOf:copyId},undefined,'*');
  expect(fork.attribution).toEqual(original.attribution);
  await expect(drafts.save(other,other,randomUUID(),{...original.payload,forkOf:copyId},undefined,'*')).rejects.toMatchObject({status:404});
  await expect(async()=>drafts.save(recipient,recipient,copyId,{...original.payload,forkOf:copyId},'"2"',undefined)).rejects.toMatchObject({status:400});
 });
 it('复制旧规则修订时保留原规则',async()=>{
  await publishGameplayRuleset(fixture.db,{definition:definition('新槽位'),evidence,expectedVersion:1});
  const historic=await drafts.copy(other,other,randomUUID(),{lineupId:lineup,revisionId:first});
  expect(historic.payload).toMatchObject({title:'初版阵容',rulesetId:ruleId});
 });
 it('来源失效时隐藏作者与来源信息，其他可见信息保持',async()=>{
  await fixture.db.query("UPDATE users SET status='DELETION_PENDING' WHERE id=$1",[author]);
  const copy=await drafts.read(recipient,recipient,copyId);
  expect(copy.attribution).toEqual({source:null,original:null});
  expect((await publicLineups.read(copyId,{})).attribution).toEqual({source:null,original:null});
  await expect(drafts.copy(other,other,randomUUID(),{lineupId:lineup,revisionId:first})).rejects.toMatchObject({status:404});
 });
 it('复制时去除已隐藏的资料与关联帖子',async()=>{
  await fixture.db.query('ALTER TABLE catalog_entries DISABLE TRIGGER catalog_pointer_guard',[]);
  try{await fixture.db.query('UPDATE catalog_entries SET published_publication_id=NULL WHERE id=$1',[entry]);}
  finally{await fixture.db.query('ALTER TABLE catalog_entries ENABLE TRIGGER catalog_pointer_guard',[]);}
  await fixture.db.query("UPDATE posts SET status='HIDDEN' WHERE id=$1",[postId]);
  const copy=await drafts.copy(other,other,randomUUID(),{lineupId:copyId,revisionId:copiedRevision});
  expect(copy.payload.slots).toEqual([]);expect(copy.payload.relatedPostId).toBeNull();
 });
});

it('复制 HTTP 路由要求会话与来源校验',async()=>{
 const {randomBytes}=await import('node:crypto');const {EmailAuthService:RealAuth}=await import('../src/identity/email-auth.js');
 const {createCredentialIssuer}=await import('../src/identity/credentials.js');const {createStoredSession}=await import('@lumi/database');
 const settings={channel:'smtp' as const,namespace:'local' as const,environment:'test' as const,secureCookie:false,origins:['http://127.0.0.1:5173'],policy:{userAgreementVersion:'v1',privacyPolicyVersion:'v1',userAgreementUrl:'/terms',privacyPolicyUrl:'/privacy'},encryptionKey:randomBytes(32),lookupKey:randomBytes(32),credentialKey:randomBytes(32),otpKey:randomBytes(32),sourceKey:randomBytes(32),csrfKey:randomBytes(32)};
 const auth=new RealAuth(fixture.db,{async send(){throw Error('unexpected');}},settings),user=await fixture.user();
 const issuer=createCredentialIssuer({namespace:'local',activeKeyId:'v1',keys:[{id:'v1',secret:settings.credentialKey}]}),credential=issuer.issue('WEB_SESSION');
 await createStoredSession(fixture.db,{userId:user,deviceId:randomUUID(),refreshHash:credential.storageHash(),lifetimeSeconds:3600});
 const token=auth.configuration().csrfToken,cookie=`lumi_session=${credential.reveal()}; lumi_csrf=${token}`;
 const app=await createApiApplication(LineupDraftModule.configure(new LineupDraftService(fixture.db,auth)));
 try{
  const url=`/api/v1/me/lineup-drafts/${randomUUID()}/copy`,payload={lineupId:copyId,revisionId:copiedRevision},headers={cookie,origin:settings.origins[0],'x-csrf-token':token,'x-expected-account':user};
  expect((await app.inject({method:'PUT',url,headers:{...headers,origin:'https://bad.test'},payload})).statusCode).toBe(403);
  expect((await app.inject({method:'PUT',url,headers:{...headers,cookie:`lumi_csrf=${token}`},payload})).statusCode).toBe(401);
  const result=await app.inject({method:'PUT',url,headers,payload});expect(result.statusCode).toBe(200);expect(result.headers['cache-control']).toContain('no-store');
 }finally{await app.close();}
});
