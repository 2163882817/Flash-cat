import {afterAll,beforeAll,describe,expect,it} from 'vitest';
import {randomBytes,randomUUID} from 'node:crypto';
import {publishGameplayRuleset,recordRoleGrant} from '@lumi/database';
import type {EmailAuthService} from '../src/identity/email-auth.js';
import {LineupDraftService} from '../src/lineups/lineup-draft.service.js';
import {AdminLineupReviewService} from '../src/admin/admin-lineup-review.js';
import {AdminAuthService,provisionAdmin} from '../src/admin/admin-service.js';
import {createSearchFixture} from './fixtures/public-search.js';

// Synthetic rules and accounts exist only in this isolated in-memory database.
let fixture:Awaited<ReturnType<typeof createSearchFixture>>,drafts:LineupDraftService,reviews:AdminLineupReviewService,admin:AdminAuthService;
let owner:string,other:string,entry:string,publication:string,rulesetId:string;
let reviewer:{cookie:string;login:string;userId:string},authorAdmin:{cookie:string;login:string;userId:string};
const evidence={sourceUrl:'https://example.test/rules',checkedAt:'2020-01-01T00:00:00Z',verifiedBy:'tester_one',reviewedBy:'tester_two',reason:'synthetic'};
const definition=()=>({schemaVersion:1,gameplayId:'synthetic-mode',gameVersion:null,slots:[{key:'main',label:'主位',required:true,allowedCharacters:[{entryId:entry,formId:null}]}],maxCopiesPerEntry:1,buildFields:[]});
const payload=()=>({gameplayId:'synthetic-mode',rulesetId,gameVersion:null,title:'隔离阵容',strategy:'隔离思路',slots:[{slotKey:'main',entryId:entry,formId:null,build:{}}]});
async function makeReviewer(userId:string,login:string){
 await recordRoleGrant(fixture.db,{userId,grantedById:userId,roleCode:'OPERATOR',scope:'GLOBAL',boardId:null,grantReason:'隔离测试'});
 await provisionAdmin(fixture.db,{userId,loginName:login,password:'SyntheticReview#2026',reason:'隔离测试'});
 const loginResult=await admin.login({loginName:login,password:'SyntheticReview#2026'},'isolated');
 return {userId,login,cookie:'lumi_admin_session='+loginResult.credential};
}
beforeAll(async()=>{
 fixture=await createSearchFixture();owner=await fixture.user();other=await fixture.user();entry=fixture.catalogIds[0]!;publication=await fixture.publishCatalog(entry);
 const auth={readCookie:(cookie:string|undefined)=>cookie,session:async(cookie:string|undefined)=>cookie?{id:cookie}:null,authorize:()=>{}} as unknown as EmailAuthService;
 drafts=new LineupDraftService(fixture.db,auth);
 const settings={enabled:true as const,origin:'http://127.0.0.1:5174',namespace:'local' as const,secureCookie:false,sessionKey:randomBytes(32),signingKey:randomBytes(32)};
 admin=new AdminAuthService(fixture.db,settings);reviews=new AdminLineupReviewService(fixture.db,admin);
 reviewer=await makeReviewer(other,'lineup-reviewer');authorAdmin=await makeReviewer(owner,'lineup-author');
 const rule=await publishGameplayRuleset(fixture.db,{definition:definition(),evidence,expectedVersion:0});rulesetId=rule.id;
},120000);
afterAll(async()=>{await fixture?.close();});
async function newDraft(){const id=randomUUID();await drafts.save(owner,owner,id,payload(),undefined,'*');return id;}

