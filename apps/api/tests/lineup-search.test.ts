import {afterAll,beforeAll,describe,expect,it} from 'vitest';
import {randomBytes,randomUUID} from 'node:crypto';
import {publishGameplayRuleset} from '@lumi/database';
import {createSearchFixture} from './fixtures/public-search.js';
import {PublicQuestionService} from '../src/questions/public-question.service.js';
import {PublicCatalogService} from '../src/catalog/public-catalog.js';
import {PublicSearchService,PublicSearchModule} from '../src/search/public-search.js';
import {MeiliSearchSource,readSearchConfig} from '../src/search/search-source.js';
import type {SearchCandidate,SearchSource} from '../src/search/search-source.js';
import {createApiApplication} from '../src/application.js';

// Synthetic data and an isolated PGlite database only.
let fixture:Awaited<ReturnType<typeof createSearchFixture>>,service:PublicSearchService,basic:PublicSearchService;
let author:string,entry:string,publication:string,reviewer:string,ruleId:string;
let lineup:string,first:string,second:string,pending:string,rejected:string;
let candidates:SearchCandidate[]=[];
const evidence={sourceUrl:'https://example.test/rules',checkedAt:'2020-01-01T00:00:00Z',verifiedBy:'tester_one',reviewedBy:'tester_two',reason:'synthetic'};
const definition=()=>({schemaVersion:1,gameplayId:'synthetic-mode',gameVersion:'v1',slots:[{key:'main',label:'主位',required:true,allowedCharacters:[{entryId:entry,formId:null}]}],maxCopiesPerEntry:1,buildFields:[]});
const payload=(title:string)=>({gameplayId:'synthetic-mode',rulesetId:ruleId,gameVersion:'v1',title,strategy:'隔离思路',season:'',stage:'',investment:'UNSPECIFIED',investmentNotes:'',sequence:'',limitations:'',testingNotes:'',slots:[{slotKey:'main',entryId:entry,formId:null,build:{},notes:''}],alternatives:[],relatedPostId:null});
async function createLineup(owner=author){const id=randomUUID();await fixture.db.query('INSERT INTO lineups(id,author_id) VALUES($1,$2)',[id,owner]);return id;}
async function revision(id:string,n:number,title:string,state?:'APPROVED'|'REJECTED'){
 const result=await fixture.db.query('INSERT INTO lineup_revisions(lineup_id,revision_no,draft_version,ruleset_id,payload,catalog_publications) VALUES($1,$2,$2,$3,$4,$5) RETURNING id',[id,n,ruleId,JSON.stringify(payload(title)),JSON.stringify({[entry]:publication})]);
 const revisionId=(result.rows[0] as {id:string}).id;if(state)await fixture.db.query('INSERT INTO lineup_review_decisions(revision_id,admin_id,state,reason) VALUES($1,$2,$3,$4)',[revisionId,reviewer,state,'隔离审核']);return revisionId;
}
beforeAll(async()=>{
 fixture=await createSearchFixture();author=await fixture.user();entry=fixture.catalogIds[0]!;publication=await fixture.publishCatalog(entry);
 const moderator=await fixture.db.query("SELECT id FROM admin_accounts WHERE login_name='search-test-moderator'",[]);reviewer=(moderator.rows[0] as {id:string}).id;
 ruleId=(await publishGameplayRuleset(fixture.db,{definition:definition(),evidence,expectedVersion:0})).id;
 lineup=await createLineup();first=await revision(lineup,1,'Alpha 100% 测试','APPROVED');
 pending=await createLineup();await revision(pending,1,'Alpha 待审');rejected=await createLineup();await revision(rejected,1,'Alpha 驳回','REJECTED');
 const key=randomBytes(32),posts=new PublicQuestionService(fixture.db,key,'posts'),catalog=new PublicCatalogService(fixture.db,key,'catalog');
 const source:SearchSource={identity:'lineup-synthetic',async search(_type,_q,offset,limit){return candidates.slice(offset,offset+limit);}};
 service=new PublicSearchService(fixture.db,posts,catalog,key,'lineup-search',source);basic=new PublicSearchService(fixture.db,posts,catalog,key,'lineup-search');
},120000);
afterAll(async()=>{await fixture?.close();});

