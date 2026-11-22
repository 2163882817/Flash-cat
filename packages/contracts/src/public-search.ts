import {ContractValidationError,decodeObjectId,decodePageCursor,decodeUtcTimestamp} from './core.ts';
import {decodeFeedQuery} from './feed.ts';
export const SEARCH_KINDS = ['posts', 'catalog', 'lineups'] as const;
export type SearchKind = typeof SEARCH_KINDS[number];
export interface PublicSearchQuery {q:string;type:SearchKind;version?:string;gameplay?:string;cursor?:string}
export interface PublicSearchItem {id:string;title:string;version:string|null;publishedAt:string;excerpt:string}
export interface PublicSearchPage {q:string;type:SearchKind;version?:string;gameplay?:string;indexDelayed?:boolean;mode:'basic'|'indexed';notice:'FULLTEXT_UNAVAILABLE'|'INDEX_REFRESHING'|'WINDOW_LIMIT'|null;items:PublicSearchItem[];hasMore:boolean;nextCursor:string|null}
const bad=():never=>{throw new ContractValidationError('public-search');};
function record(value:unknown){if(!value||typeof value!=='object'||Array.isArray(value))return bad();return value as Record<string,unknown>;}
function text(value:unknown,max:number,empty=false){if(typeof value!=='string'||!empty&&!value.trim()||[...value].length>max||/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\uD800-\uDFFF]/u.test(value))return bad();return value;}
export function decodePublicSearchQuery(value:unknown):PublicSearchQuery{
 const row=record(value);if(typeof row.q!=='string'||Object.keys(row).some(key=>!['q','type','cursor','version','gameplay'].includes(key))||row.type!==undefined&&!SEARCH_KINDS.some(kind=>kind===row.type))return bad();
 const q=decodeFeedQuery({q:row.q}).q!;
 const type=(row.type??'posts') as SearchKind;
 const filter=(value:unknown,max:number)=>{if(typeof value!=='string'||/[\u0000-\u001f\u007f\uD800-\uDFFF]/u.test(value))return bad();const result=value.trim();if(!result||[...result].length>max)return bad();return result;};
 if(type==='catalog'&&row.gameplay!==undefined)return bad();
 return {q,type,...row.version!==undefined?{version:filter(row.version,type==='posts'?60:type==='catalog'?100:200)}:{},...row.gameplay!==undefined?{gameplay:filter(row.gameplay,type==='lineups'?64:60)}:{},...row.cursor!==undefined?{cursor:decodePageCursor(row.cursor)}:{}};
}
export function decodePublicSearchItem(value:unknown,type?:SearchKind):PublicSearchItem{
 const row=record(value);if(Object.keys(row).length!==5||Object.keys(row).some(key=>!['id','title','version','publishedAt','excerpt'].includes(key)))return bad();
 return {id:decodeObjectId(row.id),title:text(row.title,200),version:row.version===null?null:text(row.version,type==='lineups'?200:100),publishedAt:decodeUtcTimestamp(row.publishedAt),excerpt:text(row.excerpt,160,true)};
}
export function decodePublicSearchPage(value:unknown):PublicSearchPage{
 const row=record(value);if(Object.keys(row).length!==7+Number(Object.hasOwn(row,'version'))+Number(Object.hasOwn(row,'gameplay'))+Number(Object.hasOwn(row,'indexDelayed'))||Object.keys(row).some(key=>!['q','type','mode','notice','items','hasMore','nextCursor','version','gameplay','indexDelayed'].includes(key)))return bad();
 const query=decodePublicSearchQuery({q:row.q,type:row.type,...Object.hasOwn(row,'version')?{version:row.version}:{},...Object.hasOwn(row,'gameplay')?{gameplay:row.gameplay}:{}});if(row.mode!=='basic'&&row.mode!=='indexed'||!['FULLTEXT_UNAVAILABLE','INDEX_REFRESHING','WINDOW_LIMIT',null].includes(row.notice as string|null)||row.mode==='basic'&&row.notice!=='FULLTEXT_UNAVAILABLE'||row.mode==='indexed'&&row.notice==='FULLTEXT_UNAVAILABLE')return bad();
 if(Object.hasOwn(row,'indexDelayed')&&(typeof row.indexDelayed!=='boolean'||row.mode!=='indexed'))return bad();
 if(!Array.isArray(row.items)||row.items.length>20||typeof row.hasMore!=='boolean'||row.hasMore!==(row.nextCursor!==null))return bad();
 const items=row.items.map(item=>decodePublicSearchItem(item,query.type));if(new Set(items.map(item=>item.id)).size!==items.length)return bad();
 return {...query,...Object.hasOwn(row,'indexDelayed')?{indexDelayed:row.indexDelayed as boolean}:{},mode:row.mode as PublicSearchPage['mode'],notice:row.notice as PublicSearchPage['notice'],items,hasMore:row.hasMore,nextCursor:row.nextCursor===null?null:decodePageCursor(row.nextCursor)};
}
