import {ContractValidationError,decodeCursorPage,decodeObjectId,decodeUtcTimestamp} from './core.ts';
export const COMMENT_STATES=['PENDING_REVIEW','PUBLISHED','REJECTED','HIDDEN','WITHDRAWN'] as const;
export type CommentState=typeof COMMENT_STATES[number];
export const COMMENT_REVIEW_ACTIONS=['approve','reject','hide','restore'] as const;
export interface CommentInput {body:string;mediaIds?:string[];parentId?:string}
export interface CommentItem {id:string;postId:string;parentId:string|null;rootId:string|null;version:number;status:CommentState|'UNAVAILABLE';createdAt:string;body?:string;mediaIds?:string[];author?:{userId:string;nickname:string|null};replyTo?:{id:string;nickname:string|null};reason?:string|null}
export interface CommentReviewItem {comment:CommentItem;body:string;mediaIds?:string[];authorId:string;history:{action:string;reason:string;createdAt:string}[]}
const fail=():never=>{throw new ContractValidationError('comment');};
const obj=(v:unknown)=>{if(!v||typeof v!=='object'||Array.isArray(v))return fail();return v as Record<string,unknown>;};
function text(v:unknown,max:number){if(typeof v!=='string'||/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\uD800-\uDFFF]/u.test(v))return fail();const s=v.replace(/\r\n?/g,'\n').trim();if(!s||[...s].length>max)return fail();return s;}
const version=(v:unknown)=>{if(!Number.isSafeInteger(v)||Number(v)<1||Number(v)>=2147483647)return fail();return Number(v);};
export function decodeCommentMediaIds(value:unknown):string[]{if(value===undefined)return [];if(!Array.isArray(value)||value.length>3)return fail();const ids=value.map(decodeObjectId);if(new Set(ids).size!==ids.length)return fail();return ids;}
export function decodeCommentInput(v:unknown):CommentInput {const x=obj(v);if(Object.keys(x).some(k=>!['body','parentId','mediaIds'].includes(k)))return fail();const mediaIds=decodeCommentMediaIds(x.mediaIds);return {body:text(x.body,2000),...(mediaIds.length?{mediaIds}:{}),...(x.parentId===undefined?{}:{parentId:decodeObjectId(x.parentId)})};}
export function decodeCommentVersion(v:unknown){const x=obj(v);if(Object.keys(x).length!==1)return fail();return {expectedVersion:version(x.expectedVersion)};}
export function decodeCommentDecision(v:unknown){const x=obj(v);if(Object.keys(x).length!==2)return fail();return {expectedVersion:version(x.expectedVersion),reason:text(x.reason,500)};}
export function decodeCommentState(v:unknown):CommentState {if(!COMMENT_STATES.includes(v as CommentState))return fail();return v as CommentState;}
export function decodeCommentItem(v:unknown):CommentItem {
 const x=obj(v),status=x.status==='UNAVAILABLE'?'UNAVAILABLE':decodeCommentState(x.status),parentId=x.parentId===null?null:decodeObjectId(x.parentId),rootId=x.rootId===null?null:decodeObjectId(x.rootId);
 if((parentId===null)!==(rootId===null))return fail();
 const base:CommentItem={id:decodeObjectId(x.id),postId:decodeObjectId(x.postId),parentId,rootId,version:version(x.version),status,createdAt:decodeUtcTimestamp(x.createdAt)};
 if(['UNAVAILABLE','HIDDEN','WITHDRAWN'].includes(status))return status==='HIDDEN'&&x.reason!==undefined?{...base,reason:x.reason===null?null:text(x.reason,500)}:base;
 const a=obj(x.author);if(a.nickname!==null&&(typeof a.nickname!=='string'||[...a.nickname].length>20||/[\u0000-\u001f\u007f\uD800-\uDFFF]/u.test(a.nickname)))return fail();
 let replyTo:CommentItem['replyTo'];if(x.replyTo!==undefined){const r=obj(x.replyTo);if(parentId!==r.id||r.nickname!==null&&(typeof r.nickname!=='string'||[...r.nickname].length>20||/[\u0000-\u001f\u007f\uD800-\uDFFF]/u.test(r.nickname)))return fail();replyTo={id:decodeObjectId(r.id),nickname:r.nickname as string|null};}
 return {...base,body:text(x.body,2000),...(x.mediaIds===undefined?{}:{mediaIds:decodeCommentMediaIds(x.mediaIds)}),author:{userId:decodeObjectId(a.userId),nickname:a.nickname as string|null},...(replyTo?{replyTo}:{}),...(x.reason===undefined?{}:{reason:x.reason===null?null:text(x.reason,500)})};
}
export const decodeCommentPage=(v:unknown)=>decodeCursorPage(v,decodeCommentItem);
export function decodeCommentReviewItem(v:unknown):CommentReviewItem {const x=obj(v);if(!Array.isArray(x.history)||x.history.length>10)return fail();return {comment:decodeCommentItem(x.comment),body:text(x.body,2000),...(x.mediaIds===undefined?{}:{mediaIds:decodeCommentMediaIds(x.mediaIds)}),authorId:decodeObjectId(x.authorId),history:x.history.map(v=>{const e=obj(v);if(![...COMMENT_REVIEW_ACTIONS,'withdraw'].includes(e.action as typeof COMMENT_REVIEW_ACTIONS[number]))return fail();return {action:e.action as string,reason:text(e.reason,500),createdAt:decodeUtcTimestamp(e.createdAt)};})};}
export const decodeCommentReviewPage=(v:unknown)=>decodeCursorPage(v,decodeCommentReviewItem);
