import {describe,expect,it} from 'vitest';
import {canonicalPostInput,decodeCommunityPostInput,decodeFeedQuery,decodePostClassification,decodePostDraftPayload,decodePostTagIds,decodePostTaxonomyDictionary} from '@lumi/contracts';

const board='123e4567-e89b-42d3-a456-426614174011',tag1='123e4567-e89b-42d3-a456-426614174012',tag2='123e4567-e89b-42d3-a456-426614174013';
const post={type:'QUESTION',title:'分类测试',body:'这是足够长度的分类测试正文。',version:'版本未说明'};
const submissionKey='0e2c6a1e-9f2e-4c8e-9d1a-3f7b5c9d2e10';
describe('板块和标签共享契约',()=>{
 it('标签按规范化 ID 排序，空分类省略，原无分类规范化哈希不变',()=>{
  expect(decodePostTagIds([tag2,tag1])).toEqual([tag1,tag2]);
  expect(decodePostClassification({boardId:board,tagIds:[tag2,tag1]})).toMatchObject({boardId:board,tagIds:[tag1,tag2]});
  const old=decodeCommunityPostInput(post),empty=decodeCommunityPostInput({...post,tagIds:[]});
  expect(empty).toEqual(old);expect(canonicalPostInput(empty)).toEqual(canonicalPostInput(old));
  expect(canonicalPostInput(decodeCommunityPostInput({...post,boardId:board,tagIds:[tag1,tag2]}))).toEqual(canonicalPostInput(decodeCommunityPostInput({...post,boardId:board,tagIds:[tag2,tag1]})));
 });
 it('非法 UUID、重复标签、超过五个标签与伪造分类名称拒绝',()=>{
  for(const input of [[tag1,tag1],[tag1,'bad'],Array.from({length:6},(_,i)=>`123e4567-e89b-42d3-a456-${String(i+20).padStart(12,'0')}`),'bad'])expect(()=>decodePostTagIds(input)).toThrow();
  expect(()=>decodeCommunityPostInput({...post,boardId:'bad'})).toThrow();
  expect(()=>decodeCommunityPostInput({...post,taxonomy:{board:{id:board,name:'伪造名称',enabled:true},tags:[]}})).toThrow();
 });
 it('字典返回受控字段，筛选与创建/修订草稿保留合法分类',()=>{
  const dictionary=decodePostTaxonomyDictionary({boards:[{id:board,name:'攻略',enabled:true,secret:'x'}],tags:[{id:tag1,name:'新手',enabled:false}]});
  expect(dictionary.boards[0]).toEqual({id:board,name:'攻略',enabled:true});expect(dictionary.tags[0]).toEqual({id:tag1,name:'新手',enabled:false});
  expect(decodeFeedQuery({sort:'following',board,tag:tag1})).toMatchObject({sort:'following',board,tag:tag1});
  for(const value of [{board:'bad'},{tag:'bad'},{board:[board,board]}])expect(()=>decodeFeedQuery(value)).toThrow();
  for(const fields of [{kind:'CREATE'},{kind:'REVISION',postId:board,baseRevision:1}])expect(decodePostDraftPayload({...fields,...post,boardId:board,tagIds:[tag2,tag1],submissionKey})).toMatchObject({boardId:board,tagIds:[tag1,tag2]});
 });
});
