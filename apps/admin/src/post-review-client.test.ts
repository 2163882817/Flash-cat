import {beforeEach,expect,it,vi} from 'vitest';
const response=(data:unknown)=>new Response(JSON.stringify({data}));
const id='123e4567-e89b-42d3-a456-426614174004',at='2026-11-04T12:00:00.000Z';
const item={id,postId:id,authorId:id,revision:1,version:1,state:'PENDING_REVIEW',question:{title:'标题',body:'这些文字至少达到十个字符。',version:'版本未说明'},createdAt:at,updatedAt:at,lastReason:null,history:[]};
beforeEach(()=>{vi.resetModules();vi.unstubAllGlobals();});
it('队列使用后台地址、预期账号条件及禁缓存',async()=>{
  const fetcher=vi.fn().mockResolvedValue(response({items:[{...item,privateField:'secret'}],hasMore:false,nextCursor:null}));vi.stubGlobal('fetch',fetcher);
  const {readPostReviews}=await import('./admin-client');const page=await readPostReviews('PENDING_REVIEW','operator-test','cursor+value');
  expect(page.items[0]).not.toHaveProperty('privateField');expect(fetcher.mock.calls[0][0]).toBe('/api/admin/v1/post-reviews?state=PENDING_REVIEW&cursor=cursor%2Bvalue');
  expect(fetcher.mock.calls[0][1]).toMatchObject({credentials:'include',cache:'no-store',headers:{'X-Expected-Admin':'operator-test'}});
});
it('处理包含版本和理由，409不自动重试；图片按本人条件读取',async()=>{
  const fetcher=vi.fn().mockResolvedValueOnce(response({enabled:true,csrfToken:'token'})).mockResolvedValueOnce(new Response('',{status:409})).mockResolvedValueOnce(new Response(new Blob(['image']),{headers:{'Content-Type':'image/webp'}}));vi.stubGlobal('fetch',fetcher);
  const {decidePostReview,readPostReviewImage}=await import('./admin-client');
  await expect(decidePostReview(id,'approve',3,'审核理由','operator-test')).rejects.toMatchObject({status:409});
  expect(fetcher.mock.calls).toHaveLength(2);expect(fetcher.mock.calls[1][0]).toBe(`/api/admin/v1/post-reviews/${id}/approve`);
  expect(fetcher.mock.calls[1][1]).toMatchObject({method:'POST',credentials:'include',cache:'no-store',headers:{'X-Expected-Admin':'operator-test','X-CSRF-Token':'token'},body:JSON.stringify({expectedVersion:3,reason:'审核理由'})});
  expect((await readPostReviewImage(id,'operator-test',new AbortController().signal)).size).toBe(5);
  expect(fetcher.mock.calls[2][0]).toBe(`/api/admin/v1/post-reviews/${id}/image`);expect(fetcher.mock.calls[2][1].headers['X-Expected-Admin']).toBe('operator-test');
});
