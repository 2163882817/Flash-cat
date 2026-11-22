import {HttpException} from '@nestjs/common';
import {createHmac,timingSafeEqual} from 'node:crypto';
import {decodeObjectId,decodeCatalogCandidatePage,decodeCatalogCandidateDetail} from '@lumi/contracts';
import {readCatalogEntry} from '@lumi/database';
import type {DatabaseSqlClient} from '@lumi/database';
import type {AdminAuthService} from './admin-service.js';
const fail=(status:number):never=>{throw new HttpException('资料候选暂不可读取',status);};
const object=(v:unknown,allowed:string[])=>{if(!v||typeof v!=='object'||Array.isArray(v)||Object.keys(v).some(k=>!allowed.includes(k)))return fail(400);return v as Record<string,unknown>;};
const stamp=(v:unknown)=>new Date(v as string).toISOString();
interface Row {entry_id:string;name:string;revision_no:number;source_revision:string;checked_at:string;source_url:string;retired:boolean}
const summary=(r:Row)=>({id:r.entry_id,name:r.name,revisionNo:r.revision_no,sourceRevision:Number(r.source_revision),checkedAt:stamp(r.checked_at),sourceUrl:r.source_url,retired:r.retired});
const columns="r.entry_id,r.payload->>'name' AS name,r.revision_no,r.source_revision,r.checked_at,r.source_url,(r.payload->>'retired')::boolean AS retired";
export class AdminCatalogService {
 constructor(private readonly auth:AdminAuthService,private readonly key:Uint8Array,private readonly namespace:string){}
 #signature(scope:string,login:string,value:string){return createHmac('sha256',this.key).update(JSON.stringify(['catalog-read-v1',this.namespace,scope,login,value])).digest('hex');}
 #cursor(scope:string,login:string,value:string){return value+'.'+this.#signature(scope,login,value);}
 #after(raw:unknown,scope:string,login:string){
  if(raw===undefined)return null;if(typeof raw!=='string'||raw.length>180)return fail(400);
  const [value,signature,...rest]=raw.split('.');if(!value||rest.length||!/^[a-f0-9]{64}$/.test(signature??''))return fail(400);
  if(!timingSafeEqual(Buffer.from(signature!),Buffer.from(this.#signature(scope,login,value))))return fail(400);return value;
 }
 #run<T>(cookie:string|undefined,expected:unknown,operation:(tx:DatabaseSqlClient,login:string)=>Promise<T>){
  return this.auth.withPermission(this.auth.readCookie(cookie),'READ_CATALOG',[],async(tx,permit)=>{
   if(typeof expected!=='string'||!/^[a-z0-9][a-z0-9_.-]{2,47}$/.test(expected))return fail(400);
   const rows=await tx.query('SELECT login_name FROM admin_accounts WHERE id=$1',[permit.adminId]);if((rows.rows[0] as {login_name:string}).login_name!==expected)return fail(412);
   return operation(tx,expected);
  });
 }
 list(cookie:string|undefined,expected:unknown,value:unknown){return this.#run(cookie,expected,async(tx,login)=>{
  const query=object(value,['q','cursor']);if(query.q!==undefined&&(typeof query.q!=='string'||[...query.q].length>80||/[\x00-\x1f\x7f]/.test(query.q)))return fail(400);
  const q=String(query.q??'').trim(),raw=this.#after(query.cursor,'list:'+q,login);let after:string|null=null;try{after=raw===null?null:decodeObjectId(raw);}catch{return fail(400);}
  const literal='%'+q.replace(/[\\%_]/g,'\\$&')+'%';
  const found=await tx.query(`SELECT ${columns} FROM catalog_entries e JOIN LATERAL (SELECT * FROM catalog_revisions r WHERE r.entry_id=e.id ORDER BY revision_no DESC LIMIT 1) r ON true
   WHERE ($1::uuid IS NULL OR e.id>$1) AND ($2='' OR r.payload->>'name' ILIKE $3 ESCAPE '\\' OR e.id::text=$2 OR EXISTS(SELECT 1 FROM catalog_aliases a WHERE a.entry_id=e.id AND a.alias=$2)) ORDER BY e.id LIMIT 21`,[after,q,literal]);
  const rows=found.rows as Row[],items=rows.slice(0,20).map(summary),hasMore=rows.length>20;
  return decodeCatalogCandidatePage({items,hasMore,nextCursor:hasMore?this.#cursor('list:'+q,login,items.at(-1)!.id):null});
 });}
 history(cookie:string|undefined,expected:unknown,id:unknown,value:unknown){return this.#run(cookie,expected,async(tx,login)=>{
  let entryId:string;try{entryId=decodeObjectId(id);}catch{return fail(404);}const query=object(value,['cursor']),raw=this.#after(query.cursor,'history:'+entryId,login);
  if(raw!==null&&(!/^[1-9][0-9]{0,9}$/.test(raw)||Number(raw)>2147483646))return fail(400);
  const exists=await tx.query('SELECT id FROM catalog_entries WHERE id=$1',[entryId]);if(!exists.rows.length)return fail(404);
  const found=await tx.query(`SELECT ${columns} FROM catalog_revisions r WHERE entry_id=$1 AND ($2::int IS NULL OR revision_no<$2) ORDER BY revision_no DESC LIMIT 21`,[entryId,raw===null?null:Number(raw)]),rows=found.rows as Row[],items=rows.slice(0,20).map(summary),hasMore=rows.length>20;
  return decodeCatalogCandidatePage({items,hasMore,nextCursor:hasMore?this.#cursor('history:'+entryId,login,String(items.at(-1)!.revisionNo)):null});
 });}
 detail(cookie:string|undefined,expected:unknown,id:unknown,value:unknown){return this.#run(cookie,expected,async tx=>{
  let entryId:string;try{entryId=decodeObjectId(id);}catch{return fail(404);}const query=object(value,['revision']);let revision:number|undefined;
  if(query.revision!==undefined){if(typeof query.revision!=='string'||!/^[1-9][0-9]{0,9}$/.test(query.revision)||Number(query.revision)>2147483646)return fail(400);revision=Number(query.revision);}
  const current=await readCatalogEntry(tx,entryId);if(!current)return fail(404);const item=revision===undefined||revision===current.revisionNo?current:await readCatalogEntry(tx,entryId,revision);if(!item)return fail(404);
  const aliases=await tx.query('SELECT alias FROM catalog_aliases WHERE entry_id=$1 ORDER BY alias',[entryId]);
  const last=await tx.query("SELECT max(checked_at) AS stamp FROM catalog_imports WHERE snapshot @> jsonb_build_object('entries',jsonb_build_array(jsonb_build_object('pageId',$1::bigint)))",[item.sourcePageId]);
  const p=item.payload,media:unknown[]=[];
  const add=(image:unknown,label:string)=>{if(!image)return;const i=image as {url:string;sha256:string;width:number;height:number};media.push({label,sourceUrl:i.url,sha256:i.sha256,width:i.width,height:i.height});};
  add(p.thumbnail,'图鉴缩略图');add(p.portrait,'立绘');
  const skills=p.skills as {category:string;name:string;description:string;energy:string|null;attribute:string|null;power:string|null;image:unknown}[]|undefined;
  for(const s of skills??[])add(s.image,'技能 · '+s.name);
  const evolutions=p.evolutions as {nextLevel:number|null;image:{url:string}}[]|undefined;for(const [n,e] of (evolutions??[]).entries())add(e.image,'进化原图 · '+(n+1));
  return decodeCatalogCandidateDetail({entry:{id:entryId,name:p.name,revisionNo:item.revisionNo,sourceRevision:item.sourceRevision,checkedAt:item.checkedAt,sourceUrl:item.sourceUrl,retired:p.retired},revisionId:item.revisionId,currentRevisionNo:current.revisionNo,sourcePageId:item.sourcePageId,sourceUpdatedAt:item.sourceUpdatedAt,lastSeenAt:stamp((last.rows[0] as {stamp:string}).stamp),aliases:aliases.rows.map(v=>(v as {alias:string}).alias),status:'IMPORTED',
   fields:{attributes:p.attributes,stage:p.stage,category:p.type,acquisition:p.acquisition,stats:p.stats??null,jobs:p.jobs??null,matchups:p.matchups??null,skills:skills?skills.map(({category,name,description,energy,attribute,power})=>({category,name,description,energy,attribute,power})):null,evolutions:evolutions?evolutions.map(e=>({nextLevel:e.nextLevel,sourceUrl:e.image.url})):null},media});
 });}
}