describe('阵容提交与审核',()=>{
 it('按草稿版本幂等提交，仅作者可读取，待审核时不允许新的修订',async()=>{
  const draft=await newDraft();
  await expect(drafts.submit(other,other,draft,'"1"')).rejects.toMatchObject({status:404});
  await expect(drafts.submit(owner,owner,draft,'"2"')).rejects.toMatchObject({status:409});
  const receipt=await drafts.submit(owner,owner,draft,'"1"');
  expect(receipt).toMatchObject({lineupId:draft,revision:1,draftVersion:1,state:'PENDING_REVIEW'});
  expect(await drafts.submit(owner,owner,draft,'"1"')).toEqual(receipt);
  expect(await drafts.submission(owner,owner,draft)).toEqual(receipt);
  await expect(drafts.submission(other,other,draft)).rejects.toMatchObject({status:404});
  await drafts.save(owner,owner,draft,{...payload(),title:'更新草稿'},'"1"',undefined);
  await expect(drafts.submit(owner,owner,draft,'"2"')).rejects.toMatchObject({status:409});
  expect((await reviews.list(reviewer.cookie,reviewer.login)).items.map(item=>item.id)).toContain(receipt.id);
  await expect(reviews.read(undefined,reviewer.login,receipt.id)).rejects.toMatchObject({status:401});
  await expect(reviews.list(reviewer.cookie,authorAdmin.login)).rejects.toMatchObject({status:412});
  await expect(fixture.db.query('INSERT INTO lineup_revisions(lineup_id,revision_no,draft_version,ruleset_id,payload,catalog_publications) SELECT lineup_id,2,2,ruleset_id,payload,catalog_publications FROM lineup_revisions WHERE id=$1',[receipt.id])).rejects.toThrow('LINEUP_REVISION_CONFLICT');
  const detail=await reviews.read(reviewer.cookie,reviewer.login,receipt.id);
  expect(detail).toMatchObject({authorId:owner,payload:expect.objectContaining({title:'隔离阵容',rulesetId}),catalogPublications:{[entry]:publication}});
  expect(detail.catalogNames).toEqual({[entry]:'隔离资料1'});
  await expect(reviews.decide(authorAdmin.cookie,authorAdmin.login,receipt.id,{action:'approve',reason:'本人审核'})).rejects.toMatchObject({status:403});
  const decision=await reviews.decide(reviewer.cookie,reviewer.login,receipt.id,{action:'approve',reason:'独立审核'});
  expect(decision).toMatchObject({id:receipt.id,state:'APPROVED',reason:'独立审核'});
  expect(await reviews.decide(reviewer.cookie,reviewer.login,receipt.id,{action:'approve',reason:'独立审核'})).toEqual(decision);
  await expect(reviews.decide(reviewer.cookie,reviewer.login,receipt.id,{action:'reject',reason:'不同意见'})).rejects.toMatchObject({status:409});
  const second=await drafts.submit(owner,owner,draft,'"2"');expect(second).toMatchObject({lineupId:draft,revision:2,draftVersion:2,state:'PENDING_REVIEW'});
  expect((await reviews.read(reviewer.cookie,reviewer.login,receipt.id)).payload.title).toBe('隔离阵容');
  expect((await reviews.read(reviewer.cookie,reviewer.login,second.id)).payload.title).toBe('更新草稿');
  for(const sql of ['UPDATE lineup_revisions SET revision_no=50 WHERE id=$1','DELETE FROM lineup_revisions WHERE id=$1','UPDATE lineup_review_decisions SET reason=$2 WHERE revision_id=$1','DELETE FROM lineup_review_decisions WHERE revision_id=$1']){
   await expect(fixture.db.query(sql,sql.includes('$2')?[receipt.id,'篡改']:[receipt.id])).rejects.toThrow();
  }
 });
 it('资料或规则更新后须重新保存，不能把过期资料提交审核',async()=>{
  const draft=await newDraft();
  const changed=await fixture.publishCatalog(entry,2,publication,'更新资料');
  await expect(drafts.submit(owner,owner,draft,'"1"')).rejects.toMatchObject({status:409});
  await drafts.save(owner,owner,draft,payload(),'"1"',undefined);
  const receipt=await drafts.submit(owner,owner,draft,'"2"');
  expect((await reviews.read(reviewer.cookie,reviewer.login,receipt.id)).catalogPublications).toEqual({[entry]:changed});
  const draft2=await newDraft();
  await publishGameplayRuleset(fixture.db,{definition:definition(),evidence,expectedVersion:1});
  await expect(drafts.submit(owner,owner,draft2,'"1"')).rejects.toMatchObject({status:409});
  expect((await reviews.read(reviewer.cookie,reviewer.login,receipt.id)).catalogPublications).toEqual({[entry]:changed});
  expect((await reviews.read(reviewer.cookie,reviewer.login,receipt.id)).payload.rulesetId).toBe(rulesetId);
 });
});

it('HTTP 路由执行作者会话和后台来源验证',async()=>{
 const {createApiApplication}=await import('../src/application.js');
 const {LineupDraftModule}=await import('../src/lineups/lineup-draft.module.js');
 const {AdminLineupReviewModule}=await import('../src/admin/admin-lineup-review.js');
 const community=await createApiApplication(LineupDraftModule.configure(drafts));
 const backend=await createApiApplication(AdminLineupReviewModule.configure(reviews),undefined,'api/admin/v1');
 try{
  const result=await fixture.db.query('SELECT lineup_id,id FROM lineup_revisions ORDER BY submitted_at LIMIT 1',[]);
  const row=result.rows[0] as {lineup_id:string;id:string};
  const path='/api/v1/me/lineup-drafts/'+row.lineup_id+'/submission';
  expect((await community.inject({method:'GET',url:path,headers:{'x-expected-account':owner}})).statusCode).toBe(401);
  const authorResponse=await community.inject({method:'GET',url:path,headers:{cookie:owner,'x-expected-account':owner}});
  expect(authorResponse.statusCode).toBe(200);expect(authorResponse.headers['cache-control']).toContain('no-store');
  const adminPath='/api/admin/v1/lineup-reviews/'+row.id;
  expect((await backend.inject({method:'GET',url:adminPath,headers:{'x-expected-admin':reviewer.login}})).statusCode).toBe(401);
  const detail=await backend.inject({method:'GET',url:adminPath,headers:{cookie:reviewer.cookie,'x-expected-admin':reviewer.login}});
  expect(detail.statusCode).toBe(200);expect(detail.json().data.id).toBe(row.id);
  const csrf=admin.configuration().csrfToken;
  const denied=await backend.inject({method:'POST',url:adminPath+'/decision',headers:{cookie:reviewer.cookie+'; lumi_admin_csrf='+csrf,origin:'https://invalid.test','x-csrf-token':csrf,'x-expected-admin':reviewer.login},payload:{action:'approve',reason:'独立审核'}});
  expect(denied.statusCode).toBe(403);
 }finally{await community.close();await backend.close();}
});
