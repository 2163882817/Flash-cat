import {afterEach,describe,expect,it,vi} from 'vitest';
import {readPublicSearch} from './public-search-client';

const item={id:'123e4567-e89b-42d3-a456-426614174004',title:'隔离公开标题',version:'v1',publishedAt:'2026-11-16T00:00:00.000Z',excerpt:'公开摘要'};
const page={q:'100%_\\噜咪',type:'posts',mode:'indexed',notice:null,items:[item],hasMore:false,nextCursor:null};
const reply=(value:unknown,status=200)=>new Response(JSON.stringify({data:value}),{status});
afterEach(()=>{vi.unstubAllGlobals();vi.useRealTimers();});

describe('统一公开搜索客户端',()=>{
 it('发送精确筛选并拒绝与请求不同的筛选回显',async()=>{
  const fetcher=vi.fn();vi.stubGlobal('fetch',fetcher);
  const input={q:page.q,type:'posts' as const,version:' v1 ',gameplay:' 探索 '};
  fetcher.mockResolvedValueOnce(reply({...page,version:'v1',gameplay:'探索'}));
  expect(await readPublicSearch(input)).toMatchObject({version:'v1',gameplay:'探索'});
  const [path,options]=fetcher.mock.calls[0];expect(Object.fromEntries(new URL(path,'https://example.test').searchParams)).toMatchObject({version:'v1',gameplay:'探索'});expect(options.credentials).toBe('omit');
  for(const result of [{...page,version:'v2',gameplay:'探索'},{...page,version:'v1'},{...page,version:'v1',gameplay:'培养'}]){
   fetcher.mockResolvedValueOnce(reply(result));await expect(readPublicSearch(input)).rejects.toMatchObject({status:0});
  }
  fetcher.mockResolvedValueOnce(reply({...page,version:'v1'}));await expect(readPublicSearch({q:page.q,type:'posts'})).rejects.toMatchObject({status:0});
 });
 it('保留索引延迟状态且拒绝无效状态',async()=>{
  const fetcher=vi.fn();vi.stubGlobal('fetch',fetcher);
  fetcher.mockResolvedValueOnce(reply({...page,notice:'INDEX_REFRESHING',indexDelayed:true}));
  expect(await readPublicSearch({q:page.q,type:'posts'})).toMatchObject({notice:'INDEX_REFRESHING',indexDelayed:true});
  for(const result of [{...page,indexDelayed:'true'},{...page,mode:'basic',notice:'FULLTEXT_UNAVAILABLE',indexDelayed:true}]){
   fetcher.mockResolvedValueOnce(reply(result));await expect(readPublicSearch({q:page.q,type:'posts'})).rejects.toMatchObject({status:0});
  }
 });
 it('编码关键词、分类及游标，不发送账号凭证，保留取消信号',async()=>{
  const fetcher=vi.fn().mockResolvedValue(reply(page));vi.stubGlobal('fetch',fetcher);
  const controller=new AbortController();expect(await readPublicSearch({q:'  100%_\\噜咪  ',type:'posts',cursor:'prev.cursor'},controller.signal)).toEqual(page);
  const [path,options]=fetcher.mock.calls[0],url=new URL(path,'https://example.test');
  expect(url.pathname).toBe('/api/v1/search');expect(Object.fromEntries(url.searchParams)).toEqual({q:'100%_\\噜咪',type:'posts',cursor:'prev.cursor'});
  expect(options).toMatchObject({credentials:'omit',cache:'no-store'});expect(options.signal).toBeInstanceOf(AbortSignal);
 });
 it('拒绝参数无效、损坏结果、跨词跨分类响应及重复下一页游标',async()=>{
  const fetcher=vi.fn();vi.stubGlobal('fetch',fetcher);
  await expect(readPublicSearch({q:'',type:'posts'})).rejects.toMatchObject({status:400});expect(fetcher).not.toHaveBeenCalled();
  for(const result of [{...page,q:'其他词'},{...page,type:'catalog'},{...page,items:[{...item,private:'secret'}]},{...page,hasMore:true,nextCursor:'same.cursor'}]){
   fetcher.mockResolvedValueOnce(reply(result));await expect(readPublicSearch({q:page.q,type:'posts',cursor:'same.cursor'})).rejects.toMatchObject({status:0});
  }
 });
 it('保留服务端409和503，并拒绝网络错误作为成功结果',async()=>{
  const fetcher=vi.fn().mockResolvedValueOnce(reply({},409)).mockResolvedValueOnce(reply({},503)).mockRejectedValueOnce(Error('offline'));vi.stubGlobal('fetch',fetcher);
  await expect(readPublicSearch({q:page.q,type:'posts'})).rejects.toMatchObject({status:409});
  await expect(readPublicSearch({q:page.q,type:'posts'})).rejects.toMatchObject({status:503});
  await expect(readPublicSearch({q:page.q,type:'posts'})).rejects.toMatchObject({status:0});
 });
 it('请求忽略中止时仍有10秒超时，外部中止也能结束等待',async()=>{
  vi.useFakeTimers();vi.stubGlobal('fetch',vi.fn(()=>new Promise(()=>{})));
  const timed=readPublicSearch({q:page.q,type:'posts'}).catch(error=>error);await vi.advanceTimersByTimeAsync(10000);expect(await timed).toMatchObject({status:0});
  const controller=new AbortController(),cancelled=readPublicSearch({q:page.q,type:'posts'},controller.signal).catch(error=>error);controller.abort();expect(await cancelled).toMatchObject({status:0});
 });
});
