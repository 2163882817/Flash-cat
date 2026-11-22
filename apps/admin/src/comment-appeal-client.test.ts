import {beforeEach,expect,it,vi} from 'vitest';
const id='123e4567-e89b-42d3-a456-426614174000',commentId='123e4567-e89b-42d3-a456-426614174001',postId='123e4567-e89b-42d3-a456-426614174002',authorId='123e4567-e89b-42d3-a456-426614174003',date='2026-11-11T01:00:00.000Z';
const appeal={id,commentId,postId,decisionVersion:2,status:'SUBMITTED',reason:'请求复核',decisionReason:'原处理说明',result:null,createdAt:date,updatedAt:date};
const comment={id:commentId,postId,parentId:null,rootId:null,version:2,status:'REJECTED',createdAt:date,body:'评论正文',author:{userId:authorId,nickname:'玩家'}};
const item={appeal,version:1,comment,body:'评论正文',canReview:true,blockedReason:null,review:null};
const outcome={...item,version:2,appeal:{...appeal,status:'UPHELD',result:'复核理由\n保留当前评论状态。'},review:{action:'uphold',reason:'复核理由',effect:'UNCHANGED',createdAt:date}};
const response=(data:unknown)=>new Response(JSON.stringify({data}));
beforeEach(()=>{vi.resetModules();vi.unstubAllGlobals();});
it('后台队列绑定登录身份与筛选和游标，拒绝畸形回执',async()=>{
 const fetcher=vi.fn().mockResolvedValueOnce(response({items:[item],hasMore:true,nextCursor:'next'})).mockResolvedValueOnce(response({items:[{...item,comment:{...comment,id:authorId}}],hasMore:false,nextCursor:null}));vi.stubGlobal('fetch',fetcher);
 const {readCommentAppealReviews}=await import('./admin-client');expect((await readCommentAppealReviews('SUBMITTED','reviewer','next+value')).items[0].appeal.id).toBe(id);
 expect(fetcher.mock.calls[0][0]).toBe('/api/admin/v1/comment-appeals?state=SUBMITTED&cursor=next%2Bvalue');expect(fetcher.mock.calls[0][1]).toMatchObject({credentials:'include',cache:'no-store',headers:{'X-Expected-Admin':'reviewer'}});
 await expect(readCommentAppealReviews('SUBMITTED','reviewer')).rejects.toMatchObject({status:0});
});
it('复核网络错误不自动重试，原样重试保持身份、两个版本与决定',async()=>{
 const fetcher=vi.fn().mockResolvedValueOnce(response({enabled:true,csrfToken:'isolated'})).mockRejectedValueOnce(Error('network')).mockResolvedValueOnce(response(outcome)).mockResolvedValueOnce(response({...outcome,appeal:{...outcome.appeal,id:authorId}}));vi.stubGlobal('fetch',fetcher);
 const {decideCommentAppealReview}=await import('./admin-client'),input={expectedVersion:1,expectedCommentVersion:2,action:'uphold' as const,reason:'复核理由'};
 await expect(decideCommentAppealReview(id,input,'reviewer')).rejects.toMatchObject({status:0});expect(fetcher).toHaveBeenCalledTimes(2);
 expect((await decideCommentAppealReview(id,input,'reviewer')).review?.effect).toBe('UNCHANGED');
 for(const call of [fetcher.mock.calls[1],fetcher.mock.calls[2]]){expect(call[0]).toBe(`/api/admin/v1/comment-appeals/${id}/decide`);expect(call[1]).toMatchObject({method:'POST',credentials:'include',cache:'no-store',headers:{'X-CSRF-Token':'isolated','X-Expected-Admin':'reviewer'}});expect(JSON.parse(call[1].body)).toEqual(input);}
 await expect(decideCommentAppealReview(id,input,'reviewer')).rejects.toMatchObject({status:0});
});
