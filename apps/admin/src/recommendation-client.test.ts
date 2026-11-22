import {beforeEach,expect,it,vi} from 'vitest';
const id='123e4567-e89b-42d3-a456-426614174004',login='recommend-op';
const config={revision:1,weights:{completeness:20,featured:120,decayPerDay:5},featured:[],reason:'初始规则',updatedAt:'2026-11-08T10:00:00.000Z',editor:null};
const result={current:config,history:[config]},response=(data:unknown)=>new Response(JSON.stringify({data}));
beforeEach(()=>{vi.resetModules();vi.unstubAllGlobals();});
it('推荐配置读取、预览与条件写使用后台Cookie、预期管理员和CSRF',async()=>{
 const post={id,type:'QUESTION',title:'测试提问',body:'这是足够长度的测试提问正文。',version:'版本未说明',publishedAt:'2026-11-08T10:00:00.000Z',hasImage:false,revision:1};
 const fetcher=vi.fn().mockResolvedValueOnce(response(result)).mockResolvedValueOnce(response(post)).mockResolvedValueOnce(response({enabled:true,csrfToken:'test-csrf'})).mockResolvedValueOnce(response(result));vi.stubGlobal('fetch',fetcher);
 const {readRecommendation,previewRecommendedPost,saveRecommendation}=await import('./admin-client');
 expect(await readRecommendation(login)).toEqual(result);expect((await previewRecommendedPost(id,login)).id).toBe(id);
 const body={expectedRevision:1,weights:config.weights,featured:[{id,revision:1}],reason:'调整'};await saveRecommendation(body,login);
 expect(fetcher.mock.calls[0][0]).toBe('/api/admin/v1/recommendation');expect(fetcher.mock.calls[0][1]).toMatchObject({credentials:'include',cache:'no-store',headers:{'X-Expected-Admin':login}});
 expect(fetcher.mock.calls[1][0]).toBe('/api/admin/v1/recommendation/preview/'+id);
 expect(fetcher.mock.calls[3][1]).toMatchObject({method:'POST',credentials:'include',cache:'no-store',headers:{'X-Expected-Admin':login,'X-CSRF-Token':'test-csrf','Content-Type':'application/json'},body:JSON.stringify(body)});
});
it('版本冲突和不确定网络故障不伪造保存成功，也不自动重试',async()=>{
 const fetcher=vi.fn().mockResolvedValueOnce(response({enabled:true,csrfToken:'test-csrf'})).mockResolvedValueOnce(new Response('{}',{status:409})).mockRejectedValueOnce(Error('offline'));vi.stubGlobal('fetch',fetcher);
 const {saveRecommendation}=await import('./admin-client');const body={expectedRevision:1,weights:config.weights,featured:[],reason:'测试'};
 await expect(saveRecommendation(body,login)).rejects.toMatchObject({status:409});await expect(saveRecommendation(body,login)).rejects.toMatchObject({status:0});expect(fetcher).toHaveBeenCalledTimes(3);
});
