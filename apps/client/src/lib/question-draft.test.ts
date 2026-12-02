import {expect,it} from 'vitest';
import {decodeQuestionDraft,questionAttemptExpired} from './question-draft';
import {decodeQuestionRevisionDraft} from './question-revision-draft';

const draft={title:'测试标题',body:'问题正文内容至少十个字符。',version:'版本未说明',submissionKey:'0e2c6a1e-9f2e-4c8e-9d1a-3f7b5c9d2e10'};
const now=Date.parse('2026-11-04T08:00:00.000Z'),day=24*60*60*1000;
it('提交时间满24小时和未来时间需重新核对，24小时内可安全重试',()=>{
  expect(questionAttemptExpired(draft,now)).toBe(false);
  expect(questionAttemptExpired({...draft,attemptedAt:new Date(now-day+1).toISOString()},now)).toBe(false);
  expect(questionAttemptExpired({...draft,attemptedAt:new Date(now-day).toISOString()},now)).toBe(true);
  expect(questionAttemptExpired({...draft,attemptedAt:new Date(now+1).toISOString()},now)).toBe(true);
  expect(questionAttemptExpired({...draft,attemptedAt:'invalid'},now)).toBe(true);
});
it('本机恢复提交时间与幂等键，损坏时间不会当作可重试数据',()=>{
  const value={...draft,attemptedAt:new Date(now-day).toISOString()};
  expect(decodeQuestionDraft(JSON.stringify(value))).toEqual(value);
  expect(()=>decodeQuestionDraft(JSON.stringify({...draft,attemptedAt:'invalid'}))).toThrow();
  expect(decodeQuestionDraft(JSON.stringify(draft))).toEqual(draft);
});
it('草稿恢复服务端配图 ID，损坏的配图 ID 不能被当作有效草稿',()=>{
  const mediaId='123e4567-e89b-42d3-a456-426614174099';
  expect(decodeQuestionDraft(JSON.stringify({...draft,mediaId}))).toEqual({...draft,mediaId});
  expect(()=>decodeQuestionDraft(JSON.stringify({...draft,mediaId:'not-an-id'}))).toThrow();
});

it('家园方向选中后清空可保存并恢复新建和修订草稿',()=>{
  const selected={...draft,type:'HOME',direction:'LAYOUT'};
  expect(decodeQuestionDraft(JSON.stringify(selected))).toMatchObject({type:'HOME',direction:'LAYOUT'});
  const cleared={...selected,direction:undefined};
  expect(decodeQuestionDraft(JSON.stringify(cleared))).toEqual({...draft,type:'HOME'});
  const revision={...selected,postId:'123e4567-e89b-42d3-a456-426614174099',baseRevision:1};
  expect(decodeQuestionRevisionDraft(JSON.stringify(revision))).toMatchObject({type:'HOME',direction:'LAYOUT'});
  expect(decodeQuestionRevisionDraft(JSON.stringify({...revision,direction:undefined}))).toEqual({...draft,type:'HOME',postId:revision.postId,baseRevision:1});
});
it('本机新建与修订草稿均恢复板块和规范化标签，旧草稿仍可读取',()=>{
 const boardId='123e4567-e89b-42d3-a456-426614174011',first='123e4567-e89b-42d3-a456-426614174012',second='123e4567-e89b-42d3-a456-426614174013';
 const value={...draft,boardId,tagIds:[second,first]};expect(decodeQuestionDraft(JSON.stringify(value))).toEqual({...value,tagIds:[first,second]});
 const revision={...value,postId:'123e4567-e89b-42d3-a456-426614174099',baseRevision:1};expect(decodeQuestionRevisionDraft(JSON.stringify(revision))).toEqual({...revision,tagIds:[first,second]});
 expect(decodeQuestionDraft(JSON.stringify(draft))).toEqual(draft);expect(()=>decodeQuestionDraft(JSON.stringify({...value,tagIds:[first,first]}))).toThrow();
});
