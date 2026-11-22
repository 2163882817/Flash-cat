import {decodePostClassification} from './post-taxonomy.ts';
import type {PostClassification} from './post-taxonomy.ts';
import {ContractValidationError,decodeCursorPage,decodeObjectId,decodeUtcTimestamp} from './core.ts';
import {decodeIdempotencyKey} from './writes.ts';
import {decodeCommunityPostType,HOME_DIRECTIONS} from './community-posts.ts';
import type {CommunityPostType,HomeDirection} from './community-posts.ts';
import {decodePostDocument,decodePostMediaIds} from './rich-text.ts';
import type {PostDocument} from './rich-text.ts';
export interface PostDraftPayload extends PostClassification {
 kind:'CREATE'|'REVISION';type:CommunityPostType;title:string;body:string;version:string;richText?:boolean;gameplay?:string;direction?:HomeDirection;catalogEntryId?:string;
 mediaIds?:string[];postId?:string;baseRevision?:number;sourceDocument?:PostDocument;submissionKey:string;attemptedAt?:string;
}
export interface CloudPostDraft {id:string;revision:number;payload:PostDraftPayload;updatedAt:string;expiresAt:string;expiresSoon:boolean}
export interface DraftCondition {id:string;revision:number}
export interface PostDraftSync {id:string;revision:number;saved?:PostDraftPayload;pending?:{operationId:string;revision:number;payload:PostDraftPayload}}
const fail=():never=>{throw new ContractValidationError('draft');};
const object=(v:unknown)=>{if(!v||typeof v!=='object'||Array.isArray(v))return fail();return v as Record<string,unknown>;};
function text(v:unknown,max:number){if(typeof v!=='string'||v.length>max||/[\u0000\uD800-\uDFFF]/u.test(v))return fail();return v;}
function revision(v:unknown,min=1){if(!Number.isInteger(v)||Number(v)<min||Number(v)>=2147483647)return fail();return Number(v);}
export function decodePostDraftPayload(value:unknown):PostDraftPayload{
 const x=object(value);if(Object.keys(x).some(k=>!['kind','type','title','body','version','richText','gameplay','direction','mediaIds','postId','baseRevision','sourceDocument','submissionKey','attemptedAt','boardId','tagIds','catalogEntryId'].includes(k)))return fail();
 if(x.kind!=='CREATE'&&x.kind!=='REVISION')return fail();if(x.richText!==undefined&&typeof x.richText!=='boolean')return fail();
 if(x.direction!==undefined&&(typeof x.direction!=='string'||!Object.hasOwn(HOME_DIRECTIONS,x.direction)))return fail();
 if(x.kind==='CREATE'&&(x.postId!==undefined||x.baseRevision!==undefined||x.sourceDocument!==undefined))return fail();
 if(x.kind==='REVISION'&&x.mediaIds!==undefined)return fail();
 return {...decodePostClassification({boardId:x.boardId,tagIds:x.tagIds}),...(x.catalogEntryId===undefined?{}:{catalogEntryId:decodeObjectId(x.catalogEntryId)}),kind:x.kind,type:decodeCommunityPostType(x.type),title:text(x.title,120),body:text(x.body,120000),version:text(x.version,120),
  ...(x.richText?{richText:true}:{}),...(x.gameplay===undefined?{}:{gameplay:text(x.gameplay,120)}),...(x.direction===undefined?{}:{direction:x.direction as HomeDirection}),
  ...(x.mediaIds===undefined?{}:{mediaIds:decodePostMediaIds(x.mediaIds)}),...(x.kind==='REVISION'?{postId:decodeObjectId(x.postId),baseRevision:revision(x.baseRevision)}:{}),
  ...(x.sourceDocument===undefined?{}:{sourceDocument:decodePostDocument(x.sourceDocument)}),submissionKey:decodeIdempotencyKey(x.submissionKey),...(x.attemptedAt===undefined?{}:{attemptedAt:decodeUtcTimestamp(x.attemptedAt)})};
}
export function decodeCloudPostDraft(value:unknown):CloudPostDraft{const x=object(value);if(typeof x.expiresSoon!=='boolean')return fail();const updatedAt=decodeUtcTimestamp(x.updatedAt),expiresAt=decodeUtcTimestamp(x.expiresAt);if(Date.parse(expiresAt)<=Date.parse(updatedAt))return fail();return {id:decodeObjectId(x.id),revision:revision(x.revision),payload:decodePostDraftPayload(x.payload),updatedAt,expiresAt,expiresSoon:x.expiresSoon};}
export const decodeCloudPostDraftPage=(value:unknown)=>decodeCursorPage(value,decodeCloudPostDraft);
export function decodePostDraftWrite(value:unknown){const x=object(value);if(Object.keys(x).length!==2)return fail();return {operationId:decodeObjectId(x.operationId),payload:decodePostDraftPayload(x.payload)};}
export function decodeDraftCondition(id:unknown,version:unknown):DraftCondition|undefined{if(id===undefined&&version===undefined)return undefined;return {id:decodeObjectId(id),revision:revision(typeof version==='string'&&/^[1-9]\d*$/.test(version)?Number(version):version)};}
export function decodePostDraftSync(value:unknown):PostDraftSync{
 const x=object(value);let pending:PostDraftSync['pending'];if(x.pending!==undefined){const p=object(x.pending);pending={operationId:decodeObjectId(p.operationId),revision:revision(p.revision,0),payload:decodePostDraftPayload(p.payload)};}
 return {id:decodeObjectId(x.id),revision:revision(x.revision,0),...(x.saved===undefined?{}:{saved:decodePostDraftPayload(x.saved)}),...(pending?{pending}:{})};
}
