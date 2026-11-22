import type {PostClassification} from './post-taxonomy.ts';
import type {PostDocument} from './rich-text.ts';
import {decodeCommunityPostHeader,decodeCommunityPostInput} from './community-posts.ts';
import type {CommunityPostType,HomeDirection} from './community-posts.ts';
import {ContractValidationError,decodeCursorPage,decodeObjectId,decodeUtcTimestamp} from './core.ts';
export interface QuestionInput extends PostClassification {title:string;body:string;version:string;mediaId?:string;type?:CommunityPostType;gameplay?:string;direction?:HomeDirection;catalogEntryId?:string;document?:PostDocument;mediaIds?:string[]}
const fail=(path:string):never=>{throw new ContractValidationError(path);};
function record(value:unknown){if(!value||typeof value!=='object'||Array.isArray(value))return fail('question');return value as Record<string,unknown>;}
function text(value:unknown,min:number,max:number,multiline=false){
  if(typeof value!=='string'||/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\uD800-\uDFFF]/u.test(value))return fail('text');
  const result=value.replace(/\r\n?/g,'\n').trim();
  if(!multiline&&/[\n\t]/.test(result))return fail('text');
  if([...result].length<min||[...result].length>max)return fail('text');return result;
}
export function decodeQuestionInput(value:unknown):QuestionInput{
  const input=record(value);if(Object.keys(input).some(key=>!['title','body','version','mediaId'].includes(key)))return fail('question');
  const content=decodeCommunityPostInput(input);
  return {title:text(input.title,1,60),body:content.body,version:input.version===undefined||input.version===''?'版本未说明':text(input.version,1,60),...(content.mediaId?{mediaId:content.mediaId}:{}),...(content.mediaIds?{mediaIds:content.mediaIds}:{}),...(content.document?{document:content.document}:{})};
}
export interface QuestionSummary extends PostClassification {type?:CommunityPostType;gameplay?:string;direction?:HomeDirection;catalogEntryId?:string;id:string;status:'PENDING_REVIEW'|'REJECTED'|'PUBLISHED'|'HIDDEN';title:string;version:string;createdAt:string;review?:{state:'PENDING_REVIEW'|'APPROVED'|'REJECTED';reason:string|null;updatedAt:string}}
export interface QuestionDto extends QuestionSummary {authorId:string;revision:number;publishedRevision:number|null;body:string;mediaId?:string;mediaIds?:string[];document?:PostDocument}
export function decodeQuestionSummary(value:unknown):QuestionSummary{
  const input=record(value);
  if(input.status==='HIDDEN')return {id:decodeObjectId(input.id),status:'HIDDEN',title:input.type&&input.type!=='QUESTION'?'已隐藏的分享':'已隐藏的提问',version:'暂不可查看',createdAt:decodeUtcTimestamp(input.createdAt)};
  if(input.status!=='PENDING_REVIEW'&&input.status!=='REJECTED'&&input.status!=='PUBLISHED')return fail('status');
  let review:QuestionSummary['review'];if(input.review!==undefined){const value=record(input.review);if(!['PENDING_REVIEW','APPROVED','REJECTED'].includes(String(value.state)))return fail('review');review={state:value.state as NonNullable<QuestionSummary['review']>['state'],reason:value.reason===null?null:text(value.reason,1,500,true),updatedAt:decodeUtcTimestamp(value.updatedAt)};}
  const header=decodeCommunityPostHeader(input);
  return {id:decodeObjectId(input.id),status:input.status,...header,createdAt:decodeUtcTimestamp(input.createdAt),...(review?{review}:{})};
}
export function decodeQuestionDto(value:unknown):QuestionDto{
  const input=record(value);if(input.status==='HIDDEN'||!Number.isSafeInteger(input.revision)||Number(input.revision)<1||Number(input.revision)>=2147483647)return fail('revision');
  const published=input.publishedRevision===undefined?(input.status==='PUBLISHED'?Number(input.revision):null):input.publishedRevision;
  if(published!==null&&(!Number.isSafeInteger(published)||Number(published)<1||Number(published)>Number(input.revision)))return fail('publishedRevision');
  const content=decodeCommunityPostInput({type:input.type,title:input.title,body:input.body,version:input.version,gameplay:input.gameplay,direction:input.direction,catalogEntryId:input.catalogEntryId,boardId:input.boardId,tagIds:input.tagIds,...(input.mediaIds?{mediaIds:input.mediaIds}:input.mediaId?{mediaId:input.mediaId}:{}),...(input.document?{document:input.document}:{})});
  return {...decodeQuestionSummary(input),authorId:decodeObjectId(input.authorId),revision:Number(input.revision),publishedRevision:published as number|null,body:content.body,...(content.mediaId?{mediaId:content.mediaId}:{}),...(content.mediaIds?{mediaIds:content.mediaIds}:{}),...(content.document?{document:content.document}:{})};
}
export const decodeQuestionPage=(value:unknown)=>decodeCursorPage(value,decodeQuestionSummary);

// Minimal owner-only availability: never includes content, image references or review reasons.
export interface QuestionAvailability {id:string;status:QuestionSummary['status']}
export function decodeQuestionAvailability(value:unknown):QuestionAvailability{
 const input=record(value);
 if(typeof input.status!=='string'||!['PENDING_REVIEW','REJECTED','PUBLISHED','HIDDEN'].includes(input.status))return fail('status');
 return {id:decodeObjectId(input.id),status:input.status as QuestionAvailability['status']};
}

export function decodeQuestionRevisionInput(value:unknown){const x=record(value);if(Object.keys(x).some(k=>!['title','body','version'].includes(k)))return fail('revisionInput');const input=decodeQuestionInput(x);return {title:input.title,body:input.body,version:input.version};}
