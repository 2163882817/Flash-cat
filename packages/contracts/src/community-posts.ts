import {decodePostDocument,postDocumentText,decodePostMediaIds,postMediaIds} from './rich-text.ts';
import type {PostDocument} from './rich-text.ts';
import {ContractValidationError,decodeObjectId} from './core.ts';
import {decodePostClassification} from './post-taxonomy.ts';
import type {PostClassification} from './post-taxonomy.ts';
export const COMMUNITY_POST_TYPES=['GUIDE','QUESTION','PET','HOME','CHAT'] as const;
export type CommunityPostType=typeof COMMUNITY_POST_TYPES[number];
export const POST_TYPE_LABELS:Record<CommunityPostType,string>={GUIDE:'攻略',QUESTION:'提问',PET:'晒宠',HOME:'家园',CHAT:'闲聊'};
export const HOME_DIRECTIONS={LAYOUT:'布局展示',PRODUCTION:'生产经验',MIXED:'混合'} as const;
export type HomeDirection=keyof typeof HOME_DIRECTIONS;
export interface CommunityPostContent extends PostClassification{type:CommunityPostType;title:string;body:string;version:string;gameplay?:string;direction?:HomeDirection;catalogEntryId?:string;document?:PostDocument}
export interface CommunityPostInput extends CommunityPostContent{mediaId?:string;mediaIds?:string[]}
const fail=(path:string):never=>{throw new ContractValidationError(path);};
function record(v:unknown){if(!v||typeof v!=='object'||Array.isArray(v))return fail('post');return v as Record<string,unknown>;}
function text(v:unknown,min:number,max:number,multiline=false){if(typeof v!=='string'||/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\uD800-\uDFFF]/u.test(v))return fail('text');const s=v.replace(/\r\n?/g,'\n').trim();if(!multiline&&/[\n\t]/.test(s))return fail('text');if([...s].length<min||[...s].length>max)return fail('text');return s;}
export function decodeCommunityPostType(v:unknown):CommunityPostType{if(v===undefined)return 'QUESTION';if(typeof v!=='string'||!COMMUNITY_POST_TYPES.includes(v as CommunityPostType))return fail('type');return v as CommunityPostType;}
export function decodeCommunityPostHeader(v:unknown){const x=record(v),type=decodeCommunityPostType(x.type);
 const title=text(x.title??'',type==='GUIDE'||type==='QUESTION'||type==='HOME'?1:0,60);
 const version=type==='GUIDE'?text(x.version,1,60):x.version===undefined||x.version===''?'版本未说明':text(x.version,1,60);
 if(type==='GUIDE'&&version==='版本未说明')return fail('version');
 let gameplay:string|undefined,direction:HomeDirection|undefined;
 if(type==='GUIDE')gameplay=text(x.gameplay,1,60);
 else if(type==='QUESTION'&&x.gameplay!==undefined&&x.gameplay!=='')gameplay=text(x.gameplay,1,60);
 else if(x.gameplay!==undefined&&x.gameplay!=='')return fail('gameplay');
 if(type==='HOME'&&x.direction!==undefined&&x.direction!==''){if(typeof x.direction!=='string'||!Object.hasOwn(HOME_DIRECTIONS,x.direction))return fail('direction');direction=x.direction as HomeDirection;}
 else if(x.direction!==undefined&&x.direction!=='')return fail('direction');
 return {type,title,version,...(gameplay?{gameplay}:{}),...(direction?{direction}:{}),...(x.catalogEntryId===undefined?{}:{catalogEntryId:decodeObjectId(x.catalogEntryId)}),...decodePostClassification(x)};
}
export function decodeCommunityPostContent(v:unknown,hasImage:boolean):CommunityPostContent{const x=record(v),header=decodeCommunityPostHeader(x),document=x.document===undefined?undefined:decodePostDocument(x.document),body=text(document?postDocumentText(document):x.body??'',header.type==='GUIDE'?100:header.type==='QUESTION'?10:0,header.type==='GUIDE'?30000:10000,true);
 if(document&&x.body!==undefined&&text(x.body,0,30000,true)!==body)return fail('body');
 if((header.type==='PET'||header.type==='HOME')&&!hasImage)return fail('mediaId');
 if(header.type==='PET'&&!header.title&&!body)return fail('petDescription');
 if(header.type==='CHAT'&&!hasImage&&[...body].length<2)return fail('chatBody');
 return {...header,body,...(document?{document}:{})};
}
export function decodeCommunityPostInput(v:unknown):CommunityPostInput{const x=record(v);if(Object.keys(x).some(k=>!['type','title','body','version','gameplay','direction','mediaId','mediaIds','document','boardId','tagIds','catalogEntryId'].includes(k)))return fail('post');
 if(x.mediaId!==undefined&&x.mediaIds!==undefined)return fail('mediaIds');const ids=x.mediaIds===undefined?(x.mediaId===undefined?[]:[decodeObjectId(x.mediaId)]):decodePostMediaIds(x.mediaIds);
 if(x.document!==undefined)decodePostDocument(x.document,ids);
 return {...decodeCommunityPostContent(x,ids.length>0),...(ids.length===1?{mediaId:ids[0]}:ids.length?{mediaIds:ids}:{})};}
export function decodeCommunityPostRevisionInput(v:unknown,hasImage:boolean,currentType:CommunityPostType){const x=record(v);if(Object.keys(x).some(k=>!['type','title','body','version','gameplay','direction','document','boardId','tagIds','catalogEntryId'].includes(k)))return fail('revision');if(x.type!==undefined&&decodeCommunityPostType(x.type)!==currentType)return fail('type');return decodeCommunityPostContent({...x,type:currentType},hasImage);}
// Preserve hashes issued by the original question API. New templates include their type.
export function canonicalPostInput(input:CommunityPostInput|CommunityPostContent){const ids=postMediaIds(input as CommunityPostInput);const content={title:input.title,body:input.body,version:input.version,...(ids.length===1?{mediaId:ids[0]}:ids.length?{mediaIds:ids}:{}),...(input.document?{document:input.document}:{}),...(input.catalogEntryId?{catalogEntryId:input.catalogEntryId}:{}),...(input.boardId?{boardId:input.boardId}:{}),...(input.tagIds?.length?{tagIds:[...input.tagIds].sort()}:{})};return input.type==='QUESTION'&&!input.gameplay&&!input.direction?content:{type:input.type,...content,...(input.gameplay?{gameplay:input.gameplay}:{}),...(input.direction?{direction:input.direction}:{})};}
export const postDisplayTitle=(v:{title:string;type?:CommunityPostType})=>v.title||POST_TYPE_LABELS[v.type??'QUESTION'];
