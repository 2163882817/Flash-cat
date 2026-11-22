import {expect,it,vi,afterEach} from 'vitest';
import {readPublicFeed,readPublicQuestion,readPublicQuestions} from './public-question-client';
const id='123e4567-e89b-42d3-a456-426614174004';
const dto={id,title:'公开标题',body:'这是真实公开提问的正文内容。',version:'版本未说明',publishedAt:'2026-11-05T10:00:00.000Z',hasImage:true,revision:1};
afterEach(()=>vi.unstubAllGlobals());
it('仅从公开API读取并丢弃额外字段，且不携带账号 Cookie',async()=>{
 const fetcher=vi.fn().mockResolvedValueOnce(new Response(JSON.stringify({data:{...dto,token:'secret'}}))).mockResolvedValueOnce(new Response(JSON.stringify({data:{items:[dto],hasMore:false,nextCursor:null}})));vi.stubGlobal('fetch',fetcher);
 expect(await readPublicQuestion(id)).toEqual({...dto,type:'QUESTION'});expect((await readPublicQuestions()).items[0]).not.toHaveProperty('body');
 expect(fetcher.mock.calls[0][0]).toBe('/api/v1/posts/'+id);expect(fetcher.mock.calls[0][1]).toMatchObject({credentials:'omit',cache:'no-store'});
});
it('公开读取失败时抛出错误，不回退演示数据',async()=>{
 vi.stubGlobal('fetch',vi.fn().mockResolvedValue(new Response('{}',{status:503})));await expect(readPublicQuestion(id)).rejects.toMatchObject({status:503});
});
it('真实内容流发送编码后的筛选和取消信号，失败不回退本机示例',async()=>{
 const fetcher=vi.fn().mockResolvedValueOnce(new Response(JSON.stringify({data:{items:[],hasMore:false,nextCursor:null}}))).mockResolvedValueOnce(new Response('{}',{status:503}));vi.stubGlobal('fetch',fetcher);
 const controller=new AbortController();await readPublicFeed({sort:'latest',type:'QUESTION',q:'  100%_\\噜咪  ',version:'1.0 更新',gameplay:'家园'},controller.signal);
 const [path,options]=fetcher.mock.calls[0];const url=new URL(path,'https://example.test');
 expect(url.pathname).toBe('/api/v1/posts');expect(Object.fromEntries(url.searchParams)).toEqual({sort:'latest',type:'QUESTION',q:'100%_\\噜咪',version:'1.0 更新',gameplay:'家园'});
 expect(options).toMatchObject({credentials:'omit',cache:'no-store',signal:controller.signal});
 await expect(readPublicFeed({sort:'latest'})).rejects.toMatchObject({status:503});
});
