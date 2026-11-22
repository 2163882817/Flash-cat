import {expect,it} from 'vitest';
import {decodeCommentReportInput,decodeCommentReportDecision,decodeCommentReportReceipt,decodeAdminCommentReportCase,decodeCommentReportTarget} from '@lumi/contracts';
const id='123e4567-e89b-42d3-a456-426614174004',time='2026-11-09T10:00:00.000Z';
const input={commentId:id,commentVersion:2,reason:'SPAM',details:'  说明  ',evidence:'第一行\r\n第二行'};
it('评论举报限制原因、版本、长度、纯文本及身份字段',()=>{
 expect(decodeCommentReportInput(input)).toEqual({...input,details:'说明',evidence:'第一行\n第二行'});
 for(const value of [{...input,commentId:'bad'},{...input,commentVersion:0},{...input,reason:'FAKE'},{...input,details:'😀'.repeat(1001)},{...input,evidence:'\u0000'},{...input,reporterId:id}])expect(()=>decodeCommentReportInput(value)).toThrow();
});
it('回执与案件剥除私有字段、状态决定校验两个版本',()=>{
 const receipt={id,postId:id,revision:1,...input,status:'SUBMITTED',result:null,createdAt:time,updatedAt:time,reporterId:'secret-reporter',body:'secret-body',authorId:'secret-author'};
 const decoded=decodeCommentReportReceipt(receipt);expect(decoded).not.toHaveProperty('reporterId');expect(decoded).not.toHaveProperty('body');expect(decoded).not.toHaveProperty('authorId');
 const item=decodeAdminCommentReportCase({...receipt,version:1,body:'公开评论',commentVersion:2,commentStatus:'PUBLISHED',count:1,submissions:[receipt],history:[]});expect(JSON.stringify(item)).not.toContain('secret-reporter');expect(JSON.stringify(item)).not.toContain('secret-author');
 expect(decodeCommentReportDecision({expectedVersion:2,expectedCommentVersion:3,status:'ACTIONED',result:'已处理'})).toMatchObject({expectedVersion:2,expectedCommentVersion:3});
 for(const value of [{expectedVersion:0,expectedCommentVersion:2,status:'ACTIONED',result:'理由'},{expectedVersion:1,expectedCommentVersion:0,status:'ACTIONED',result:'理由'},{expectedVersion:1,expectedCommentVersion:2,status:'SUBMITTED',result:'理由'},{expectedVersion:1,expectedCommentVersion:2,status:'ACTIONED',result:''}])expect(()=>decodeCommentReportDecision(value)).toThrow();
});
it('目标核对只接受已公开评论及固定正文修订',()=>{
 const comment={id,postId:id,parentId:null,rootId:null,version:2,status:'PUBLISHED',createdAt:time,body:'公开评论',author:{userId:id,nickname:'玩家'}};
 expect(decodeCommentReportTarget({comment,revision:1}).comment.id).toBe(id);
 expect(()=>decodeCommentReportTarget({comment:{...comment,status:'PENDING_REVIEW'},revision:1})).toThrow();expect(()=>decodeCommentReportTarget({comment,revision:2})).toThrow();
});
