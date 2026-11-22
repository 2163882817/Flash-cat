import {describe,expect,it} from 'vitest';
import {ContractValidationError,decodePostReviewDecision,decodePostReviewItem,decodePostReviewPage,decodePostReviewReason,decodePostReviewState,decodeQuestionDto} from '@lumi/contracts';

const id='123e4567-e89b-42d3-a456-426614174004',at='2026-11-04T12:00:00.000Z';
const item={id,postId:id,authorId:id,revision:1,version:1,state:'PENDING_REVIEW',question:{title:'标题',body:'这些文字至少达到十个字符。',version:'版本未说明'},createdAt:at,updatedAt:at,lastReason:null,history:[]};
describe('帖子审核契约',()=>{
  it('决定只接受期望版本和有效理由，按 Unicode 字符计数',()=>{
    expect(decodePostReviewDecision({expectedVersion:1,reason:'  同意  '})).toEqual({expectedVersion:1,reason:'同意'});
    expect(decodePostReviewDecision({expectedVersion:1,reason:'第一行\r\n第二行\t说明'}).reason).toBe('第一行\n第二行\t说明');
    expect(decodePostReviewReason('😀'.repeat(500))).toBe('😀'.repeat(500));
    for(const input of [{expectedVersion:0,reason:'理由'},{expectedVersion:1.5,reason:'理由'},{expectedVersion:1,reason:' '},{expectedVersion:1,reason:'😀'.repeat(501)},{expectedVersion:1,reason:'理\u0000由'},{expectedVersion:1,reason:'\ud800'},{expectedVersion:1,reason:'理由',adminId:id},{expectedVersion:2147483647,reason:'理由'}])expect(()=>decodePostReviewDecision(input)).toThrow(ContractValidationError);
  });
  it('案件只支持明确状态、不可变修订、最多十条历史和合法文本',()=>{
    expect(decodePostReviewItem(item)).toMatchObject(item);
    expect(decodePostReviewItem({...item,history:[{action:'reject',reason:'需补充',createdAt:at}]}).history).toHaveLength(1);
    for(const change of [{state:'PUBLISHED'},{revision:0},{version:0},{postId:'bad'},{history:Array(11).fill({action:'hide',reason:'理由',createdAt:at})},{history:[{action:'unknown',reason:'理由',createdAt:at}]},{question:{...item.question,body:'短'}}])expect(()=>decodePostReviewItem({...item,...change})).toThrow(ContractValidationError);
    expect(()=>decodePostReviewState('READY')).toThrow();
    expect(()=>decodePostReviewPage({items:'wrong',hasMore:false,nextCursor:null})).toThrow();
  });
  it('作者响应允许已驳回与通过待发布，拒绝隐藏内容',()=>{
    const question={id,authorId:id,revision:1,status:'PENDING_REVIEW',title:item.question.title,body:item.question.body,version:item.question.version,createdAt:at};
    expect(decodeQuestionDto({...question,review:{state:'APPROVED',reason:'同意',updatedAt:at}}).review?.state).toBe('APPROVED');
    expect(decodeQuestionDto({...question,status:'REJECTED',review:{state:'REJECTED',reason:'补充信息',updatedAt:at}}).status).toBe('REJECTED');
    expect(()=>decodeQuestionDto({...question,status:'HIDDEN'})).toThrow();
  });
});
