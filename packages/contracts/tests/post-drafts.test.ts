import {describe,expect,it} from 'vitest';
import {randomUUID} from 'node:crypto';
import {decodeCloudPostDraft,decodeDraftCondition,decodePostDraftPayload,decodePostDraftSync,decodePostDraftWrite} from '../src/index.ts';

describe('云草稿契约',()=>{
 const key=randomUUID(),id=randomUUID(),mediaId=randomUUID();
 const create={kind:'CREATE',type:'QUESTION',title:'',body:'**未闭合 [链接](javascript:',version:'',richText:true,submissionKey:key};
 it('可保存未完成及无效格式源文，不要求达到发布条件',()=>{
  expect(decodePostDraftPayload(create)).toMatchObject(create);
  expect(decodePostDraftPayload({...create,mediaIds:[mediaId]})).toMatchObject({mediaIds:[mediaId]});
  expect(()=>decodePostDraftPayload({...create,title:'x'.repeat(121)})).toThrow();
  expect(()=>decodePostDraftPayload({...create,body:'x'.repeat(120001)})).toThrow();
  expect(()=>decodePostDraftPayload({...create,unexpected:'字段'})).toThrow();
 });
 it('修订草稿必须绑定合法帖子及基准修订，与新建草稿字段隔离',()=>{
  const draft={...create,kind:'REVISION',postId:id,baseRevision:3,sourceDocument:{version:1,blocks:[{type:'paragraph',children:[{type:'text',text:'原文'}]}]}};
  expect(decodePostDraftPayload(draft)).toMatchObject(draft);
  for(const input of [{...draft,postId:'bad'},{...draft,baseRevision:0},{...draft,mediaIds:[mediaId]},{...create,postId:id},{...create,sourceDocument:draft.sourceDocument}])expect(()=>decodePostDraftPayload(input)).toThrow();
 });
 it('拒绝重复或过多媒体、非法操作标识及不完整发布消费条件',()=>{
  expect(()=>decodePostDraftPayload({...create,mediaIds:[mediaId,mediaId]})).toThrow();
  expect(()=>decodePostDraftPayload({...create,mediaIds:Array.from({length:10},()=>randomUUID())})).toThrow();
  expect(()=>decodePostDraftWrite({operationId:'invalid',payload:create})).toThrow();
  expect(()=>decodePostDraftWrite({operationId:id,payload:create,extra:true})).toThrow();
  expect(decodeDraftCondition(undefined,undefined)).toBeUndefined();
  expect(decodeDraftCondition(id,'3')).toEqual({id,revision:3});
  for(const [draft,version] of [[id,undefined],[undefined,'1'],[id,'0'],[id,'01'],[id,'1.5']])expect(()=>decodeDraftCondition(draft,version)).toThrow();
 });
 it('保留未完成发送信息，并验证日期和草稿同步版本',()=>{
  const attemptedAt='2026-11-07T00:00:00.000Z';
  const payload=decodePostDraftPayload({...create,attemptedAt});expect(payload.attemptedAt).toBe(attemptedAt);
  const cloud={id,revision:1,payload,updatedAt:'2026-11-07T00:00:00.000Z',expiresAt:'2027-02-05T00:00:00.000Z',expiresSoon:false};
  expect(decodeCloudPostDraft(cloud)).toEqual(cloud);
  expect(()=>decodeCloudPostDraft({...cloud,expiresAt:cloud.updatedAt})).toThrow();
  expect(decodePostDraftSync({id,revision:0,pending:{operationId:randomUUID(),revision:0,payload}})).toMatchObject({id,revision:0,pending:{revision:0,payload}});
  expect(()=>decodePostDraftSync({id,revision:-1})).toThrow();
 });
});
