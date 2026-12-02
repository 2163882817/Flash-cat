import {decodePostClassification} from '@lumi/contracts';
import type {PostClassification} from '@lumi/contracts';
import {decodePostDraftSync} from '@lumi/contracts';
import type {PostDraftSync} from '@lumi/contracts';
import {decodePostDocument} from '@lumi/contracts';
import type {PostDocument} from '@lumi/contracts';
import {decodeCommunityPostType,HOME_DIRECTIONS} from '@lumi/contracts';
import type {CommunityPostType,HomeDirection} from '@lumi/contracts';
import {decodeObjectId,decodeIdempotencyKey,decodeUtcTimestamp} from '@lumi/contracts';
export interface QuestionRevisionDraft extends PostClassification {type?:CommunityPostType;gameplay?:string;direction?:HomeDirection;catalogEntryId?:string;richText?:boolean;cloudDraft?:PostDraftSync;sourceDocument?:PostDocument;postId:string;baseRevision:number;title:string;body:string;version:string;submissionKey:string;attemptedAt?:string}
export function decodeQuestionRevisionDraft(raw:string|null):QuestionRevisionDraft|null{
 if(!raw)return null;const x=JSON.parse(raw);
 if(!x||!Number.isSafeInteger(x.baseRevision)||x.baseRevision<1||x.baseRevision>=2147483647||typeof x.title!=='string'||typeof x.body!=='string'||typeof x.version!=='string'||x.title.length>120||x.body.length>120000||x.version.length>120)throw Error('修订草稿无法读取');
 if(x.richText!==undefined&&typeof x.richText!=='boolean')throw Error('正文格式无效');
 const type=decodeCommunityPostType(x.type);if(x.gameplay!==undefined&&(typeof x.gameplay!=='string'||x.gameplay.length>120))throw Error('草稿玩法无效');if(x.direction!==undefined&&!Object.hasOwn(HOME_DIRECTIONS,x.direction))throw Error('作品方向无效');
 return {...(x.catalogEntryId===undefined?{}:{catalogEntryId:decodeObjectId(x.catalogEntryId)}),...decodePostClassification({boardId:x.boardId,tagIds:x.tagIds}),...(x.cloudDraft===undefined?{}:{cloudDraft:decodePostDraftSync(x.cloudDraft)}),...(x.sourceDocument===undefined?{}:{sourceDocument:decodePostDocument(x.sourceDocument)}),...(x.richText?{richText:true}:{}),...(x.type===undefined?{}:{type}),...(x.gameplay===undefined?{}:{gameplay:x.gameplay}),...(x.direction===undefined?{}:{direction:x.direction}),postId:decodeObjectId(x.postId),baseRevision:x.baseRevision,title:x.title,body:x.body,version:x.version,submissionKey:decodeIdempotencyKey(x.submissionKey),...(x.attemptedAt===undefined?{}:{attemptedAt:decodeUtcTimestamp(x.attemptedAt)})};
}
