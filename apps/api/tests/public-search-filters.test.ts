import {afterAll,beforeAll,beforeEach,describe,expect,it} from 'vitest';
import {randomBytes,randomUUID} from 'node:crypto';
import {createApiApplication} from '../src/application.js';
import {PublicQuestionService} from '../src/questions/public-question.service.js';
import {QuestionService} from '../src/questions/question.service.js';
import type {EmailAuthService} from '../src/identity/email-auth.js';
import {PublicCatalogService} from '../src/catalog/public-catalog.js';
import {PublicSearchModule,PublicSearchService} from '../src/search/public-search.js';
import {MeiliSearchSource} from '../src/search/search-source.js';
import type {SearchCandidate,SearchSource} from '../src/search/search-source.js';
import {createSearchFixture} from './fixtures/public-search.js';

let fixture:Awaited<ReturnType<typeof createSearchFixture>>,app:Awaited<ReturnType<typeof createApiApplication>>;
let matching:string[],wrongVersion:string,wrongGameplay:string,hidden:string,inactive:string,pending:string,catalogA:string,catalogB:string,catalogRevisionA:string,catalogRevisionB:string;
let offline=false,seen:unknown[],candidates:Record<'posts'|'catalog',SearchCandidate[]>;
const source:SearchSource={identity:'search-filter-test',async search(type,_q,offset,limit,_signal,filters){seen.push(filters);if(offline)throw Error('isolated offline');return type==='lineups'?[]:candidates[type].slice(offset,offset+limit);}};
const search=(query:Record<string,string>)=>app.inject({method:'GET',url:'/api/v1/search?'+new URLSearchParams(query)});

beforeAll(async()=>{
 fixture=await createSearchFixture();const db=fixture.db,key=randomBytes(32);
 matching=[];for(let i=0;i<22;i++)matching.push(await fixture.post('筛选公开帖子 '+i,undefined,true,'v1','探索'));
 wrongVersion=await fixture.post('筛选错误版本',undefined,true,'v2','探索');wrongGameplay=await fixture.post('筛选错误玩法',undefined,true,'v1','培养');
 hidden=await fixture.post('筛选隐藏',undefined,true,'v1','探索');await db.query("UPDATE posts SET status='HIDDEN' WHERE id=$1",[hidden]);
 const inactiveAuthor=await fixture.user();inactive=await fixture.post('筛选停用',inactiveAuthor,true,'v1','探索');await db.query("UPDATE users SET status='DELETION_PENDING' WHERE id=$1",[inactiveAuthor]);
 pending=await fixture.post('筛选待审',undefined,false,'v1','探索');
 [catalogA,catalogB]=fixture.catalogIds as [string,string];catalogRevisionA=await fixture.publishCatalog(catalogA,1,null,'筛选资料甲','v1');catalogRevisionB=await fixture.publishCatalog(catalogB,1,null,'筛选资料乙','v2');
 app=await createApiApplication(PublicSearchModule.configure(new PublicSearchService(db,new PublicQuestionService(db,key,'filter-posts'),new PublicCatalogService(db,key,'filter-catalog'),key,'filter-test',source)));
},120000);
beforeEach(()=>{offline=false;seen=[];candidates={posts:[{id:wrongVersion,revision:'1'},{id:wrongGameplay,revision:'1'},{id:hidden,revision:'1'},{id:inactive,revision:'1'},{id:pending,revision:'1'},...matching.map(id=>({id,revision:'1'}))],catalog:[{id:catalogB,revision:catalogRevisionB},{id:catalogA,revision:catalogRevisionA}]};});
afterAll(async()=>{await app?.close();await fixture?.close();});

