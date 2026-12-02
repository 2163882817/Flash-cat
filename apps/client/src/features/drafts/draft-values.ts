import {decodePostDraftPayload,postMediaIds} from '@lumi/contracts';
import type {PostDraftPayload,PostDraftSync} from '@lumi/contracts';
import type {QuestionDraft} from '../../lib/question-draft';
import type {QuestionRevisionDraft} from '../../lib/question-revision-draft';
export type EditorDraft=QuestionDraft|QuestionRevisionDraft;
export function draftPayload(value:EditorDraft):PostDraftPayload{
 const {title,body,version,richText,gameplay,direction,catalogEntryId,boardId,tagIds,submissionKey,attemptedAt}=value;
 return decodePostDraftPayload({boardId,tagIds,catalogEntryId,kind:'postId' in value?'REVISION':'CREATE',type:value.type??'QUESTION',title,body,version,...(richText?{richText}:{}),...(gameplay===undefined?{}:{gameplay}),...(direction===undefined?{}:{direction}),submissionKey,...(attemptedAt?{attemptedAt}:{}),...('postId' in value?{postId:value.postId,baseRevision:value.baseRevision,...(value.sourceDocument?{sourceDocument:value.sourceDocument}:{})}:postMediaIds(value).length?{mediaIds:postMediaIds(value)}:{})});
}
export function editorDraft(payload:PostDraftPayload,cloudDraft:PostDraftSync):EditorDraft{const {kind,...data}=payload;void kind;return {...data,cloudDraft} as EditorDraft;}
export const sameDraft=(a:unknown,b:unknown)=>JSON.stringify(a)===JSON.stringify(b);
export const hasCloudContent=(v:PostDraftPayload)=>!!(v.title||v.body||v.version||v.gameplay||v.direction||v.mediaIds?.length||v.boardId||v.tagIds?.length||v.catalogEntryId);
