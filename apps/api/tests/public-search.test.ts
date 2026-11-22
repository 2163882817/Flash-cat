import {afterAll,beforeAll,describe,expect,it,vi} from 'vitest';
import {randomBytes,randomUUID} from 'node:crypto';
import {createApiApplication} from '../src/application.js';
import {PublicQuestionService} from '../src/questions/public-question.service.js';
import {PublicCatalogService} from '../src/catalog/public-catalog.js';
import {PublicSearchModule,PublicSearchService} from '../src/search/public-search.js';
import {MeiliSearchSource,readSearchConfig} from '../src/search/search-source.js';
import type {SearchCandidate,SearchSource} from '../src/search/search-source.js';
import {createSearchFixture} from './fixtures/public-search.js';

let fixture:Awaited<ReturnType<typeof createSearchFixture>>,app:Awaited<ReturnType<typeof createApiApplication>>;
let posts:string[],hidden:string,inactive:string,pending:string,catalog:string[],firstPublication:string,currentPublication:string;
let candidates:{posts:SearchCandidate[];catalog:SearchCandidate[]}={posts:[],catalog:[]},unavailable=false,dbUnavailable=false,calls:number[],dbCalls:number,delayCalls:number;
const key=randomBytes(32);
const source:SearchSource={identity:'isolated-source',async search(type,_q,offset,limit){calls.push(offset);if(unavailable)throw Error('offline');return type==='lineups'?[]:candidates[type].slice(offset,offset+limit);}};
const params=(q='隔离',type='posts',cursor?:string)=>new URLSearchParams({q,type,...cursor?{cursor}:{}}).toString();
const get=(q='隔离',type='posts',cursor?:string)=>app.inject({method:'GET',url:'/api/v1/search?'+params(q,type,cursor)});

beforeAll(async()=>{
 fixture=await createSearchFixture();const {db}=fixture;
 posts=[];for(let i=0;i<24;i++)posts.push(await fixture.post('隔离公开帖子 '+i));
 hidden=await fixture.post('隔离已隐藏');await db.query("UPDATE posts SET status='HIDDEN' WHERE id=$1",[hidden]);
 const inactiveAuthor=await fixture.user();inactive=await fixture.post('隔离停用作者',inactiveAuthor);await db.query("UPDATE users SET status='DELETION_PENDING' WHERE id=$1",[inactiveAuthor]);
 pending=await fixture.post('隔离待审核',undefined,false);
 catalog=fixture.catalogIds;firstPublication=await fixture.publishCatalog(catalog[0]!);currentPublication=await fixture.publishCatalog(catalog[0]!,2,firstPublication);
 const postsService=new PublicQuestionService(db,key,'search-test-posts'),catalogService=new PublicCatalogService(db,key,'search-test-catalog');
 const tracked={query:async (...args:Parameters<typeof db.query>)=>{if(/^\s*SELECT\s+EXISTS/i.test(args[0]))delayCalls++;else dbCalls++;if(dbUnavailable)throw Error('isolated database unavailable');return db.query(...args);}};
 app=await createApiApplication(PublicSearchModule.configure(new PublicSearchService(tracked,postsService,catalogService,key,'search-test',source)));
},120000);
afterAll(async()=>{await app?.close();await fixture?.close();});