describe('统一搜索筛选',()=>{
 it('索引模式重新核验当前数据库筛选与公开根，游标绑定两个筛选',async()=>{
  const q={q:'筛选',type:'posts',version:'v1',gameplay:'探索'},first=await search(q);expect(first.statusCode,first.body).toBe(200);
  const page=first.json().data;expect(page).toMatchObject({mode:'indexed',version:'v1',gameplay:'探索',hasMore:true});
  expect(page.items.map((item:{id:string})=>item.id)).toEqual(matching.slice(0,20));expect(seen[0]).toEqual({version:'v1',gameplay:'探索'});
  for(const value of [wrongVersion,wrongGameplay,hidden,inactive,pending])expect(first.body).not.toContain(value);
  const next=await search({...q,cursor:page.nextCursor});expect(next.statusCode,next.body).toBe(200);expect(next.json().data.items.map((item:{id:string})=>item.id)).toEqual(matching.slice(20));
  for(const change of [{version:'v2'},{gameplay:'培养'},{version:undefined},{gameplay:undefined}]){
   const values={...q,...change,cursor:page.nextCursor};for(const key of Object.keys(values))if(values[key as keyof typeof values]===undefined)delete values[key as keyof typeof values];
   expect((await search(values as Record<string,string>)).statusCode).toBe(400);
  }
 });
 it('基础模式和索引模式的资料版本均按当前公开发布值匹配',async()=>{
  const q={q:'筛选资料',type:'catalog',version:'v1'};let response=await search(q);expect(response.statusCode,response.body).toBe(200);expect(response.json().data.items.map((row:{id:string})=>row.id)).toEqual([catalogA]);expect(response.json().data.version).toBe('v1');
  offline=true;response=await search(q);expect(response.statusCode,response.body).toBe(200);expect(response.json().data).toMatchObject({mode:'basic',version:'v1'});expect(response.json().data.items.map((row:{id:string})=>row.id)).toEqual([catalogA]);
  expect((await search({...q,version:'v2'})).json().data.items.map((row:{id:string})=>row.id)).toEqual([catalogB]);
 });
 it('未批准的新修订不会改变旧公开修订的筛选结果',async()=>{
  const owner=await fixture.user(),id=await fixture.post('修订筛选专用',owner,true,'v1','探索');
  const auth={readCookie:()=>'',session:async()=>({id:owner})} as unknown as EmailAuthService,writer=new QuestionService(fixture.db,auth,randomBytes(32),'search-filter-revision');
  await writer.revise(undefined,id,{type:'QUESTION',title:'修订筛选专用',body:'用于搜索验证的隔离测试正文。',version:'v2',gameplay:'培养'},randomUUID(),'"1"',owner);
  candidates.posts=[{id,revision:'2'},{id,revision:'1'}];
  const old={q:'修订筛选专用',type:'posts',version:'v1',gameplay:'探索'},next={...old,version:'v2',gameplay:'培养'};
  expect((await search(old)).json().data.items.map((row:{id:string})=>row.id)).toEqual([id]);expect((await search(next)).json().data.items).toEqual([]);
  offline=true;expect((await search(old)).json().data.items.map((row:{id:string})=>row.id)).toEqual([id]);expect((await search(next)).json().data.items).toEqual([]);
 });
 it('首页降级保留两个条件，恢复后基础续页仍然基础模式；索引续页失效返回409',async()=>{
  const q={q:'筛选公开帖子',type:'posts',version:'v1',gameplay:'探索'};offline=true;
  const first=await search(q);expect(first.statusCode,first.body).toBe(200);const basic=first.json().data;expect(basic).toMatchObject({mode:'basic',version:'v1',gameplay:'探索',hasMore:true});
  offline=false;const second=await search({...q,cursor:basic.nextCursor});expect(second.statusCode,second.body).toBe(200);expect(second.json().data).toMatchObject({mode:'basic',version:'v1',gameplay:'探索'});expect(second.json().data.items).toHaveLength(2);
  expect((await search({...q,version:'v2',cursor:basic.nextCursor})).statusCode).toBe(400);
  const indexed=(await search(q)).json().data;expect(indexed.mode).toBe('indexed');offline=true;expect((await search({...q,cursor:indexed.nextCursor})).statusCode).toBe(409);
 });
 it('资料版本改为新发布值后，仅按当前发布版本筛选并拒绝旧索引候选',async()=>{
  const newer=await fixture.publishCatalog(catalogA,2,catalogRevisionA,'筛选资料甲更新','v3');
  candidates.catalog=[{id:catalogA,revision:catalogRevisionA},{id:catalogA,revision:newer}];
  const q={q:'筛选资料甲',type:'catalog'};
  expect((await search({...q,version:'v1'})).json().data.items).toEqual([]);
  expect((await search({...q,version:'v3'})).json().data.items.map((row:{id:string})=>row.id)).toEqual([catalogA]);
  offline=true;expect((await search({...q,version:'v1'})).json().data.items).toEqual([]);
  expect((await search({...q,version:'v3'})).json().data.items.map((row:{id:string})=>row.id)).toEqual([catalogA]);
 });
 it('拒绝空、超长、重复筛选和资料玩法',async()=>{
  for(const suffix of ['version=','gameplay=%20','version='+encodeURIComponent('界'.repeat(61)),'gameplay='+encodeURIComponent('界'.repeat(61)),'version=v1&version=v2','gameplay=a&gameplay=b','unknown=x'])expect((await app.inject({method:'GET',url:'/api/v1/search?q=x&type=posts&'+suffix})).statusCode,suffix).toBe(400);
  expect((await search({q:'x',type:'catalog',gameplay:'探索'})).statusCode).toBe(400);
 });
});

it('Meilisearch筛选值使用JSON转义并作为字符串传输',async()=>{
 const requests:RequestInit[]=[];const fetcher:typeof fetch=async(_url,init)=>{requests.push(init!);return new Response(JSON.stringify({hits:[]}));};
 const adapter=new MeiliSearchSource({url:'https://search.example.test',key:'isolated-key-123456789',postsIndex:'posts',catalogIndex:'catalog'},fetcher);
 const version='v1" OR id = "secret\\back',gameplay='探索 "特殊" \\模式';
 await adapter.search('posts','词',0,20,new AbortController().signal,{version,gameplay});
 const body=JSON.parse(String(requests[0]!.body));expect(body.filter).toEqual(['version = '+JSON.stringify(version),'gameplay = '+JSON.stringify(gameplay)]);
 await adapter.search('posts','词',0,20,new AbortController().signal);expect(JSON.parse(String(requests[1]!.body))).not.toHaveProperty('filter');
});