describe('公开阵容搜索',()=>{
 it('基础搜索忽略大小写，百分号按普通字符处理，并应用玩法和版本筛选',async()=>{
  const result=await basic.search({q:'alpha',type:'lineups'});expect(result.mode).toBe('basic');expect(result.items.map(item=>item.id)).toEqual([lineup]);
  expect((await basic.search({q:'%',type:'lineups'})).items.map(item=>item.id)).toEqual([lineup]);
  expect((await basic.search({q:'_',type:'lineups'})).items).toEqual([]);
  expect((await basic.search({q:'alpha',type:'lineups',gameplay:'synthetic-mode',version:'v1'})).items.map(item=>item.id)).toEqual([lineup]);
  expect((await basic.search({q:'alpha',type:'lineups',gameplay:'other'})).items).toEqual([]);
  expect((await basic.search({q:'alpha',type:'lineups',version:'v2'})).items).toEqual([]);
 });
 it('索引候选必须对应当前公开版本及代次，文本来自数据库',async()=>{
  second=await revision(lineup,2,'Alpha 新版','APPROVED');
  const state=await fixture.db.query("SELECT generation FROM search_index_objects WHERE kind='lineups' AND target_id=$1",[lineup]);
  const generation=(state.rows[0] as {generation:number}).generation;
  candidates=[{id:lineup,revision:first,generation},{id:lineup,revision:second,generation:generation-1},{id:pending,revision:randomUUID(),generation:1},{id:rejected,revision:randomUUID(),generation:1},{id:lineup,revision:second,generation,title:'索引机密文本'} as SearchCandidate];
  const result=await service.search({q:'Alpha',type:'lineups'});
  expect(result.mode).toBe('indexed');expect(result.items).toEqual([expect.objectContaining({id:lineup,title:'Alpha 新版'})]);
  expect(JSON.stringify(result)).not.toContain('索引机密文本');expect(result.notice).toBe('INDEX_REFRESHING');
 });
 it('基础模式游标分页不遗漏且绑定过滤条件',async()=>{
  for(let i=0;i<21;i++){const id=await createLineup();await revision(id,1,'分页阵容 '+i,'APPROVED');}
  const page=await basic.search({q:'分页阵容',type:'lineups',version:'v1'});
  expect(page.items).toHaveLength(20);expect(page.nextCursor).toBeTruthy();
  const next=await basic.search({q:'分页阵容',type:'lineups',version:'v1',cursor:page.nextCursor});
  expect(next.items).toHaveLength(1);
  expect(new Set([...page.items,...next.items].map(item=>item.id)).size).toBe(21);
  await expect(basic.search({q:'分页阵容',type:'lineups',version:'v2',cursor:page.nextCursor})).rejects.toMatchObject({status:400});
 });
 it('未配置阵容索引时基础搜索，配置后启用索引',async()=>{
  const env={SEARCH_URL:'http://127.0.0.1:7700',SEARCH_API_KEY:'synthetic-test-key',SEARCH_POSTS_INDEX:'posts',SEARCH_CATALOG_INDEX:'catalog'};
  const disabled=readSearchConfig(env)!;
  expect(new MeiliSearchSource(disabled).supports('lineups')).toBe(false);
  const enabled=readSearchConfig({...env,SEARCH_LINEUPS_INDEX:'lineups'})!;
  expect(new MeiliSearchSource(enabled).supports('lineups')).toBe(true);
  expect(()=>readSearchConfig({...env,SEARCH_LINEUPS_INDEX:'posts'})).toThrow();
 });
 it('审核通过入队，驳回不更新代次，停用作者产生墓碑投影',async()=>{
  const modulePath='../../worker/src/search-projection.mjs';const {readSearchProjection}=await import(modulePath);
  const before=await fixture.db.query("SELECT generation FROM search_index_objects WHERE kind='lineups' AND target_id=$1",[lineup]);
  const beforeGeneration=(before.rows[0] as {generation:number}).generation;
  await revision(lineup,3,'Alpha 驳回变化','REJECTED');
  const after=await fixture.db.query("SELECT generation FROM search_index_objects WHERE kind='lineups' AND target_id=$1",[lineup]);expect((after.rows[0] as {generation:number}).generation).toBe(beforeGeneration);
  const current=await readSearchProjection(fixture.db,'lineups',lineup);expect(current.document).toMatchObject({id:lineup,revision:second,title:'Alpha 新版'});
  await fixture.db.query("UPDATE users SET status='DELETION_PENDING' WHERE id=$1",[author]);
  const disabled=await fixture.db.query("SELECT generation FROM search_index_objects WHERE kind='lineups' AND target_id=$1",[lineup]);expect((disabled.rows[0] as {generation:number}).generation).toBeGreaterThan(beforeGeneration);
  expect((await readSearchProjection(fixture.db,'lineups',lineup)).document).toBeNull();
  expect((await service.search({q:'Alpha',type:'lineups'})).items).toEqual([]);
 });
 it('拒绝非法查询和分类',async()=>{
  const app=await createApiApplication(PublicSearchModule.configure(basic));try{
   for(const query of ['q=x&type=lineups&bad=1','q=x&type=lineups&type=posts','q=x&type=lineups&cursor=bad'])expect((await app.inject({method:'GET',url:'/api/v1/search?'+query})).statusCode).toBe(400);
  }finally{await app.close();}
 });
});
