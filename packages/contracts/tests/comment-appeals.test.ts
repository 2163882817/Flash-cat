import {describe,expect,it} from 'vitest';
import {decodeCommentAppeal,decodeCommentAppealInput,decodeCommentAppealPage} from '@lumi/contracts';
const id='123e4567-e89b-42d3-a456-426614174000',commentId='123e4567-e89b-42d3-a456-426614174001',postId='123e4567-e89b-42d3-a456-426614174002';
const receipt={id,commentId,postId,decisionVersion:2,status:'SUBMITTED',reason:'请求复核',decisionReason:'审核未通过',result:null,createdAt:'2026-11-11T01:00:00.000Z',updatedAt:'2026-11-11T01:00:00.000Z'};
describe('评论申诉契约',()=>{
 it('申诉理由为 1—1000 Unicode 字符并限制版本及输入字段',()=>{
  expect(decodeCommentAppealInput({expectedVersion:2,reason:'  原因\r\n说明 '})).toEqual({expectedVersion:2,reason:'原因\n说明'});
  expect(decodeCommentAppealInput({expectedVersion:2,reason:'😀'.repeat(1000)}).reason).toHaveLength(2000);
  for(const v of [{expectedVersion:1,reason:'理由'},{expectedVersion:2147483647,reason:'理由'},{expectedVersion:2.5,reason:'理由'},{expectedVersion:2,reason:' '},{expectedVersion:2,reason:'😀'.repeat(1001)},{expectedVersion:2,reason:'\u0000'},{expectedVersion:2,reason:'理由',authorId:id}])expect(()=>decodeCommentAppealInput(v)).toThrow();
 });
 it('回执仅输出明确字段，结果必须与处理状态一致',()=>{
  expect(decodeCommentAppeal({...receipt,internalNote:'secret'})).toEqual(receipt);
  expect(decodeCommentAppeal({...receipt,status:'UPHELD',result:'维持原处理'}).result).toBe('维持原处理');
  for(const v of [{...receipt,status:'UPHELD'},{...receipt,result:'错误结果'},{...receipt,status:'FAKE'},{...receipt,commentId:'bad'}])expect(()=>decodeCommentAppeal(v)).toThrow();
  expect(decodeCommentAppealPage({items:[receipt],hasMore:false,nextCursor:null}).items).toHaveLength(1);
 });
});
