import {ContractValidationError,decodeCursorPage,decodeObjectId,decodeUtcTimestamp} from './core.ts';
import {decodeCommentItem,decodeCommentMediaIds} from './comments.ts';
import type {CommentItem} from './comments.ts';
export const COMMENT_APPEAL_LABELS={SUBMITTED:'已提交，等待复核',PROCESSING:'复核中',UPHELD:'维持原处理',OVERTURNED:'已撤销原处理'} as const;
export interface CommentAppeal {id:string;commentId:string;postId:string;decisionVersion:number;status:keyof typeof COMMENT_APPEAL_LABELS;reason:string;decisionReason:string;result:string|null;createdAt:string;updatedAt:string}
const fail=():never=>{throw new ContractValidationError('comment-appeal');};
const object=(v:unknown)=>{if(!v||typeof v!=='object'||Array.isArray(v))return fail();return v as Record<string,unknown>;};
function text(v:unknown,max:number){if(typeof v!=='string'||/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\uD800-\uDFFF]/u.test(v))return fail();const s=v.replace(/\r\n?/g,'\n').trim();if(!s||[...s].length>max)return fail();return s;}
function version(v:unknown){if(!Number.isSafeInteger(v)||Number(v)<2||Number(v)>=2147483647)return fail();return Number(v);}
export function decodeCommentAppealInput(v:unknown){const x=object(v);if(Object.keys(x).some(k=>!['expectedVersion','reason'].includes(k)))return fail();return {expectedVersion:version(x.expectedVersion),reason:text(x.reason,1000)};}
export function decodeCommentAppeal(v:unknown):CommentAppeal {const x=object(v);if(typeof x.status!=='string'||!Object.hasOwn(COMMENT_APPEAL_LABELS,x.status))return fail();const result=x.result===null?null:text(x.result,1000);if((x.status==='UPHELD'||x.status==='OVERTURNED')!==(result!==null))return fail();return {id:decodeObjectId(x.id),commentId:decodeObjectId(x.commentId),postId:decodeObjectId(x.postId),decisionVersion:version(x.decisionVersion),status:x.status as CommentAppeal['status'],reason:text(x.reason,1000),decisionReason:text(x.decisionReason,500),result,createdAt:decodeUtcTimestamp(x.createdAt),updatedAt:decodeUtcTimestamp(x.updatedAt)};}
export const decodeCommentAppealPage=(v:unknown)=>decodeCursorPage(v,decodeCommentAppeal);
export const COMMENT_APPEAL_EFFECTS={UNCHANGED:'保留当前评论状态',RETURNED_TO_REVIEW:'评论已回到待审核，尚未公开',UNCHANGED_LATER_STATE:'评论已有后续处理，保留当前状态'} as const;
export interface AdminCommentAppeal {appeal:CommentAppeal;version:number;comment:CommentItem;body:string;mediaIds?:string[];canReview:boolean;blockedReason:'COMMENT_AUTHOR'|'ORIGINAL_REVIEWER'|null;review:null|{action:'uphold'|'overturn';reason:string;effect:keyof typeof COMMENT_APPEAL_EFFECTS;createdAt:string}}
function positive(v:unknown){if(!Number.isSafeInteger(v)||Number(v)<1||Number(v)>=2147483647)return fail();return Number(v);}
export function decodeCommentAppealDecision(v:unknown){const x=object(v);if(Object.keys(x).some(k=>!['expectedVersion','expectedCommentVersion','action','reason'].includes(k))||typeof x.action!=='string'||!['uphold','overturn'].includes(x.action))return fail();return {expectedVersion:positive(x.expectedVersion),expectedCommentVersion:positive(x.expectedCommentVersion),action:x.action as 'uphold'|'overturn',reason:text(x.reason,500)};}
export function decodeAdminCommentAppeal(v:unknown):AdminCommentAppeal {
 const x=object(v),appeal=decodeCommentAppeal(x.appeal),comment=decodeCommentItem(x.comment);
 if(comment.id!==appeal.commentId||comment.postId!==appeal.postId||typeof x.canReview!=='boolean'||(x.blockedReason!==null&&(typeof x.blockedReason!=='string'||!['COMMENT_AUTHOR','ORIGINAL_REVIEWER'].includes(x.blockedReason)))||x.canReview!==(x.blockedReason===null))return fail();
 let review:AdminCommentAppeal['review']=null;if(x.review!==null){const r=object(x.review);if(typeof r.action!=='string'||!['uphold','overturn'].includes(r.action)||typeof r.effect!=='string'||!Object.hasOwn(COMMENT_APPEAL_EFFECTS,r.effect))return fail();if((r.action==='uphold')!==(r.effect==='UNCHANGED')||appeal.status!==(r.action==='uphold'?'UPHELD':'OVERTURNED'))return fail();review={action:r.action as 'uphold'|'overturn',reason:text(r.reason,500),effect:r.effect as keyof typeof COMMENT_APPEAL_EFFECTS,createdAt:decodeUtcTimestamp(r.createdAt)};}
 if(['UPHELD','OVERTURNED'].includes(appeal.status)!==(review!==null))return fail();
 return {appeal,version:positive(x.version),comment,body:text(x.body,2000),...(x.mediaIds===undefined?{}:{mediaIds:decodeCommentMediaIds(x.mediaIds)}),canReview:x.canReview,blockedReason:x.blockedReason as AdminCommentAppeal['blockedReason'],review};
}
export const decodeAdminCommentAppealPage=(v:unknown)=>decodeCursorPage(v,decodeAdminCommentAppeal);
