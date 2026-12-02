import {beforeEach,expect,it,vi} from 'vitest';
const post='123e4567-e89b-42d3-a456-426614174001',owner='123e4567-e89b-42d3-a456-426614174002',id='123e4567-e89b-42d3-a456-426614174003',key='123e4567-e89b-42d3-a456-426614174004';
const item={id,postId:post,parentId:null,rootId:null,version:1,status:'PENDING_REVIEW',createdAt:'2026-11-09T01:00:00.000Z',body:'这是测试评论',author:{userId:owner,nickname:'营地玩家'}};
const config=()=>new Response(JSON.stringify({data:{enabled:true,channel:'smtp',development:true,csrfToken:'token-1',policy:{userAgreementVersion:'v1',privacyPolicyVersion:'v1',userAgreementUrl:'/terms',privacyPolicyUrl:'/privacy'}}}));
beforeEach(()=>{vi.resetModules();vi.unstubAllGlobals();});
it('本人读取带预期账号并剥除非白名单字段，游客读取不携带身份',async()=>{
 const fetcher=vi.fn().mockResolvedValueOnce(new Response(JSON.stringify({data:{items:[{...item,privateField:'不得透出'}],hasMore:false,nextCursor:null}}))).mockResolvedValueOnce(new Response(JSON.stringify({data:{items:[],hasMore:false,nextCursor:null}})));vi.stubGlobal('fetch',fetcher);
 const {readComments}=await import('./comment-client');const own=await readComments(post,owner,undefined,undefined,undefined,true);expect(own.items[0]).not.toHaveProperty('privateField');expect(fetcher.mock.calls[0][0]).toBe(`/api/v1/me/posts/${post}/comments/mine`);expect(fetcher.mock.calls[0][1]).toMatchObject({credentials:'include',cache:'no-store',headers:{'X-Expected-Account':owner}});
 await readComments(post);expect(fetcher.mock.calls[1][0]).toBe(`/api/v1/posts/${post}/comments`);expect(fetcher.mock.calls[1][1]).toMatchObject({credentials:'omit',cache:'no-store'});
});
it('公开响应不能包含待审正文或其他帖子的评论',async()=>{
 const fetcher=vi.fn().mockResolvedValue(new Response(JSON.stringify({data:{items:[item],hasMore:false,nextCursor:null}})));vi.stubGlobal('fetch',fetcher);const {readComments}=await import('./comment-client');await expect(readComments(post)).rejects.toMatchObject({status:0});
 fetcher.mockResolvedValueOnce(new Response(JSON.stringify({data:{items:[{...item,status:'PUBLISHED',postId:id}],hasMore:false,nextCursor:null}})));await expect(readComments(post)).rejects.toMatchObject({status:0});
});
it('提交网络失败不自动重发，调用者原样重试使用同一标识和正文',async()=>{
 const fetcher=vi.fn().mockResolvedValueOnce(config()).mockRejectedValueOnce(Error('private network error')).mockResolvedValueOnce(new Response(JSON.stringify({data:item})));vi.stubGlobal('fetch',fetcher);
 const {submitComment}=await import('./comment-client');await expect(submitComment(post,{body:item.body},key,owner)).rejects.toMatchObject({status:0});expect(fetcher).toHaveBeenCalledTimes(2);
 expect(await submitComment(post,{body:item.body},key,owner)).toMatchObject({id,status:'PENDING_REVIEW'});expect(fetcher).toHaveBeenCalledTimes(3);for(const call of [fetcher.mock.calls[1],fetcher.mock.calls[2]]){expect(call[0]).toBe(`/api/v1/posts/${post}/comments`);expect(call[1]).toMatchObject({method:'POST',credentials:'include',headers:{'X-CSRF-Token':'token-1','Idempotency-Key':key,'X-Expected-Account':owner}});expect(JSON.parse(call[1].body)).toEqual({body:item.body});}
});
it('撤回使用本人账号和版本，非撤回响应不能当成功',async()=>{
 const fetcher=vi.fn().mockResolvedValueOnce(config()).mockResolvedValueOnce(new Response(JSON.stringify({data:item})));vi.stubGlobal('fetch',fetcher);const {withdrawComment}=await import('./comment-client');await expect(withdrawComment(id,3,owner)).rejects.toMatchObject({status:0});expect(fetcher.mock.calls[1][0]).toBe(`/api/v1/me/comments/${id}/withdraw`);expect(JSON.parse(fetcher.mock.calls[1][1].body)).toEqual({expectedVersion:3});expect(fetcher.mock.calls[1][1].headers['X-Expected-Account']).toBe(owner);
});
