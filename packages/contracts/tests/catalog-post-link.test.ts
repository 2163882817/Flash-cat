import {describe,expect,it} from 'vitest';
import {canonicalPostInput,decodeCommunityPostInput,decodeCommunityPostRevisionInput,decodeFeedQuery,decodePostDraftPayload,decodePublicQuestionDto,decodeQuestionDto} from '@lumi/contracts';
const id='123e4567-e89b-42d3-a456-426614174004',other='123e4567-e89b-42d3-a456-426614174005';
const input={type:'QUESTION',title:'关联问题',body:'这里是足够长度的隔离测试内容。',version:'v1',catalogEntryId:id};
describe('帖子资料关联契约',()=>{
 it('提交和修订保留有效UUID，将关联计入幂等并兼容无关联',()=>{
  const post=decodeCommunityPostInput(input);
  expect(post.catalogEntryId).toBe(id);
  expect(decodeCommunityPostRevisionInput(input,false,'QUESTION').catalogEntryId).toBe(id);
  expect(canonicalPostInput(post)).not.toEqual(canonicalPostInput(decodeCommunityPostInput({...input,catalogEntryId:other})));
  const {catalogEntryId,...old}=input;void catalogEntryId;
  expect(decodeCommunityPostInput(old)).not.toHaveProperty('catalogEntryId');
  for(const bad of ['',null,'invalid',[id]])expect(()=>decodeCommunityPostInput({...input,catalogEntryId:bad})).toThrow();
 });
 it('本人和公开详情保留关联，草稿同步可恢复关联',()=>{
  const now='2026-11-16T00:00:00.000Z';
  expect(decodeQuestionDto({...input,id,authorId:other,status:'PUBLISHED',revision:1,publishedRevision:1,createdAt:now}).catalogEntryId).toBe(id);
  expect(decodePublicQuestionDto({...input,id,publishedAt:now,hasImage:false,revision:1}).catalogEntryId).toBe(id);
  expect(decodePostDraftPayload({...input,kind:'CREATE',submissionKey:other}).catalogEntryId).toBe(id);
 });
 it('只允许有效资料ID的最新排序并拒绝跨类型参数',()=>{
  expect(decodeFeedQuery({catalog:id})).toEqual({sort:'latest',catalog:id});
  for(const query of [{catalog:'x'},{catalog:[id]},{catalog:id,sort:'following'},{catalog:id,sort:'recommended'}])expect(()=>decodeFeedQuery(query)).toThrow();
 });
});
