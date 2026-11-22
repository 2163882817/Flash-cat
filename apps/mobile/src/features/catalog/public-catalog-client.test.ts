import {afterEach,expect,it,vi} from 'vitest';
import {readPublicCatalog,readPublishedLumi} from './public-catalog-client';
const id='123e4567-e89b-42d3-a456-426614174000',other='123e4567-e89b-42d3-a456-426614174001',stamp='2026-11-14T12:09:01.421Z';
const fields={name:'已核实伙伴',attributes:['火'],stage:1,category:null,acquisition:null,stats:{attack:null,defense:0,health:2,work:null},gameVersion:null};
const item={id,publicationId:other,version:1,baseRevisionNo:1,fields,sourceUrl:'https://wiki.biligame.com/lumi/fire',evidenceUrl:'https://example.org/proof',sourceCheckedAt:stamp,publishedAt:stamp};
const page={items:[item],hasMore:false,nextCursor:null,facets:{attributes:['火'],stages:[1],gameVersions:[]}};
const response=(value:unknown)=>new Response(JSON.stringify({data:value}));
afterEach(()=>{vi.unstubAllGlobals();vi.useRealTimers();});
it('发送规范筛选并仅无凭据读取公开已发布字段',async()=>{
 const fetcher=vi.fn().mockResolvedValueOnce(response(page)).mockResolvedValueOnce(response(item));vi.stubGlobal('fetch',fetcher);
 expect((await readPublicCatalog({q:' 火 ',attribute:'火',stage:'1'})).items[0]).toEqual(item);expect(await readPublishedLumi(id)).toEqual(item);
 const [path,options]=fetcher.mock.calls[0],url=new URL(path,'https://example.test');expect(url.pathname).toBe('/api/v1/catalog');expect(Object.fromEntries(url.searchParams)).toEqual({q:'火',attribute:'火',stage:'1'});expect(options).toMatchObject({credentials:'omit',cache:'no-store',headers:{Accept:'application/json'}});
 expect(fetcher.mock.calls[1][0]).toBe('/api/v1/catalog/'+id);
});
it('拒绝伪造对象、额外隐私字段、非法来源和筛选',async()=>{
 const fetcher=vi.fn().mockResolvedValueOnce(response({...item,id:other})).mockResolvedValueOnce(response({...page,items:[{...item,publishedBy:'private'}]})).mockResolvedValueOnce(response({...item,sourceUrl:'javascript:alert(1)'}));vi.stubGlobal('fetch',fetcher);
 await expect(readPublishedLumi(id)).rejects.toMatchObject({status:0});await expect(readPublicCatalog()).rejects.toMatchObject({status:0});await expect(readPublishedLumi('fire')).rejects.toMatchObject({status:0});
 expect(()=>readPublicCatalog({stage:'4' as '1'})).toThrow();await expect(readPublishedLumi('../private')).rejects.toMatchObject({status:404});expect(fetcher).toHaveBeenCalledTimes(3);
});
it('保留404/503且别名可解析公开条目，不回退导入快照',async()=>{
 const fetcher=vi.fn().mockResolvedValueOnce(new Response('{}',{status:404})).mockResolvedValueOnce(new Response('{}',{status:503})).mockResolvedValueOnce(response(item));vi.stubGlobal('fetch',fetcher);
 await expect(readPublishedLumi('fire')).rejects.toMatchObject({status:404});await expect(readPublicCatalog()).rejects.toMatchObject({status:503});expect(await readPublishedLumi('fire')).toEqual(item);
});
it('超时及外部取消会中断请求，均不返回演示数据',async()=>{
 vi.useFakeTimers();const fetcher=vi.fn().mockImplementation((_url:string,options:RequestInit)=>new Promise((_resolve,reject)=>{const signal=options.signal!;if(signal.aborted)reject(Error('aborted'));else signal.addEventListener('abort',()=>reject(Error('aborted')),{once:true});}));vi.stubGlobal('fetch',fetcher);
 const timeout=readPublicCatalog();const timeoutCheck=expect(timeout).rejects.toMatchObject({status:0});await vi.advanceTimersByTimeAsync(10000);await timeoutCheck;
 const controller=new AbortController(),request=readPublishedLumi(id,controller.signal),requestCheck=expect(request).rejects.toMatchObject({status:0});controller.abort();await requestCheck;
 const already=new AbortController();already.abort();await expect(readPublishedLumi(id,already.signal)).rejects.toMatchObject({status:0});
});
