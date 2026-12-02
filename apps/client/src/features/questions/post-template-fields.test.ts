import {describe,expect,it} from 'vitest';
import {decodePostDocument,postDocumentSource} from '@lumi/contracts';
import {decodeQuestionRevisionDraft} from '../../lib/question-revision-draft';
import {templateInput} from './PostTemplateFields';

describe('富文本修订草稿',()=>{
 it('仅修改标题时保留原始节点分段及空节点，草稿刷新后依然保留',()=>{
  const sourceDocument=decodePostDocument({version:1,blocks:[{type:'paragraph',children:[{type:'text',text:'第一段'},{type:'text',text:''},{type:'text',text:'第二段'},{type:'link',text:'资料',href:'https://example.org/'}]}]});
  const draft={postId:crypto.randomUUID(),baseRevision:1,type:'CHAT',title:'已改标题',body:postDocumentSource(sourceDocument),version:'版本未说明',submissionKey:crypto.randomUUID(),richText:true,sourceDocument};
  const restored=decodeQuestionRevisionDraft(JSON.stringify(draft));expect(restored).not.toBeNull();
  expect(templateInput(restored!).document).toEqual(sourceDocument);
  expect(templateInput({...restored!,body:restored!.body+'新增'}).document).not.toEqual(sourceDocument);
 });
});