describe('统一搜索公开性、候选分页与降级',()=>{
 it('只返回数据库当前公开修订，过滤隐藏、停用、待审及旧版本候选，不透传索引文本',async()=>{
  unavailable=false;calls=[];dbCalls=0;delayCalls=0;
  candidates.posts=[{id:hidden,revision:'1'},{id:inactive,revision:'1'},{id:pending,revision:'1'},{id:posts[0]!,revision:'2'},...posts.map(id=>({id,revision:'1',title:'索引私有文本'}))];
  const first=await get();expect(first.statusCode,first.body).toBe(200);const a=first.json().data;
  expect(a.mode).toBe('indexed');expect(a.notice).toBe('INDEX_REFRESHING');expect(a.items).toHaveLength(20);expect(a.hasMore).toBe(true);expect(a.nextCursor).toBeTruthy();
  expect(a.items.map((row:{id:string})=>row.id)).toEqual(posts.slice(0,20));
  for(const id of [hidden,inactive,pending])expect(first.body).not.toContain(id);
  expect(first.body).not.toContain('索引私有文本');expect(dbCalls).toBe(1);expect(delayCalls).toBe(1);
  const second=await get('隔离','posts',a.nextCursor);expect(second.statusCode,second.body).toBe(200);
  expect(second.json().data.items.map((row:{id:string})=>row.id)).toEqual(posts.slice(20));expect(second.json().data.hasMore).toBe(false);
  expect(calls).toEqual([0,24]);
 });
 it('继续抓取被过滤的候选，并限定每批一次数据库核验',async()=>{
  unavailable=false;calls=[];dbCalls=0;delayCalls=0;
  candidates.posts=[...Array.from({length:51},()=>({id:randomUUID(),revision:'1'})),...posts.map(id=>({id,revision:'1'}))];
  const response=await get('二次抓取');expect(response.statusCode,response.body).toBe(200);
  expect(response.json().data.items.map((row:{id:string})=>row.id)).toEqual(posts.slice(0,20));expect(calls).toEqual([0,50]);expect(dbCalls).toBe(2);expect(delayCalls).toBe(1);
 });
 it('资料索引旧发布版本、未发布和未知条目不泄漏，只返回当前发布版本',async()=>{
  candidates.catalog=[{id:catalog[0]!,revision:firstPublication},{id:catalog[1]!,revision:randomUUID()},{id:randomUUID(),revision:randomUUID()},{id:catalog[0]!,revision:currentPublication}];
  const response=await get('资料','catalog');expect(response.statusCode,response.body).toBe(200);const data=response.json().data;
  expect(data.items).toEqual([expect.objectContaining({id:catalog[0],title:'隔离资料2'})]);expect(data.notice).toBe('INDEX_REFRESHING');
  expect(response.body).not.toContain('隔离资料1');expect(response.body).not.toContain(catalog[1]);
 });
 it('filters obsolete generation even when the publication revision remains unchanged',async()=>{
  const result=await fixture.db.query("SELECT generation FROM search_index_objects WHERE kind='posts' AND target_id=$1",[posts[0]]);
  const generation=(result.rows[0] as {generation:number}).generation;
  expect(generation).toBeGreaterThan(1);candidates.posts=[{id:posts[0]!,revision:'1',generation:generation-1},{id:posts[0]!,revision:'1',generation}];
  const response=await get('隔离代次');expect(response.statusCode,response.body).toBe(200);
  expect(response.json().data.items.map((row:{id:string})=>row.id)).toEqual([posts[0]]);expect(response.json().data.notice).toBe('INDEX_REFRESHING');
 });
 it('单页扫描最多250候选、最多扫描1000，允许空页继续，不泄漏过滤候选',async()=>{
  candidates.posts=[...Array.from({length:1000},()=>({id:randomUUID(),revision:'1'})),...posts.map(id=>({id,revision:'1'}))];calls=[];dbCalls=0;delayCalls=0;
  let cursor:string|undefined;
  for(let i=0;i<4;i++){
   const response=await get('大量隐藏','posts',cursor);expect(response.statusCode,response.body).toBe(200);const data=response.json().data;
   expect(data.items).toEqual([]);expect(data.notice).toBe('WINDOW_LIMIT');expect(data.hasMore).toBe(i<3);cursor=data.nextCursor??undefined;
  }
  expect(calls).toHaveLength(20);expect(dbCalls).toBe(20);expect(delayCalls).toBe(4);expect(Math.max(...calls)).toBe(950);
 });
 it('绑定关键词、分类和签名，拒绝跨查询、伪造及重复参数',async()=>{
  candidates.posts=posts.map(id=>({id,revision:'1'}));const first=await get('原词'),cursor=first.json().data.nextCursor as string;expect(cursor).toBeTruthy();
  expect((await get('其他词','posts',cursor)).statusCode).toBe(400);expect((await get('原词','catalog',cursor)).statusCode).toBe(400);
  const forged=cursor.slice(0,-1)+(cursor.endsWith('a')?'b':'a');expect((await get('原词','posts',forged)).statusCode).toBe(400);
  for(const query of ['type=posts','q=x&type=posts&type=catalog','q=x&unknown=1','q=x&type=wrong','q=','q='+encodeURIComponent('界'.repeat(81))])expect((await app.inject({method:'GET',url:'/api/v1/search?'+query})).statusCode,query).toBe(400);
 });
 it('索引游标到期或环境、来源变化时拒绝继续',async()=>{
  candidates.posts=posts.map(id=>({id,revision:'1'}));const cursor=(await get('隔离')).json().data.nextCursor as string;expect(cursor).toBeTruthy();
  const {db}=fixture,postsService=new PublicQuestionService(db,key,'search-test-posts'),catalogService=new PublicCatalogService(db,key,'search-test-catalog');
  const namespaceChanged=new PublicSearchService(db,postsService,catalogService,key,'other-namespace',source);
  const sourceChanged=new PublicSearchService(db,postsService,catalogService,key,'search-test',{...source,identity:'different-source'});
  await expect(namespaceChanged.search({q:'隔离',type:'posts',cursor})).rejects.toMatchObject({status:400});
  await expect(sourceChanged.search({q:'隔离',type:'posts',cursor})).rejects.toMatchObject({status:400});
  const now=Date.now();const clock=vi.spyOn(Date,'now').mockReturnValue(now+301000);
  try{expect((await get('隔离','posts',cursor)).statusCode).toBe(400);}finally{clock.mockRestore();}
 });
 it('候选服务忽略中止时在限时后降级基础搜索',async()=>{
  const {db}=fixture,postsService=new PublicQuestionService(db,key,'search-test-posts'),catalogService=new PublicCatalogService(db,key,'search-test-catalog');
  const never:SearchSource={identity:'timeout-source',search:async()=>new Promise(()=>{})};
  const slow=new PublicSearchService(db,postsService,catalogService,key,'search-test',never);
  const started=Date.now(),result=await slow.search({q:'隔离公开帖子',type:'posts'});
  expect(result.mode).toBe('basic');expect(result.notice).toBe('FULLTEXT_UNAVAILABLE');expect(result.items).toHaveLength(20);expect(Date.now()-started).toBeLessThan(6000);
 },10000);
 it('搜索服务首页不可用时回退可见标题匹配，分页期间失效返回409',async()=>{
  unavailable=true;const fallback=await get('隔离公开帖子');expect(fallback.statusCode,fallback.body).toBe(200);const basic=fallback.json().data;
  expect(basic.mode).toBe('basic');expect(basic.notice).toBe('FULLTEXT_UNAVAILABLE');expect(basic.items).toHaveLength(20);expect(basic.hasMore).toBe(true);
  unavailable=false;const basicNext=await get('隔离公开帖子','posts',basic.nextCursor);expect(basicNext.statusCode,basicNext.body).toBe(200);expect(basicNext.json().data.mode).toBe('basic');
  candidates.posts=posts.map(id=>({id,revision:'1'}));const indexed=(await get('隔离')).json().data;expect(indexed.mode).toBe('indexed');
  unavailable=true;expect((await get('隔离','posts',indexed.nextCursor)).statusCode).toBe(409);unavailable=false;
 });
 it('数据库读取失败时返回错误，不伪装成空结果或搜索降级成功',async()=>{
  candidates.posts=[{id:posts[0]!,revision:'1'}];dbUnavailable=true;
  try{const response=await get('隔离');expect(response.statusCode).toBe(500);expect(response.body).not.toContain('隔离公开帖子');}
  finally{dbUnavailable=false;}
 });
});

