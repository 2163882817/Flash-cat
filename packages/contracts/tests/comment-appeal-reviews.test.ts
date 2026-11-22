import {describe,expect,it} from 'vitest';
import {decodeAdminCommentAppeal,decodeAdminCommentAppealPage,decodeCommentAppealDecision} from '@lumi/contracts';
const id='123e4567-e89b-42d3-a456-426614174000',commentId='123e4567-e89b-42d3-a456-426614174001',postId='123e4567-e89b-42d3-a456-426614174002',authorId='123e4567-e89b-42d3-a456-426614174003',date='2026-11-11T01:00:00.000Z';
const appeal={id,commentId,postId,decisionVersion:2,status:'SUBMITTED',reason:'请求复核',decisionReason:'原处理说明',result:null,createdAt:date,updatedAt:date};
const comment={id:commentId,postId,parentId:null,rootId:null,version:2,status:'REJECTED',createdAt:date,body:'评论正文',author:{userId:authorId,nickname:'玩家'}};
const item={appeal,version:1,comment,body:'评论正文',canReview:true,blockedReason:null,review:null};
describe('评论申诉后台复核契约',()=>{
 it('仅接受合法动作、处理版本和 1—500 字说明',()=>{
  expect(decodeCommentAppealDecision({expectedVersion:1,expectedCommentVersion:2,action:'uphold',reason:' 复核\r\n原因 '})).toEqual({expectedVersion:1,expectedCommentVersion:2,action:'uphold',reason:'复核\n原因'});
  expect(decodeCommentAppealDecision({expectedVersion:1,expectedCommentVersion:2,action:'overturn',reason:'😀'.repeat(500)}).reason).toHaveLength(1000);
  for(const input of [{expectedVersion:0,expectedCommentVersion:2,action:'uphold',reason:'原因'},{expectedVersion:1,expectedCommentVersion:0,action:'uphold',reason:'原因'},{expectedVersion:1,expectedCommentVersion:2,action:'other',reason:'原因'},{expectedVersion:1,expectedCommentVersion:2,action:['uphold'],reason:'原因'},{expectedVersion:1,expectedCommentVersion:2,action:'uphold',reason:''},{expectedVersion:1,expectedCommentVersion:2,action:'uphold',reason:'😀'.repeat(501)},{expectedVersion:1,expectedCommentVersion:2,action:'uphold',reason:'原因',adminId:id}])expect(()=>decodeCommentAppealDecision(input)).toThrow();
 });
 it('后台回执和独立资格关联一致，且拒绝畸形状态',()=>{
  expect(decodeAdminCommentAppeal({...item,privateNote:'不得透出'})).toEqual(item);
  expect(decodeAdminCommentAppeal({...item,canReview:false,blockedReason:'ORIGINAL_REVIEWER'})).toMatchObject({canReview:false,blockedReason:'ORIGINAL_REVIEWER'});
  expect(decodeAdminCommentAppealPage({items:[item],hasMore:false,nextCursor:null}).items).toHaveLength(1);
  for(const value of [{...item,version:0},{...item,blockedReason:'UNKNOWN'},{...item,blockedReason:['COMMENT_AUTHOR'],canReview:false},{...item,comment:{...comment,id:authorId}},{...item,review:{action:'fake',reason:'理由',effect:'UNCHANGED',createdAt:date}},{...item,appeal:{...appeal,status:'UPHELD',result:'理由'},review:{action:['uphold'],reason:'理由',effect:'UNCHANGED',createdAt:date}}])expect(()=>decodeAdminCommentAppeal(value)).toThrow();
 });
});
