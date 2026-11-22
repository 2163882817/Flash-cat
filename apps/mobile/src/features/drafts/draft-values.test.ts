import {describe,expect,it} from 'vitest';
import {draftPayload,editorDraft,hasCloudContent,sameDraft} from './draft-values';

const key='123e4567-e89b-42d3-a456-426614174001',postId='123e4567-e89b-42d3-a456-426614174002',draftId='123e4567-e89b-42d3-a456-426614174003';
describe('云草稿和编辑器互转',()=>{
 it('保留未完成正文、旧版图片和重试标识，空正文不伪造已填写',()=>{
  const image='123e4567-e89b-42d3-a456-426614174004',draft={title:'',body:'未完成 **[',version:'',submissionKey:key,mediaId:image,richText:true};
  const payload=draftPayload(draft);expect(payload).toMatchObject({kind:'CREATE',type:'QUESTION',title:'',body:draft.body,mediaIds:[image],richText:true,submissionKey:key});
  expect(editorDraft(payload,{id:draftId,revision:2})).toMatchObject({body:draft.body,mediaIds:[image],cloudDraft:{id:draftId,revision:2}});
  expect(hasCloudContent(draftPayload({...draft,body:'',mediaId:undefined}))).toBe(false);
 });
 it('修订草稿保持关联帖子、修订基准与原文结构',()=>{
  const doc={version:1 as const,blocks:[{type:'paragraph' as const,children:[{type:'text' as const,text:'未拆分'},{type:'text' as const,text:'分段'}]}]};
  const draft={postId,baseRevision:3,title:'改版',body:'未拆分分段',version:'版本',submissionKey:key,sourceDocument:doc,richText:true};
  const saved=draftPayload(draft);expect(saved).toMatchObject({kind:'REVISION',postId,baseRevision:3,sourceDocument:doc});
  const restored=editorDraft(saved,{id:draftId,revision:5,saved});expect(restored).toMatchObject(draft);expect(sameDraft(saved,draftPayload(restored))).toBe(true);
 });
 it('新建和修订草稿双向保留板块标签，单独选择分类也需要同步',()=>{
  const board='123e4567-e89b-42d3-a456-426614174011',tag1='123e4567-e89b-42d3-a456-426614174012',tag2='123e4567-e89b-42d3-a456-426614174013';
  const create={title:'',body:'',version:'',submissionKey:key,boardId:board,tagIds:[tag2,tag1]};
  for(const draft of [create,{...create,postId,baseRevision:2}]){
   const payload=draftPayload(draft);expect(payload).toMatchObject({boardId:board,tagIds:[tag1,tag2]});
   expect(editorDraft(payload,{id:draftId,revision:1})).toMatchObject({boardId:board,tagIds:[tag1,tag2]});expect(hasCloudContent(payload)).toBe(true);
  }
 });
});