describe('Meilisearch 只读候选适配',()=>{
 it('仅请求编号、版本与代次，限制索引位置与响应格式，不暴露服务密钥',async()=>{
  const requests:{url:string;init:RequestInit|undefined}[]=[];
  const request:typeof fetch=async (url,init)=>{requests.push({url:String(url),init});return new Response(JSON.stringify({hits:[{id:posts[0],revision:1,generation:5,title:'不可透传标题'}]}),{status:200});};
  const adapter=new MeiliSearchSource({url:'https://search.example.test',key:'isolated-key-123456789',postsIndex:'posts_1',catalogIndex:'catalog_1'},request);
  expect(await adapter.search('posts','100%_',20,50,new AbortController().signal)).toEqual([{id:posts[0],revision:'1',generation:5}]);
  expect(requests[0]!.url).toBe('https://search.example.test/indexes/posts_1/search');expect(JSON.parse(String(requests[0]!.init?.body))).toEqual({q:'100%_',offset:20,limit:50,attributesToRetrieve:['id','revision','generation']});
  expect(requests[0]!.init).toMatchObject({method:'POST',redirect:'error'});expect(adapter.identity).not.toContain('isolated-key');
 });
 it('拒绝部分配置、非安全远程地址、不可信返回和无效候选',async()=>{
  expect(readSearchConfig({})).toBeUndefined();
  for(const env of [{SEARCH_URL:'https://example.test'},{SEARCH_URL:'http://remote.test',SEARCH_API_KEY:'1234567890123456',SEARCH_POSTS_INDEX:'p',SEARCH_CATALOG_INDEX:'c'},{SEARCH_URL:'https://example.test',SEARCH_API_KEY:'1234567890123456',SEARCH_POSTS_INDEX:'same',SEARCH_CATALOG_INDEX:'same'}])expect(()=>readSearchConfig(env)).toThrow();
  const cfg={url:'https://example.test',key:'1234567890123456',postsIndex:'posts',catalogIndex:'catalog'};
  for(const value of [{hits:[{id:'bad',revision:1,generation:1}]},{hits:[{id:posts[0],revision:0,generation:1}]},{hits:[{id:posts[0],revision:1}]},{hits:[{id:posts[0],revision:1,generation:0}]},{hits:'bad'}]){
   const adapter=new MeiliSearchSource(cfg,async()=>new Response(JSON.stringify(value)));await expect(adapter.search('posts','x',0,50,new AbortController().signal)).rejects.toThrow();
  }
  const oversized=new MeiliSearchSource(cfg,async()=>new Response(JSON.stringify({hits:[],extra:'x'.repeat(65536)})));
  await expect(oversized.search('posts','x',0,50,new AbortController().signal)).rejects.toThrow();
 });
});
