import {afterAll,beforeAll,beforeEach,describe,expect,it} from 'vitest';
import {randomBytes,randomUUID} from 'node:crypto';
import {createApiApplication} from '../src/application.js';
import {PublicQuestionService} from '../src/questions/public-question.service.js';
import {PublicCatalogService} from '../src/catalog/public-catalog.js';
import {PublicSearchModule,PublicSearchService} from '../src/search/public-search.js';
import type {SearchCandidate,SearchSource} from '../src/search/search-source.js';
import {createSearchFixture} from './fixtures/public-search.js';

let fixture:Awaited<ReturnType<typeof createSearchFixture>>,app:Awaited<ReturnType<typeof createApiApplication>>;
let posts:string[],catalogId:string,offline=false,failFreshness=false,freshnessCalls=0,candidates:SearchCandidate[]=[];
const source:SearchSource={identity:'search-delay-isolated',async search(_type,_q,offset,limit){if(offline)throw Error('isolated offline');return candidates.slice(offset,offset+limit);}};
const search=(type='posts',cursor?:string)=>app.inject({method:'GET',url:'/api/v1/search?'+new URLSearchParams({q:'延迟隔离',type,...cursor?{cursor}:{}})});

beforeAll(async()=>{
 fixture=await createSearchFixture();const db=fixture.db,key=randomBytes(32);
 posts=[];for(let i=0;i<21;i++)posts.push(await fixture.post('延迟隔离 '+i));
 catalogId=fixture.catalogIds[0]!;
 const tracked={query:async (...args:Parameters<typeof db.query>)=>{
  if(/^\s*SELECT\s+EXISTS/i.test(args[0])){freshnessCalls++;if(failFreshness)throw Error('isolated delay query failed');}
  return db.query(...args);
 }};
 app=await createApiApplication(PublicSearchModule.configure(new PublicSearchService(tracked,new PublicQuestionService(db,key,'delay-posts'),new PublicCatalogService(db,key,'delay-catalog'),key,'delay-test',source)));
},120000);
beforeEach(async()=>{
 offline=false;failFreshness=false;freshnessCalls=0;candidates=[];
 await fixture.db.query('UPDATE search_index_objects SET applied_generation=generation,pending_since=NULL',[]);
});
afterAll(async()=>{await app?.close();await fixture?.close();});
async function pending(kind:'posts'|'catalog',id:string,seconds:number){
 await fixture.db.query("UPDATE search_index_objects SET generation=generation+1,pending_since=clock_timestamp()-($3::int * interval '1 second') WHERE kind=$1 AND target_id=$2",[kind,id,seconds]);
}

describe('公开搜索索引延迟',()=>{
 it('仅在当前分类存在超过一分钟的未完成任务时提示，空结果也提示，完成后消失',async()=>{
  await pending('posts',posts[0]!,30);
  let result=await search();expect(result.statusCode,result.body).toBe(200);expect(result.json().data).not.toHaveProperty('indexDelayed');
  await pending('catalog',catalogId,120);
  result=await search();expect(result.json().data).not.toHaveProperty('indexDelayed');
  result=await search('catalog');expect(result.json().data).toMatchObject({mode:'indexed',items:[],indexDelayed:true});
  await pending('posts',posts[1]!,61);
  result=await search();expect(result.json().data).toMatchObject({mode:'indexed',items:[],indexDelayed:true});expect(result.body).not.toContain(posts[1]);
  await fixture.db.query("UPDATE search_index_objects SET applied_generation=generation WHERE kind='posts' AND target_id=$1",[posts[1]]);
  result=await search();expect(result.json().data).not.toHaveProperty('indexDelayed');
  expect(freshnessCalls).toBe(5);
 });
 it('索引续页重新检查延迟状态，且与旧修订过滤和窗口提示并存',async()=>{
  await pending('posts',posts[0]!,120);
  candidates=[{id:randomUUID(),revision:'1'},...posts.map(id=>({id,revision:'1'}))];
  const first=await search();expect(first.statusCode,first.body).toBe(200);const firstPage=first.json().data;
  expect(firstPage).toMatchObject({notice:'INDEX_REFRESHING',indexDelayed:true,hasMore:true});
  await fixture.db.query("UPDATE search_index_objects SET applied_generation=generation WHERE kind='posts' AND target_id=$1",[posts[0]]);
  const next=await search('posts',firstPage.nextCursor);expect(next.statusCode,next.body).toBe(200);expect(next.json().data).not.toHaveProperty('indexDelayed');
  await pending('posts',posts[0]!,120);candidates=Array.from({length:250},()=>({id:randomUUID(),revision:'1'}));
  const limited=await search();expect(limited.statusCode,limited.body).toBe(200);expect(limited.json().data).toMatchObject({notice:'WINDOW_LIMIT',indexDelayed:true,items:[]});
  expect(freshnessCalls).toBe(3);
 });
 it('来源不可用时基础搜索不访问延迟状态；状态查询失败按数据库错误处理',async()=>{
  await pending('posts',posts[0]!,120);offline=true;failFreshness=true;
  let result=await search();expect(result.statusCode,result.body).toBe(200);expect(result.json().data).toMatchObject({mode:'basic',notice:'FULLTEXT_UNAVAILABLE'});expect(result.json().data).not.toHaveProperty('indexDelayed');expect(freshnessCalls).toBe(0);
  offline=false;result=await search();expect(result.statusCode).toBe(500);expect(result.body).not.toContain(posts[0]);expect(freshnessCalls).toBe(1);
 });
});
