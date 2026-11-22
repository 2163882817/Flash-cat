import {beforeEach,expect,it,vi} from 'vitest';
const id='123e4567-e89b-42d3-a456-426614174001',other='123e4567-e89b-42d3-a456-426614174002',owner='123e4567-e89b-42d3-a456-426614174003',postId='123e4567-e89b-42d3-a456-426614174004',receiptId='123e4567-e89b-42d3-a456-426614174005';
const target={id,postId,parentId:null,rootId:null,version:2,status:'REJECTED',createdAt:'2026-11-11T01:00:00.000Z',body:'评论内容',author:{userId:owner,nickname:'玩家'},reason:'原因'};
const receipt={id:receiptId,commentId:id,postId,decisionVersion:2,status:'SUBMITTED',reason:'请求复核',decisionReason:'原因',result:null,createdAt:'2026-11-11T01:00:00.000Z',updatedAt:'2026-11-11T01:00:00.000Z'};
const data=(value:unknown)=>new Response(JSON.stringify({data:value}));
const config=()=>data({enabled:true,channel:'smtp',development:true,csrfToken:'token-1',policy:{userAgreementVersion:'v1',privacyPolicyVersion:'v1',userAgreementUrl:'/terms',privacyPolicyUrl:'/privacy'}});
beforeEach(()=>{vi.resetModules();vi.unstubAllGlobals();});
it('读取本人处理需要正确身份和目标，游标按原样编码',async()=>{
 const fetcher=vi.fn().mockResolvedValueOnce(data(target)).mockResolvedValueOnce(data({items:[receipt],hasMore:false,nextCursor:null})).mockResolvedValueOnce(data({...target,author:{...target.author,userId:other}}));vi.stubGlobal('fetch',fetcher);
 const client=await import('./comment-appeal-client');expect((await client.readCommentAppealTarget(id,owner)).reason).toBe('原因');
 expect(fetcher.mock.calls[0][0]).toBe(`/api/v1/me/comments/${id}/appeal-target`);expect(fetcher.mock.calls[0][1]).toMatchObject({credentials:'include',cache:'no-store',headers:{'X-Expected-Account':owner}});
 expect((await client.readCommentAppeals(owner,'1.abc+/')).items[0].id).toBe(receiptId);expect(fetcher.mock.calls[1][0]).toBe('/api/v1/me/comment-appeals?cursor=1.abc%2B%2F');
 await expect(client.readCommentAppealTarget(id,owner)).rejects.toMatchObject({status:0});
});
it('提交失败不自动重复请求，原样重试保留账号版本和说明并核对回执',async()=>{
 const fetcher=vi.fn().mockResolvedValueOnce(config()).mockRejectedValueOnce(Error('network')).mockResolvedValueOnce(data(receipt)).mockResolvedValueOnce(data({...receipt,commentId:other}));vi.stubGlobal('fetch',fetcher);
 const {submitCommentAppeal}=await import('./comment-appeal-client'),input={expectedVersion:2,reason:'请求复核'};
 await expect(submitCommentAppeal(id,input,owner)).rejects.toMatchObject({status:0});expect(fetcher).toHaveBeenCalledTimes(2);
 expect((await submitCommentAppeal(id,input,owner)).id).toBe(receiptId);
 for(const call of [fetcher.mock.calls[1],fetcher.mock.calls[2]]){expect(call[0]).toBe(`/api/v1/me/comments/${id}/appeals`);expect(call[1]).toMatchObject({method:'POST',credentials:'include',headers:{'X-CSRF-Token':'token-1','X-Expected-Account':owner}});expect(JSON.parse(call[1].body)).toEqual(input);}
 await expect(submitCommentAppeal(id,input,owner)).rejects.toMatchObject({status:0});
});
