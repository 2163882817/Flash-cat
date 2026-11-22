import {decodePostClassification} from './post-taxonomy.ts';
import {ContractValidationError,decodeCursorPage,decodeObjectId,decodeUtcTimestamp} from './core.ts';
import {decodeCommunityPostInput} from './community-posts.ts';
import type {QuestionInput} from './questions.ts';
export const POST_REVIEW_STATES=['PENDING_REVIEW','APPROVED','REJECTED','HIDDEN'] as const;
export type PostReviewState=typeof POST_REVIEW_STATES[number];
export const POST_REVIEW_ACTIONS=['approve','reject','hide','restore'] as const;
export type PostReviewAction=typeof POST_REVIEW_ACTIONS[number];
const fail=():never=>{throw new ContractValidationError('postReview');};
const obj=(value:unknown):Record<string,unknown>=>{if(!value||typeof value!=='object'||Array.isArray(value))return fail();return value as Record<string,unknown>;};
export function decodePostReviewState(value:unknown):PostReviewState{if(!POST_REVIEW_STATES.includes(value as PostReviewState))return fail();return value as PostReviewState;}
export function decodePostReviewReason(value:unknown){if(typeof value!=='string'||/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\uD800-\uDFFF]/u.test(value))return fail();const result=value.replace(/\r\n?/g,'\n').trim();if(!result||[...result].length>500)return fail();return result;}
export function decodePostReviewDecision(value:unknown){const data=obj(value);if(Object.keys(data).length!==2||!Number.isSafeInteger(data.expectedVersion)||Number(data.expectedVersion)<1||Number(data.expectedVersion)>=2147483647)return fail();return {expectedVersion:Number(data.expectedVersion),reason:decodePostReviewReason(data.reason)};}
export interface PostReviewHistory {action:PostReviewAction;reason:string;createdAt:string}
export interface PostReviewItem {id:string;postId:string;authorId:string;revision:number;version:number;state:PostReviewState;question:QuestionInput;createdAt:string;updatedAt:string;lastReason:string|null;history:PostReviewHistory[]}
export function decodePostReviewItem(value:unknown):PostReviewItem{
  const data=obj(value);if(!Number.isSafeInteger(data.revision)||Number(data.revision)<1||!Number.isSafeInteger(data.version)||Number(data.version)<1||!Array.isArray(data.history)||data.history.length>10)return fail();
  const history=data.history.map(value=>{const row=obj(value);if(!POST_REVIEW_ACTIONS.includes(row.action as PostReviewAction))return fail();return {action:row.action as PostReviewAction,reason:decodePostReviewReason(row.reason),createdAt:decodeUtcTimestamp(row.createdAt)};});
  return {id:decodeObjectId(data.id),postId:decodeObjectId(data.postId),authorId:decodeObjectId(data.authorId),revision:Number(data.revision),version:Number(data.version),state:decodePostReviewState(data.state),question:(()=>{const {taxonomy,...body}=obj(data.question);return {...decodeCommunityPostInput(body),...decodePostClassification({...body,...(taxonomy===undefined?{}:{taxonomy})})};})(),createdAt:decodeUtcTimestamp(data.createdAt),updatedAt:decodeUtcTimestamp(data.updatedAt),lastReason:data.lastReason===null?null:decodePostReviewReason(data.lastReason),history};
}
export const decodePostReviewPage=(value:unknown)=>decodeCursorPage(value,decodePostReviewItem);
