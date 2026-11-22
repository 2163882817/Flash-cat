import {expect,it} from 'vitest';
import {decodeQuestionResolution,decodeResolutionInput} from '@lumi/contracts';
const post='123e4567-e89b-42d3-a456-426614174001',comment='123e4567-e89b-42d3-a456-426614174002';
it('首次版本为零；采纳必须指定评论，取消／自行解决不接受评论及额外字段',()=>{
 expect(decodeResolutionInput({expectedVersion:0,action:'ACCEPT',commentId:comment})).toEqual({expectedVersion:0,action:'ACCEPT',commentId:comment});
 for(const value of [{expectedVersion:-1,action:'CLEAR'},{expectedVersion:0,action:'ACCEPT'},{expectedVersion:0,action:'CLEAR',commentId:comment},{expectedVersion:0,action:'RESOLVE',commentId:comment},{expectedVersion:0,action:'ACCEPT',commentId:'bad'},{expectedVersion:0,action:'CLEAR',userId:post},{expectedVersion:0,action:'OTHER'}])expect(()=>decodeResolutionInput(value)).toThrow();
});
it('公开与本人状态仅保留白名单，采纳评论必须处于已解决',()=>{
 expect(decodeQuestionResolution({postId:post,version:0,resolved:false,acceptedCommentId:null,privateNote:'secret'})).toEqual({postId:post,version:0,resolved:false,acceptedCommentId:null});
 expect(decodeQuestionResolution({postId:post,version:3,resolved:true,acceptedCommentId:comment,canManage:true})).toMatchObject({acceptedCommentId:comment,canManage:true});
 expect(decodeQuestionResolution({postId:post,version:2147483646,resolved:false,acceptedCommentId:null}).version).toBe(2147483646);
 for(const value of [{postId:post,version:1,resolved:false,acceptedCommentId:comment},{postId:post,version:-1,resolved:false,acceptedCommentId:null},{postId:'bad',version:0,resolved:false,acceptedCommentId:null},{postId:post,version:0,resolved:false,acceptedCommentId:null,canManage:'yes'}])expect(()=>decodeQuestionResolution(value)).toThrow();
});
