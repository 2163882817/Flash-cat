import type {PostClassification} from './post-taxonomy.ts';
import {decodePostDocument,decodePostMediaIds} from './rich-text.ts';
import type {PostDocument} from './rich-text.ts';
import {ContractValidationError,decodeCursorPage,decodeObjectId,decodeUtcTimestamp} from './core.ts';
import {decodeCommunityPostHeader,decodeCommunityPostContent} from './community-posts.ts';
import type {CommunityPostType,HomeDirection} from './community-posts.ts';
export interface PublicQuestionSummary extends PostClassification {type?:CommunityPostType;gameplay?:string;direction?:HomeDirection;catalogEntryId?:string;id:string;title:string;version:string;publishedAt:string;hasImage:boolean;imageCount?:number;excerpt?:string;author?:{userId:string;nickname:string|null}}
export interface PublicQuestionDto extends PublicQuestionSummary {body:string;revision:number;document?:PostDocument;images?:string[]}
function record(value:unknown){if(!value||typeof value!=='object'||Array.isArray(value))throw new ContractValidationError('publicQuestion');return value as Record<string,unknown>;}
export function decodePublicQuestionSummary(value:unknown):PublicQuestionSummary{
 const input=record(value);if(typeof input.hasImage!=='boolean')throw new ContractValidationError('hasImage');
 const text=decodeCommunityPostHeader(input);if(input.imageCount!==undefined&&(!Number.isInteger(input.imageCount)||Number(input.imageCount)<0||Number(input.imageCount)>9||!!input.imageCount!==input.hasImage))throw new ContractValidationError('imageCount');
 let author:PublicQuestionSummary['author'];
 if(input.author!==undefined){const value=record(input.author);if(value.nickname!==null&&(typeof value.nickname!=='string'||![...value.nickname].length||[...value.nickname].length>20||/[\u0000-\u001f\u007f\uD800-\uDFFF]/u.test(value.nickname)))throw new ContractValidationError('author');author={userId:decodeObjectId(value.userId),nickname:value.nickname as string|null};}
 if(input.excerpt!==undefined&&(typeof input.excerpt!=='string'||[...input.excerpt].length>160||/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\uD800-\uDFFF]/u.test(input.excerpt)))throw new ContractValidationError('excerpt');
 return {id:decodeObjectId(input.id),...text,publishedAt:decodeUtcTimestamp(input.publishedAt),hasImage:input.hasImage,...(Number(input.imageCount)>1?{imageCount:Number(input.imageCount)}:{}),...(author?{author}:{}),...(input.excerpt!==undefined?{excerpt:input.excerpt as string}:{})};
}
export function decodePublicQuestionDto(value:unknown):PublicQuestionDto{
 const input=record(value);if(!Number.isSafeInteger(input.revision)||Number(input.revision)<1)throw new ContractValidationError('revision');
 const images=input.images===undefined?undefined:decodePostMediaIds(input.images);if(images&&images.length!==(input.imageCount??(input.hasImage?1:0)))throw new ContractValidationError('images');if(input.document!==undefined)decodePostDocument(input.document,images??[]);const text=decodeCommunityPostContent(input,input.hasImage===true);
 return {...decodePublicQuestionSummary(input),body:text.body,revision:Number(input.revision),...(text.document?{document:text.document}:{}),...(images?{images}:{})};
}
export const decodePublicQuestionPage=(value:unknown)=>decodeCursorPage(value,decodePublicQuestionSummary);
