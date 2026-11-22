import {afterEach,describe,expect,it,vi} from 'vitest';
import {decodeFeedQuery} from '@lumi/contracts';
import {decodeQuestionDraft} from '../../lib/question-draft';
import {decodeQuestionRevisionDraft} from '../../lib/question-revision-draft';
import {draftPayload,editorDraft,hasCloudContent} from '../drafts/draft-values';
import {readPublicFeed} from './public-question-client';
import {templateInput} from './PostTemplateFields';
const catalogEntryId='123e4567-e89b-42d3-a456-426614174004',key='123e4567-e89b-42d3-a456-426614174005';
const input={title:'测试',body:'用于关联测试的正文内容。',version:'v1',submissionKey:key,catalogEntryId};
afterEach(()=>vi.unstubAllGlobals());
describe('帖子资料关联客户端',()=>{
 it('创建和修订本地草稿恢复选择，移除后持久化为无关联，非法ID被拒',()=>{
  const created=decodeQuestionDraft(JSON.stringify(input));expect(created.catalogEntryId).toBe(catalogEntryId);
  const revision=decodeQuestionRevisionDraft(JSON.stringify({...input,postId:key,baseRevision:1}));expect(revision?.catalogEntryId).toBe(catalogEntryId);
  expect(templateInput(created).catalogEntryId).toBe(catalogEntryId);expect(templateInput(revision!).catalogEntryId).toBe(catalogEntryId);
  expect(decodeQuestionDraft(JSON.stringify({...input,catalogEntryId:undefined}))).not.toHaveProperty('catalogEntryId');
  expect(()=>decodeQuestionDraft(JSON.stringify({...input,catalogEntryId:'invalid'}))).toThrow();
  expect(()=>decodeQuestionRevisionDraft(JSON.stringify({...input,postId:key,baseRevision:1,catalogEntryId:'invalid'}))).toThrow();
 });
 it('新建和修订云草稿往返保留关联，只有关联也算草稿内容',()=>{
  const sync={id:key,revision:1};
  for(const local of [input,{...input,postId:key,baseRevision:1}]){
   const cloud=draftPayload(local);expect(cloud.catalogEntryId).toBe(catalogEntryId);
   expect(editorDraft(cloud,sync).catalogEntryId).toBe(catalogEntryId);
  }
  expect(hasCloudContent(draftPayload({...input,title:'',body:'',version:''}))).toBe(true);
 });
 it('公开列表请求稳定ID及游标，不带登录Cookie',async()=>{
  const fetcher=vi.fn().mockResolvedValue(new Response(JSON.stringify({data:{items:[],hasMore:false,nextCursor:null}})));vi.stubGlobal('fetch',fetcher);
  await readPublicFeed(decodeFeedQuery({sort:'latest',catalog:catalogEntryId,cursor:'abc.def'}));
  const [path,options]=fetcher.mock.calls[0],url=new URL(path,'http://example.test');
  expect(Object.fromEntries(url.searchParams)).toEqual({sort:'latest',catalog:catalogEntryId,cursor:'abc.def'});
  expect(options).toMatchObject({credentials:'omit',cache:'no-store'});
 });
});
