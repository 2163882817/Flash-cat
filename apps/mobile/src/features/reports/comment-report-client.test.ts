import {decodeCommentReportInput} from '@lumi/contracts';
import {beforeEach,expect,it,vi} from 'vitest';
const post='123e4567-e89b-42d3-a456-426614174001',owner='123e4567-e89b-42d3-a456-426614174002',id='123e4567-e89b-42d3-a456-426614174003',key='123e4567-e89b-42d3-a456-426614174004',time='2026-11-09T01:00:00.000Z';
const input=decodeCommentReportInput({commentId:id,commentVersion:2,reason:'SPAM',details:'说明',evidence:'证据'});
const receipt={id,commentId:id,postId:post,revision:1,reason:'SPAM',details:'说明',evidence:'证据',status:'SUBMITTED',result:null,createdAt:time,updatedAt:time};
const config=()=>new Response(JSON.stringify({data:{enabled:true,channel:'smtp',development:true,csrfToken:'token-1',policy:{userAgreementVersion:'v1',privacyPolicyVersion:'v1',userAgreementUrl:'/terms',privacyPolicyUrl:'/privacy'}}}));
beforeEach(()=>{vi.resetModules();vi.unstubAllGlobals();});
it('核对举报目标和本人回执均绑定账号，目标ID不符拒绝',async()=>{
 const comment={id,postId:post,parentId:null,rootId:null,version:2,status:'PUBLISHED',createdAt:time,body:'公开评论',author:{userId:owner,nickname:'玩家'}};
 const fetcher=vi.fn().mockResolvedValueOnce(new Response(JSON.stringify({data:{comment,revision:1}}))).mockResolvedValueOnce(new Response(JSON.stringify({data:{items:[{...receipt,body:'不得透出'}],hasMore:false,nextCursor:null}}))).mockResolvedValueOnce(new Response(JSON.stringify({data:{comment:{...comment,id:post},revision:1}})));vi.stubGlobal('fetch',fetcher);
 const client=await import('./comment-report-client');expect((await client.readCommentReportTarget(id,owner)).comment.id).toBe(id);expect(fetcher.mock.calls[0][1]).toMatchObject({credentials:'include',cache:'no-store',headers:{'X-Expected-Account':owner}});
 expect((await client.readCommentReportReceipts(owner)).items[0]).not.toHaveProperty('body');await expect(client.readCommentReportTarget(id,owner)).rejects.toMatchObject({status:0});
});
it('未知网络失败不自动重发，原样重试沿用本人及幂等键',async()=>{
 const fetcher=vi.fn().mockResolvedValueOnce(config()).mockRejectedValueOnce(Error('offline')).mockResolvedValueOnce(new Response(JSON.stringify({data:receipt})));vi.stubGlobal('fetch',fetcher);const {submitCommentReport}=await import('./comment-report-client');
 await expect(submitCommentReport(input,key,owner)).rejects.toMatchObject({status:0});expect(fetcher).toHaveBeenCalledTimes(2);expect((await submitCommentReport(input,key,owner)).commentId).toBe(id);expect(fetcher).toHaveBeenCalledTimes(3);
 for(const call of [fetcher.mock.calls[1],fetcher.mock.calls[2]]){expect(call[0]).toBe('/api/v1/comment-reports');expect(call[1]).toMatchObject({method:'POST',credentials:'include',headers:{'X-CSRF-Token':'token-1','Idempotency-Key':key,'X-Expected-Account':owner}});expect(JSON.parse(call[1].body)).toEqual(input);}
});
