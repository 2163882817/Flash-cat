import {describe,expect,it} from 'vitest';
import {feedReturn,feedSearch,MAX_FEED_PAGES,parseFeedSearch,readFeedPosition,safeFeedPath,saveFeedPosition} from './feed-state';
import type {FeedPosition} from './feed-state';

const memoryStorage=()=>{
 const data=new Map<string,string>();
 return {getItem:(key:string)=>data.get(key)??null,setItem:(key:string,value:string)=>{data.set(key,value);},data};
};
const anchor='123e4567-e89b-42d3-a456-426614174004';
const moment=2000000000000;

describe('首页筛选及返回状态',()=>{
 it('筛选 URL 往返并拒绝重复或非法参数',()=>{
  const query={sort:'latest' as const,type:'QUESTION' as const,version:'1.0 版本',gameplay:'家园探索'};
  expect(parseFeedSearch(feedSearch(query))).toEqual(query);
  expect(feedSearch({sort:'latest'})).toBe('');
  expect(()=>parseFeedSearch('?version=x&version=y')).toThrow();
  expect(()=>parseFeedSearch('?__proto__=x')).toThrow();
  expect(()=>parseFeedSearch('?sort=popular')).toThrow();
  expect(()=>parseFeedSearch('?version=')).toThrow();
 });
 it('板块和标签筛选随三种分流写入URL并可还原',()=>{
  const board='123e4567-e89b-42d3-a456-426614174011',tag='123e4567-e89b-42d3-a456-426614174012';
  for(const sort of ['latest','recommended','following'] as const){const query={sort,board,tag};expect(parseFeedSearch(feedSearch(query))).toEqual(query);}
  expect(()=>parseFeedSearch('?board=bad')).toThrow();
 });
 it('返回位置只允许站内真实列表和合法历史 key',()=>{
  expect(safeFeedPath('/?type=QUESTION&version=v1')).toBe('/?type=QUESTION&version=v1');
  expect(safeFeedPath('/questions?gameplay=%E5%AE%B6%E5%9B%AD')).toBe('/questions?gameplay=%E5%AE%B6%E5%9B%AD');
  for(const path of ['https://evil.test/','//evil.test/','/questions/abc','/login','/?version=a#hash','/?type=UNKNOWN','/?version=a&version=b'])expect(safeFeedPath(path)).toBeNull();
  expect(feedReturn({feedReturn:{path:'/?type=QUESTION',key:'abc123'}})).toEqual({path:'/?type=QUESTION',key:'abc123'});
  expect(feedReturn({feedReturn:{path:'//evil.test/',key:'abc123'}})).toBeNull();
  expect(feedReturn({feedReturn:{path:'/',key:'bad key'}})).toBeNull();
 });
 it('仅保存受限位置元数据，校验路径、过期时间、页数和锚点',()=>{
  const storage=memoryStorage(),key='test_position_1';
  const position={path:'/?type=QUESTION',pageCount:3,y:1250,anchor:{id:anchor,offset:25},savedAt:moment,title:'不应保存',body:'不应保存正文'};
  saveFeedPosition(storage,key,position,moment);
  expect(readFeedPosition(storage,key,position.path,moment)).toEqual({path:position.path,pageCount:3,y:1250,anchor:{id:anchor,offset:25},savedAt:moment});
  expect([...storage.data.values()][0]).not.toContain('不应保存');
  expect(readFeedPosition(storage,key,'/',moment)).toBeNull();
  expect(readFeedPosition(storage,key,position.path,moment+30*60*1000+1)).toBeNull();
  for(const [index,value] of [
   {...position,pageCount:MAX_FEED_PAGES+1},{...position,y:Infinity},{...position,savedAt:moment+1},
   {...position,anchor:{id:'bad',offset:0}},{...position,path:'//evil.test/'},
  ].entries()){
   const invalidKey='invalid_position_'+index;
   saveFeedPosition(storage,invalidKey,value as FeedPosition,moment);
   expect(readFeedPosition(storage,invalidKey,value.path,moment)).toBeNull();
  }
 });
 it('最多保留十二个入口，存储不可用时可在内存恢复',()=>{
  const storage=memoryStorage();
  for(let i=0;i<14;i++)saveFeedPosition(storage,'bounded_'+i,{path:'/',pageCount:1,y:i,savedAt:moment},moment);
  const serialized=JSON.parse([...storage.data.values()][0]);expect(serialized.length).toBeLessThanOrEqual(12);
  expect(readFeedPosition(storage,'bounded_0','/',moment)).toBeNull();
  expect(readFeedPosition(storage,'bounded_13','/',moment)?.y).toBe(13);
  const broken={getItem(){throw Error('拒绝访问');},setItem(){throw Error('拒绝访问');}};
  expect(()=>saveFeedPosition(broken,'memory_fallback',{path:'/',pageCount:1,y:80,savedAt:moment},moment)).not.toThrow();
  expect(readFeedPosition(broken,'memory_fallback','/',moment)?.y).toBe(80);
 });
 it('旧 sessionStorage 无法覆盖写入失败后更新的内存位置',()=>{
  const storage=memoryStorage(),key='stale_storage_fallback';
  saveFeedPosition(storage,key,{path:'/',pageCount:1,y:100,savedAt:moment},moment);
  const failedWrite={getItem:storage.getItem,setItem(){throw Error('配额不足');}};
  saveFeedPosition(failedWrite,key,{path:'/',pageCount:2,y:600,savedAt:moment+1},moment+1);
  expect(readFeedPosition(failedWrite,key,'/',moment+2)).toMatchObject({pageCount:2,y:600,savedAt:moment+1});
 });
});
