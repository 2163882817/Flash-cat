import {decodePostClassification} from '@lumi/contracts';
import type {PostClassification} from '@lumi/contracts';
import {decodePostDraftSync} from '@lumi/contracts';
import type {PostDraftSync} from '@lumi/contracts';
import {decodePostMediaIds} from '@lumi/contracts';
import {decodeCommunityPostType,HOME_DIRECTIONS} from '@lumi/contracts';
import type {CommunityPostType,HomeDirection} from '@lumi/contracts';
import {decodeIdempotencyKey,decodeObjectId,decodeUtcTimestamp,IDEMPOTENCY_RESULT_TTL_MS} from '@lumi/contracts';
export interface QuestionDraft extends PostClassification {type?:CommunityPostType;gameplay?:string;direction?:HomeDirection;catalogEntryId?:string;richText?:boolean;cloudDraft?:PostDraftSync;title:string;body:string;version:string;submissionKey:string;attemptedAt?:string;mediaId?:string;mediaIds?:string[]}
export const emptyQuestionDraft=():QuestionDraft=>({title:'',body:'',version:'',submissionKey:crypto.randomUUID()});
export function decodeQuestionDraft(raw:string|null):QuestionDraft{
  if(!raw)return emptyQuestionDraft();
  const value=JSON.parse(raw);
  if(!value||typeof value.title!=='string'||typeof value.body!=='string'||typeof value.version!=='string'||value.title.length>120||value.body.length>120000||value.version.length>120)throw Error('提问草稿无法读取');
  if(value.richText!==undefined&&typeof value.richText!=='boolean')throw Error('正文格式无效');if(value.mediaId!==undefined&&value.mediaIds!==undefined)throw Error('配图草稿无效');
  const type=decodeCommunityPostType(value.type);if(value.gameplay!==undefined&&(typeof value.gameplay!=='string'||value.gameplay.length>120))throw Error('草稿玩法无效');if(value.direction!==undefined&&!Object.hasOwn(HOME_DIRECTIONS,value.direction))throw Error('作品方向无效');
  return {...(value.catalogEntryId===undefined?{}:{catalogEntryId:decodeObjectId(value.catalogEntryId)}),...decodePostClassification({boardId:value.boardId,tagIds:value.tagIds}),...(value.cloudDraft===undefined?{}:{cloudDraft:decodePostDraftSync(value.cloudDraft)}),...(value.richText?{richText:true}:{}),...(value.mediaIds===undefined?{}:{mediaIds:decodePostMediaIds(value.mediaIds)}),...(value.type===undefined?{}:{type}),...(value.gameplay===undefined?{}:{gameplay:value.gameplay}),...(value.direction===undefined?{}:{direction:value.direction}),title:value.title,body:value.body,version:value.version,submissionKey:decodeIdempotencyKey(value.submissionKey),...(value.mediaId===undefined?{}:{mediaId:decodeObjectId(value.mediaId)}),...(value.attemptedAt===undefined?{}:{attemptedAt:decodeUtcTimestamp(value.attemptedAt)})};
}
export function questionAttemptExpired(draft:QuestionDraft,now=Date.now()){
  if(!draft.attemptedAt)return false;
  const time=Date.parse(draft.attemptedAt);return !Number.isFinite(time)||time>now||now-time>=IDEMPOTENCY_RESULT_TTL_MS;
}
