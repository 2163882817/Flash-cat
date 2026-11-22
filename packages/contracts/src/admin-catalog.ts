import {ContractValidationError,decodeCursorPage,decodeObjectId,decodeUtcTimestamp} from './core.ts';
export interface CatalogCandidateSummary {id:string;name:string;revisionNo:number;sourceRevision:number;checkedAt:string;sourceUrl:string;retired:boolean}
export interface CatalogCandidateFields {
 attributes:string[];stage:number|null;category:string|null;acquisition:string|null;
 stats:{attack:number|null;defense:number|null;health:number|null;work:number|null}|null;
 jobs:string[]|null;matchups:{strongAgainst:string;resistedBy:string;weakAgainst:string;resists:string}|null;
 skills:{category:string;name:string;description:string;energy:string|null;attribute:string|null;power:string|null}[]|null;
 evolutions:{nextLevel:number|null;sourceUrl:string}[]|null;
}
export interface CatalogCandidateDetail {
 entry:CatalogCandidateSummary;revisionId:string;currentRevisionNo:number;sourcePageId:number;sourceUpdatedAt:string|null;
 lastSeenAt:string;aliases:string[];status:'IMPORTED';fields:CatalogCandidateFields;
 media:{label:string;sourceUrl:string;sha256:string;width:number;height:number}[];
}
export interface CatalogCandidatePage {items:CatalogCandidateSummary[];hasMore:boolean;nextCursor:string|null}
const bad=():never=>{throw new ContractValidationError('admin-catalog');};
const obj=(v:unknown)=>{if(!v||typeof v!=='object'||Array.isArray(v))return bad();return v as Record<string,unknown>;};
function shape(v:unknown,keys:string[]){const x=obj(v);if(Object.keys(x).length!==keys.length||Object.keys(x).some(k=>!keys.includes(k)))bad();return x;}
const text=(v:unknown,max=4000)=>{if(typeof v!=='string'||v.length>max||v.includes('\0'))return bad();return v;};
const number=(v:unknown,min=1,max=Number.MAX_SAFE_INTEGER)=>{if(typeof v!=='number'||!Number.isSafeInteger(v)||v<min||v>max)return bad();return v;};
const nullableText=(v:unknown)=>v===null?null:text(v);
const array=<T>(v:unknown,decode:(x:unknown)=>T,max=250):T[]=>{if(!Array.isArray(v)||v.length>max)return bad();return v.map(decode);};
const source=(v:unknown,image=false)=>{const s=text(v,2048);let u:URL;try{u=new URL(s);}catch{return bad();}if(u.protocol!=='https:'||u.hostname!==(image?'patchwiki.biligame.com':'wiki.biligame.com')||!u.pathname.startsWith(image?'/images/lumi/':'/lumi/')||u.username||u.password||u.port||u.search||u.hash)bad();return s;};
export function decodeCatalogCandidateSummary(v:unknown):CatalogCandidateSummary{
 const x=shape(v,['id','name','revisionNo','sourceRevision','checkedAt','sourceUrl','retired']);if(typeof x.retired!=='boolean'||!text(x.name,200).trim())bad();
 return {id:decodeObjectId(x.id),name:x.name as string,revisionNo:number(x.revisionNo,1,2147483646),sourceRevision:number(x.sourceRevision),checkedAt:decodeUtcTimestamp(x.checkedAt),sourceUrl:source(x.sourceUrl),retired:x.retired as boolean};
}
export function decodeCatalogCandidatePage(v:unknown):CatalogCandidatePage{
 shape(v,['items','hasMore','nextCursor']);const p=decodeCursorPage(v,decodeCatalogCandidateSummary);if(p.items.length>20||p.nextCursor&&p.nextCursor.length>180)bad();return p;
}
export function decodeCatalogCandidateDetail(v:unknown):CatalogCandidateDetail{
 const x=shape(v,['entry','revisionId','currentRevisionNo','sourcePageId','sourceUpdatedAt','lastSeenAt','aliases','status','fields','media']),entry=decodeCatalogCandidateSummary(x.entry),currentRevisionNo=number(x.currentRevisionNo,entry.revisionNo,2147483646);
 if(x.status!=='IMPORTED')bad();const f=shape(x.fields,['attributes','stage','category','acquisition','stats','jobs','matchups','skills','evolutions']);
 const s=f.stats===null?null:shape(f.stats,['attack','defense','health','work']),m=f.matchups===null?null:shape(f.matchups,['strongAgainst','resistedBy','weakAgainst','resists']);
 const fields:CatalogCandidateFields={attributes:array(f.attributes,x=>text(x),17),stage:f.stage===null?null:number(f.stage,1,3),category:nullableText(f.category),acquisition:nullableText(f.acquisition),stats:s?{attack:s.attack===null?null:number(s.attack,0,1000000000),defense:s.defense===null?null:number(s.defense,0,1000000000),health:s.health===null?null:number(s.health,0,1000000000),work:s.work===null?null:number(s.work,0,1000000000)}:null,jobs:f.jobs===null?null:array(f.jobs,x=>text(x),100),matchups:m?{strongAgainst:text(m.strongAgainst),resistedBy:text(m.resistedBy),weakAgainst:text(m.weakAgainst),resists:text(m.resists)}:null,
  skills:f.skills===null?null:array(f.skills,v=>{const s=shape(v,['category','name','description','energy','attribute','power']);return {category:text(s.category),name:text(s.name),description:text(s.description),energy:nullableText(s.energy),attribute:nullableText(s.attribute),power:nullableText(s.power)};},200),
  evolutions:f.evolutions===null?null:array(f.evolutions,v=>{const e=shape(v,['nextLevel','sourceUrl']);return {nextLevel:e.nextLevel===null?null:number(e.nextLevel,1,10000),sourceUrl:source(e.sourceUrl,true)};},30)};
 const aliases=array(x.aliases,x=>text(x,64),10);if(aliases.some(v=>!/^(wiki-[1-9][0-9]*|fire|leaf|jelly|capy|shark)$/.test(v)))bad();
 const media=array(x.media,v=>{const m=shape(v,['label','sourceUrl','sha256','width','height']),sha256=text(m.sha256,64);if(!/^[a-f0-9]{64}$/.test(sha256))bad();return {label:text(m.label,4500),sourceUrl:source(m.sourceUrl,true),sha256,width:number(m.width,1,10000),height:number(m.height,1,10000)};});
 return {entry,revisionId:decodeObjectId(x.revisionId),currentRevisionNo,sourcePageId:number(x.sourcePageId),sourceUpdatedAt:x.sourceUpdatedAt===null?null:decodeUtcTimestamp(x.sourceUpdatedAt),lastSeenAt:decodeUtcTimestamp(x.lastSeenAt),aliases,status:'IMPORTED',fields,media};
}
