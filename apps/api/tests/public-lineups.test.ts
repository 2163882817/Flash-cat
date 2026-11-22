import {afterAll,beforeAll,describe,expect,it} from 'vitest';
import {randomUUID} from 'node:crypto';
import {publishGameplayRuleset} from '@lumi/database';
import {createSearchFixture} from './fixtures/public-search.js';
import {PublicLineupService,PublicLineupModule} from '../src/lineups/public-lineup.js';
import {createApiApplication} from '../src/application.js';

// Isolated PGlite and synthetic rule data only.
let fixture:Awaited<ReturnType<typeof createSearchFixture>>,service:PublicLineupService;
let author:string,entry:string,publication:string,reviewerId:string,ruleId:string,postId:string;
const evidence={sourceUrl:'https://example.test/rules',checkedAt:'2020-01-01T00:00:00Z',verifiedBy:'tester_one',reviewedBy:'tester_two',reason:'synthetic'};
const definition=(label='原槽位')=>({schemaVersion:1,gameplayId:'synthetic-mode',gameVersion:null,slots:[{key:'main',label,required:true,allowedCharacters:[{entryId:entry,formId:null}]}],maxCopiesPerEntry:1,buildFields:[{key:'rank',label:'原等级',required:true,type:'integer',min:0,max:5}]});
const payload=(title:string)=>({gameplayId:'synthetic-mode',rulesetId:ruleId,gameVersion:null,title,strategy:'阵容思路',season:'',stage:'',investment:'UNSPECIFIED',investmentNotes:'',sequence:'',limitations:'',testingNotes:'',slots:[{slotKey:'main',entryId:entry,formId:null,build:{rank:1},notes:''}],alternatives:[],relatedPostId:postId});
async function create(){const id=randomUUID();await fixture.db.query('INSERT INTO lineups(id,author_id) VALUES($1,$2)',[id,author]);return id;}
async function revision(id:string,n:number,title:string,state?:'APPROVED'|'REJECTED'){
 const result=await fixture.db.query('INSERT INTO lineup_revisions(lineup_id,revision_no,draft_version,ruleset_id,payload,catalog_publications) VALUES($1,$2,$2,$3,$4,$5) RETURNING id',[id,n,ruleId,JSON.stringify(payload(title)),JSON.stringify({[entry]:publication})]);
 const revisionId=(result.rows[0] as {id:string}).id;
 if(state)await fixture.db.query('INSERT INTO lineup_review_decisions(revision_id,admin_id,state,reason) VALUES($1,$2,$3,$4)',[revisionId,reviewerId,state,'隔离审核']);
 return revisionId;
}
beforeAll(async()=>{
 fixture=await createSearchFixture();author=await fixture.user();entry=fixture.catalogIds[0]!;publication=await fixture.publishCatalog(entry);postId=await fixture.post('公开关联帖子');
 const found=await fixture.db.query("SELECT id FROM admin_accounts WHERE login_name='search-test-moderator'",[]);reviewerId=(found.rows[0] as {id:string}).id;
 ruleId=(await publishGameplayRuleset(fixture.db,{definition:definition(),evidence,expectedVersion:0})).id;
 service=new PublicLineupService(fixture.db);
},120000);
afterAll(async()=>{await fixture?.close();});
let lineup:string,first:string,second:string,pending:string,rejected:string;
describe('公开阵容与固定历史版本',()=>{
 it('仅公开已通过的修订，待审和驳回不可读取',async()=>{
  lineup=await create();first=await revision(lineup,1,'初版阵容','APPROVED');
  const pendingLineup=await create();pending=await revision(pendingLineup,1,'待审阵容');
  const rejectedLineup=await create();rejected=await revision(rejectedLineup,1,'驳回阵容','REJECTED');
  const listing=await service.list({});
  expect(listing.items).toEqual([expect.objectContaining({id:lineup,revisionId:first,title:'初版阵容'})]);
  await expect(service.read(pendingLineup,{})).rejects.toMatchObject({status:404});
  await expect(service.read(rejectedLineup,{})).rejects.toMatchObject({status:404});
  await expect(service.read(lineup,{revision:pending})).rejects.toMatchObject({status:404});
  await expect(service.read(lineup,{revision:rejected})).rejects.toMatchObject({status:404});
  const detail=await service.read(lineup,{});
  expect(detail).toMatchObject({id:lineup,revisionId:first,currentRevisionId:first,slots:[{key:'main',label:'原槽位',character:{entryId:entry,publicationId:publication,name:'隔离资料1'},build:[{label:'原等级',value:1}]}],relatedPost:{id:postId,title:'公开关联帖子'}});
 });
 it('更新规则与资料后固定链接仍渲染原修订',async()=>{
  const changed=await publishGameplayRuleset(fixture.db,{definition:definition('新槽位'),evidence,expectedVersion:1});
  const publication2=await fixture.publishCatalog(entry,2,publication,'新资料');
  const originalRule=ruleId,originalPublication=publication;ruleId=changed.id;publication=publication2;
  second=await revision(lineup,2,'新版阵容','APPROVED');
  const current=await service.read(lineup,{}),historic=await service.read(lineup,{revision:first});
  expect(current).toMatchObject({revisionId:second,currentRevisionId:second,title:'新版阵容',slots:[{label:'新槽位',character:{name:'新资料'}}]});
  expect(historic).toMatchObject({revisionId:first,currentRevisionId:second,title:'初版阵容',slots:[{label:'原槽位',character:{publicationId:originalPublication,name:'隔离资料1'}}]});
  expect(originalRule).not.toBe(ruleId);
  const rejectedNew=await revision(lineup,3,'已驳回新版','REJECTED');
  const pendingNew=await revision(lineup,4,'待审新版');
  expect((await service.read(lineup,{})).revisionId).toBe(second);
  await expect(service.read(lineup,{revision:rejectedNew})).rejects.toMatchObject({status:404});
  await expect(service.read(lineup,{revision:pendingNew})).rejects.toMatchObject({status:404});
  const history=await service.history(lineup,{});expect(history.items.map(item=>item.revisionId)).toEqual([second,first]);
  expect((await service.history(lineup,{before:'2'})).items.map(item=>item.revisionId)).toEqual([first]);
 });
 it('关联内容隐藏后不暴露其标识',async()=>{
  await fixture.db.query('ALTER TABLE catalog_entries DISABLE TRIGGER catalog_pointer_guard',[]);
  try{await fixture.db.query('UPDATE catalog_entries SET published_publication_id=NULL WHERE id=$1',[entry]);}
  finally{await fixture.db.query('ALTER TABLE catalog_entries ENABLE TRIGGER catalog_pointer_guard',[]);}
  await fixture.db.query("UPDATE posts SET status='HIDDEN' WHERE id=$1",[postId]);
  const result=await service.read(lineup,{revision:first});
  expect(result.slots[0].character).toBeNull();expect(result.relatedPost).toBeNull();expect(result.relatedPostUnavailable).toBe(true);
  expect(JSON.stringify(result)).not.toContain(entry);expect(JSON.stringify(result)).not.toContain(postId);
 });
 it('作者停用后阵容不可读取',async()=>{
  await fixture.db.query("UPDATE users SET status='DELETION_PENDING' WHERE id=$1",[author]);
  await expect(service.read(lineup,{})).rejects.toMatchObject({status:404});
  expect((await service.list({})).items).toEqual([]);
 });
});
it('拒绝无效查询并挂载公开 HTTP 路由',async()=>{
 const app=await createApiApplication(PublicLineupModule.configure(service));
 try{
  expect((await app.inject({method:'GET',url:'/api/v1/lineups?unknown=1'})).statusCode).toBe(400);
  expect((await app.inject({method:'GET',url:'/api/v1/lineups/'+lineup+'?revision=bad'})).statusCode).toBe(404);
  expect((await app.inject({method:'GET',url:'/api/v1/lineups/'+lineup+'/history?before=bad'})).statusCode).toBe(400);
  expect((await app.inject({method:'GET',url:'/api/v1/lineups'})).statusCode).toBe(200);
 }finally{await app.close();}
});
