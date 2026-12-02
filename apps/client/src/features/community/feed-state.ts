import {decodeFeedQuery,decodeObjectId} from '@lumi/contracts';
import type {FeedQuery} from '@lumi/contracts';

export const MAX_FEED_PAGES=25;
const KEY='lumi-camp:public-feed-position:v1',TTL=30*60*1000,MAX_ENTRIES=12;
export interface FeedPosition {path:string;pageCount:number;y:number;anchor?:{id:string;offset:number};savedAt:number}
export interface FeedPositionStorage {getItem(key:string):string|null;setItem(key:string,value:string):void}
const memory=new Map<string,FeedPosition>();

export function parseFeedSearch(search:string):FeedQuery {
 const params=new URLSearchParams(search),input:Record<string,string>=Object.create(null);
 for(const [key,value] of params){if(Object.hasOwn(input,key))throw Error('筛选条件重复');input[key]=value;}
 return decodeFeedQuery(input);
}
export function feedSearch(query:FeedQuery):string {
 const input=decodeFeedQuery(query),params=new URLSearchParams();
 if(input.sort!=='latest')params.set('sort',input.sort);
 for(const key of ['type','version','gameplay','board','tag','cursor'] as const)if(input[key])params.set(key,input[key]);
 return params.size?'?'+params.toString():'';
}
export function safeFeedPath(value:unknown):string|null {
 if(typeof value!=='string'||value.length>4096||!/^\/(?:\?|$)|^\/questions(?:\?|$)/.test(value)||value.includes('#'))return null;
 try{const url=new URL(value,'https://lumi.invalid');if(!['/','/questions'].includes(url.pathname)||url.origin!=='https://lumi.invalid')return null;parseFeedSearch(url.search);return url.pathname+url.search;}catch{return null;}
}
export function feedReturn(value:unknown):{path:string;key:string}|null {
 if(!value||typeof value!=='object')return null;
 const candidate=(value as {feedReturn?:unknown}).feedReturn;
 if(!candidate||typeof candidate!=='object')return null;
 const {path,key}=candidate as Record<string,unknown>,safe=safeFeedPath(path);
 return safe&&typeof key==='string'&&/^[A-Za-z0-9_-]{1,64}$/.test(key)?{path:safe,key}:null;
}
function position(value:unknown,now:number):FeedPosition|null {
 if(!value||typeof value!=='object')return null;
 const x=value as Record<string,unknown>,path=safeFeedPath(x.path);
 if(!path||!Number.isInteger(x.pageCount)||Number(x.pageCount)<1||Number(x.pageCount)>MAX_FEED_PAGES||typeof x.y!=='number'||!Number.isFinite(x.y)||x.y<0||x.y>1e7||typeof x.savedAt!=='number'||!Number.isFinite(x.savedAt)||now-x.savedAt>TTL||x.savedAt>now)return null;
 let anchor:FeedPosition['anchor'];
 if(x.anchor!==undefined){try{const a=x.anchor as {id:unknown;offset:unknown};if(typeof a.offset!=='number'||!Number.isFinite(a.offset)||Math.abs(a.offset)>10000)return null;anchor={id:decodeObjectId(a.id),offset:a.offset};}catch{return null;}}
 return {path,pageCount:Number(x.pageCount),y:x.y,savedAt:x.savedAt,...(anchor?{anchor}:{})};
}
function readEntries(storage:FeedPositionStorage|undefined,now:number){
 try{const raw=storage?.getItem(KEY);if(raw&&raw.length<100000){const parsed=JSON.parse(raw);if(Array.isArray(parsed))for(const item of parsed.slice(0,MAX_ENTRIES)){if(!item||typeof item.key!=='string'||!/^[A-Za-z0-9_-]{1,64}$/.test(item.key))continue;const clean=position(item.value,now);if(clean&&(!memory.has(item.key)||memory.get(item.key)!.savedAt<clean.savedAt))memory.set(item.key,clean);}}}catch{/* In-memory navigation still works when sessionStorage is unavailable. */}
 for(const [key,value] of memory)if(!position(value,now))memory.delete(key);
 while(memory.size>MAX_ENTRIES)memory.delete(memory.keys().next().value!);
}
export function readFeedPosition(storage:FeedPositionStorage|undefined,key:string,path:string,now=Date.now()):FeedPosition|null {
 if(safeFeedPath(path)&&parseFeedSearch(new URL(path,'https://lumi.invalid').search).sort!=='latest')return null;
 readEntries(storage,now);const result=memory.get(key);return result?.path===path?result:null;
}
export function saveFeedPosition(storage:FeedPositionStorage|undefined,key:string,value:FeedPosition,now=Date.now()):void {
 if(!/^[A-Za-z0-9_-]{1,64}$/.test(key))return;
 const clean=position(value,now);if(!clean)return;
 // Personalized browsing metadata never enters the shared public cache.
 if(parseFeedSearch(new URL(clean.path,'https://lumi.invalid').search).sort!=='latest')return;
 readEntries(storage,now);memory.delete(key);memory.set(key,clean);
 while(memory.size>MAX_ENTRIES)memory.delete(memory.keys().next().value!);
 try{storage?.setItem(KEY,JSON.stringify([...memory].map(([entryKey,entry])=>({key:entryKey,value:entry}))));}catch{/* Never block public reading on a storage failure. */}
}
export function feedSessionStorage():FeedPositionStorage|undefined {try{return window.sessionStorage;}catch{return undefined;}}

// Owned by the mounted account scope. Logout, account switch and verification
// failure destroy the provider and its private map; no browser storage is used.
export function createPrivateFeedPositions(){
 const positions=new Map<string,FeedPosition>();
 return {
  read(key:string,path:string,now=Date.now()):FeedPosition|null{const clean=position(positions.get(key),now);return clean?.path===path?clean:null;},
  save(key:string,value:FeedPosition,now=Date.now()){
   const clean=position(value,now);if(!clean||!/^[A-Za-z0-9_-]{1,64}$/.test(key))return;
   positions.delete(key);positions.set(key,clean);
   while(positions.size>MAX_ENTRIES)positions.delete(positions.keys().next().value!);
  },
 };
}
