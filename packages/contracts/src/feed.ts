import {ContractValidationError,decodePageCursor,decodeObjectId} from './core.ts';
import type {PageCursor} from './core.ts';
import {COMMUNITY_POST_TYPES,decodeCommunityPostType} from './community-posts.ts';
import type {CommunityPostType} from './community-posts.ts';

export interface FeedQuery {
 sort:'latest'|'following'|'recommended'; q?:string; board?:string;tag?:string; catalog?:string; type?:CommunityPostType; version?:string; gameplay?:string; cursor?:PageCursor;
}
// Free-text filters match the approved revision exactly; they are never SQL patterns.
export function decodeFeedQuery(value:unknown):FeedQuery {
 const fail=(field:string):never=>{throw new ContractValidationError(field);};
 if(!value||typeof value!=='object'||Array.isArray(value))return fail('feed');
 const input=value as Record<string,unknown>;
 if(Object.keys(input).some(key=>!['sort','type','version','gameplay','cursor','board','tag','q','catalog'].includes(key)))return fail('feed');
 if(input.catalog!==undefined&&input.sort!==undefined&&input.sort!=='latest')return fail('sort');
 if(input.sort!==undefined&&!['latest','following','recommended'].includes(input.sort as string))return fail('sort');
 if(input.type!==undefined&&!COMMUNITY_POST_TYPES.includes(input.type as CommunityPostType))return fail('type');
 const text=(key:'version'|'gameplay'|'q')=>{
  const raw=input[key];
  if(typeof raw!=='string'||/[\u0000-\u001f\u007f\uD800-\uDFFF]/u.test(raw))return fail(key);
  const clean=raw.trim();if(!clean||[...clean].length>(key==='q'?80:60))return fail(key);return clean;
 };
 return {sort:input.sort==='following'?'following':input.sort==='recommended'?'recommended':'latest',...(input.type!==undefined?{type:decodeCommunityPostType(input.type)}:{}),
  ...(input.q!==undefined?{q:text('q')}:{}),...(input.version!==undefined?{version:text('version')}:{}),...(input.gameplay!==undefined?{gameplay:text('gameplay')}:{}),
  ...(input.board!==undefined?{board:decodeObjectId(input.board)}:{}),...(input.tag!==undefined?{tag:decodeObjectId(input.tag)}:{}),...(input.catalog!==undefined?{catalog:decodeObjectId(input.catalog)}:{}),...(input.cursor!==undefined?{cursor:decodePageCursor(input.cursor)}:{})};
}
