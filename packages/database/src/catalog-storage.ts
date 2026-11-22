import {createHash} from 'node:crypto';
import type {DatabaseSqlClient} from './sql-client.ts';

export type CatalogStorageErrorCode='CATALOG_INVALID_SNAPSHOT'|'CATALOG_STALE_SOURCE'|'CATALOG_ALIAS_CONFLICT'|'CATALOG_REVISION_LIMIT';
export class CatalogStorageError extends Error {
 readonly code:CatalogStorageErrorCode;
 constructor(code:CatalogStorageErrorCode){super(code);this.code=code;}
}
export interface CatalogDatabase extends DatabaseSqlClient {transaction<T>(run:(tx:DatabaseSqlClient)=>Promise<T>):Promise<T>}
type Json=null|string|number|boolean|Json[]|{[key:string]:Json};
type RecordValue={ [key:string]:Json; id:string;pageId:number;revision:number;sourceUrl:string;sourceUpdatedAt:string|null };
export interface WikiCatalogSnapshot {schemaVersion:1;sourceUrl:string;catalogRevision:number;checkedAt:string;entries:RecordValue[];assets:{[key:string]:Json}}
export interface CatalogImportReceipt {importId:string;entryCount:number;createdEntries:number;createdRevisions:number;replayed:boolean}
export interface StoredCatalogRevision {
 entryId:string;revisionId:string;revisionNo:number;status:'IMPORTED';provider:'BWIKI';sourcePageId:number;
 importId:string;sourceRevision:number;sourceUpdatedAt:string|null;sourceUrl:string;checkedAt:string;payload:RecordValue;
}
const legacy:Record<string,number>={fire:652,leaf:658,jelly:1587,shark:1670,capy:555};
const invalid=():never=>{throw new CatalogStorageError('CATALOG_INVALID_SNAPSHOT');};
const obj=(v:unknown):Record<string,unknown>=>{if(!v||typeof v!=='object'||Array.isArray(v))return invalid();return v as Record<string,unknown>;};
function keys(v:Record<string,unknown>,required:string[],optional:string[]=[]){if(required.some(k=>!Object.hasOwn(v,k))||Object.keys(v).some(k=>!required.includes(k)&&!optional.includes(k)))invalid();}
const str=(v:unknown,max=4000)=>{if(typeof v!=='string'||v.length>max||v.includes('\0'))return invalid();return v;};
const integer=(v:unknown,min=1,max=Number.MAX_SAFE_INTEGER)=>{if(typeof v!=='number'||!Number.isSafeInteger(v)||v<min||v>max)return invalid();return v;};
function date(v:unknown,nullable=false){if(nullable&&v===null)return;const value=str(v,40);if(value.startsWith('0000')||!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?Z$/.test(value)||!Number.isFinite(Date.parse(value))||new Date(value).toISOString().slice(0,19)!==value.slice(0,19))invalid();}
function url(v:unknown,image=false){const value=str(v,2048);let u:URL;try{u=new URL(value);}catch{return invalid();}if(u.protocol!=='https:'||u.username||u.password||u.port||u.search||u.hash||u.hostname!==(image?'patchwiki.biligame.com':'wiki.biligame.com')||!u.pathname.startsWith(image?'/images/lumi/':'/lumi/'))invalid();}
function image(v:unknown){if(v===null)return;const x=obj(v);keys(x,['file','url','path','sha256','sourceSha1','bytes','width','height']);str(x.file,512);url(x.url,true);const hash=str(x.sha256,64);if(!/^[a-f0-9]{64}$/.test(hash)||x.path!==`/assets/lumi/wiki/${hash}.png`)invalid();if(x.sourceSha1!==null&&!/^[a-f0-9]{40}$/.test(str(x.sourceSha1,40)))invalid();integer(x.bytes,1,20*1024*1024);integer(x.width,1,10000);integer(x.height,1,10000);}
function strings(v:unknown,max=100){if(!Array.isArray(v)||v.length>max)invalid();for(const item of v as unknown[])str(item);}
function entry(v:unknown){const x=obj(v);keys(x,['id','name','sourceUrl','attributes','stage','type','acquisition','thumbnail','pageId','revision','sourceUpdatedAt','detailAvailable','retired'],['stats','jobs','matchups','portrait','skills','evolutions']);
 const id=str(x.id,64),page=integer(x.pageId);if(id!==`wiki-${page}`&&legacy[id]!==page)invalid();integer(x.revision);url(x.sourceUrl);date(x.sourceUpdatedAt,true);if(!str(x.name,200).trim())invalid();strings(x.attributes,17);if(x.stage!==null)integer(x.stage,1,3);for(const k of ['type','acquisition'])if(x[k]!==null)str(x[k]);for(const k of ['detailAvailable','retired'])if(typeof x[k]!=='boolean')invalid();image(x.thumbnail);
 if(x.stats!==undefined){const s=obj(x.stats);keys(s,['attack','defense','health','work']);for(const n of Object.values(s))if(n!==null)integer(n,0,1000000000);}
 if(x.jobs!==undefined)strings(x.jobs);
 if(x.matchups!==undefined){const m=obj(x.matchups);keys(m,['strongAgainst','resistedBy','weakAgainst','resists']);for(const s of Object.values(m))str(s);}
 if(x.portrait!==undefined)image(x.portrait);
 if(x.skills!==undefined){if(!Array.isArray(x.skills)||x.skills.length>200)invalid();for(const skill of x.skills as unknown[]){const s=obj(skill);keys(s,['category','name','description','energy','attribute','power','image']);for(const k of ['category','name','description'])str(s[k]);for(const k of ['energy','attribute','power'])if(s[k]!==null)str(s[k]);image(s.image);}}
 if(x.evolutions!==undefined){if(!Array.isArray(x.evolutions)||x.evolutions.length>30)invalid();for(const evolution of x.evolutions as unknown[]){const e=obj(evolution);keys(e,['image','nextLevel']);if(e.image===null)invalid();image(e.image);if(e.nextLevel!==null)integer(e.nextLevel,1,10000);}}
}
// Only imported BWIKI snapshot fields are admitted; no arbitrary metadata payload.
function jsonValue(value:unknown,depth=0):void {
 if(depth>32)invalid();
 if(value===null||typeof value==='string'||typeof value==='boolean')return;
 if(typeof value==='number'){if(!Number.isFinite(value))invalid();return;}
 if(typeof value!=='object')invalid();
 if(Array.isArray(value)){for(const item of value)jsonValue(item,depth+1);return;}
 if(Object.getPrototypeOf(value)!==Object.prototype&&Object.getPrototypeOf(value)!==null)invalid();
 for(const item of Object.values(value as object))jsonValue(item,depth+1);
}
export function decodeWikiCatalogSnapshot(value:unknown):WikiCatalogSnapshot {
 jsonValue(value);
 let json:string;try{json=JSON.stringify(value);}catch{return invalid();}if(!json||Buffer.byteLength(json)>20*1024*1024)return invalid();
 const x=obj(JSON.parse(json));keys(x,['schemaVersion','sourceUrl','catalogRevision','checkedAt','entries','assets']);if(x.schemaVersion!==1)invalid();url(x.sourceUrl);integer(x.catalogRevision);date(x.checkedAt);
 if(!Array.isArray(x.entries)||x.entries.length<1||x.entries.length>5000)invalid();const seen=new Set<number>(),aliases=new Set<string>();for(const item of x.entries as unknown[]){entry(item);const e=item as RecordValue;if(seen.has(e.pageId)||aliases.has(e.id))invalid();seen.add(e.pageId);aliases.add(e.id);}
 const assets=obj(x.assets);if(Object.keys(assets).length>20000)invalid();for(const [key,value]of Object.entries(assets)){str(key,512);if(value===null)invalid();image(value);}
 return x as unknown as WikiCatalogSnapshot;
}
const canonical=(value:Json):string=>value!==null&&typeof value==='object'?(Array.isArray(value)?'['+value.map(canonical).join(',')+']':'{'+Object.keys(value).sort().map(k=>JSON.stringify(k)+':'+canonical(value[k]!)).join(',')+'}'):JSON.stringify(value);
const digest=(value:Json)=>createHash('sha256').update(canonical(value)).digest('hex');
// Source-wide row lock covers new identities as well as existing rows, including empty DB races.
export async function importWikiCatalog(db:CatalogDatabase,value:unknown):Promise<CatalogImportReceipt>{
 const snapshot=decodeWikiCatalogSnapshot(value),hash=digest(snapshot as unknown as Json);
 return db.transaction(async tx=>{
  await tx.query("SELECT pg_advisory_xact_lock(1279872329,1)",[]);
  const prior=await tx.query('SELECT id,entry_count FROM catalog_imports WHERE snapshot_sha256=$1',[hash]);
  if(prior.rows.length){const p=prior.rows[0] as {id:string;entry_count:number};return {importId:p.id,entryCount:p.entry_count,createdEntries:0,createdRevisions:0,replayed:true};}
  const latest=await tx.query('SELECT checked_at,catalog_revision FROM catalog_imports ORDER BY checked_at DESC,catalog_revision DESC LIMIT 1',[]);
  if(latest.rows.length){const last=latest.rows[0] as {checked_at:string;catalog_revision:string};if(new Date(snapshot.checkedAt)<new Date(last.checked_at)||snapshot.catalogRevision<Number(last.catalog_revision))throw new CatalogStorageError('CATALOG_STALE_SOURCE');}
  const batch=await tx.query('INSERT INTO catalog_imports(snapshot_sha256,source_url,catalog_revision,checked_at,entry_count,snapshot) VALUES($1,$2,$3,$4,$5,$6) RETURNING id',[hash,snapshot.sourceUrl,snapshot.catalogRevision,snapshot.checkedAt,snapshot.entries.length,JSON.stringify(snapshot)]);
  const importId=(batch.rows[0] as {id:string}).id;let createdEntries=0,createdRevisions=0;
  for(const e of [...snapshot.entries].sort((a,b)=>a.pageId-b.pageId)){
   const inserted=await tx.query("INSERT INTO catalog_entries(provider,source_page_id) VALUES('BWIKI',$1) ON CONFLICT(provider,source_page_id) DO NOTHING RETURNING id",[e.pageId]);createdEntries+=inserted.rows.length;
   const identity=await tx.query("SELECT id FROM catalog_entries WHERE provider='BWIKI' AND source_page_id=$1 FOR UPDATE",[e.pageId]),entryId=(identity.rows[0] as {id:string}).id;
   const oldAliases=Object.entries(legacy).filter(([,page])=>page===e.pageId).map(([alias])=>alias);
   for(const alias of [...new Set([e.id,`wiki-${e.pageId}`,...oldAliases])]){
    await tx.query('INSERT INTO catalog_aliases(alias,entry_id) VALUES($1,$2) ON CONFLICT(alias) DO NOTHING',[alias,entryId]);const mapped=await tx.query('SELECT entry_id FROM catalog_aliases WHERE alias=$1',[alias]);if((mapped.rows[0] as {entry_id:string}).entry_id!==entryId)throw new CatalogStorageError('CATALOG_ALIAS_CONFLICT');
   }
   const saved=await tx.query('SELECT revision_no,source_revision,checked_at,content_sha256 FROM catalog_revisions WHERE entry_id=$1 ORDER BY revision_no DESC LIMIT 1',[entryId]);
   const last=saved.rows[0] as {revision_no:number;source_revision:string;checked_at:string;content_sha256:string}|undefined,contentHash=digest(e);
   if(last&&(e.revision<Number(last.source_revision)||new Date(snapshot.checkedAt)<new Date(last.checked_at)))throw new CatalogStorageError('CATALOG_STALE_SOURCE');
   if(last?.content_sha256===contentHash)continue;
   if(last&&last.revision_no>=2147483646)throw new CatalogStorageError('CATALOG_REVISION_LIMIT');
   await tx.query('INSERT INTO catalog_revisions(entry_id,revision_no,import_id,source_revision,source_updated_at,source_url,checked_at,content_sha256,payload) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)',[entryId,(last?.revision_no??0)+1,importId,e.revision,e.sourceUpdatedAt,e.sourceUrl,snapshot.checkedAt,contentHash,JSON.stringify(e)]);createdRevisions++;
  }
  return {importId,entryCount:snapshot.entries.length,createdEntries,createdRevisions,replayed:false};
 });
}
export async function readCatalogEntry(db:DatabaseSqlClient,idOrAlias:string,revisionNo?:number):Promise<StoredCatalogRevision|null>{
 if(typeof idOrAlias!=='string'||idOrAlias.length>64||revisionNo!==undefined&&(!Number.isSafeInteger(revisionNo)||revisionNo<1||revisionNo>2147483646))return null;
 const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(idOrAlias);
 const rows=await db.query(`SELECT e.id AS entry_id,e.source_page_id,r.* FROM catalog_entries e JOIN catalog_revisions r ON r.entry_id=e.id WHERE ${uuid?'e.id=$1::uuid':'EXISTS(SELECT 1 FROM catalog_aliases a WHERE a.entry_id=e.id AND a.alias=$1)'} AND ($2::int IS NULL OR r.revision_no=$2) ORDER BY r.revision_no DESC LIMIT 1`,[idOrAlias,revisionNo??null]);
 if(!rows.rows.length)return null;
 const r=rows.rows[0] as {entry_id:string;source_page_id:string;id:string;revision_no:number;import_id:string;source_revision:string;source_updated_at:string|null;source_url:string;checked_at:string;payload:RecordValue};
 return {entryId:r.entry_id,revisionId:r.id,revisionNo:r.revision_no,status:'IMPORTED',provider:'BWIKI',sourcePageId:Number(r.source_page_id),importId:r.import_id,sourceRevision:Number(r.source_revision),sourceUpdatedAt:r.source_updated_at===null?null:new Date(r.source_updated_at).toISOString(),sourceUrl:r.source_url,checkedAt:new Date(r.checked_at).toISOString(),payload:r.payload};
}
