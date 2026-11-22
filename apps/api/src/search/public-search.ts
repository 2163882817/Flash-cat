import {Controller,Get,HttpException,Inject,Module,Query} from '@nestjs/common';
import type {DynamicModule} from '@nestjs/common';
import {createHmac,timingSafeEqual} from 'node:crypto';
import {decodeObjectId,decodePublicSearchQuery,decodePublicSearchPage,decodePublicSearchItem} from '@lumi/contracts';
import type {PublicSearchQuery,PublicSearchItem} from '@lumi/contracts';
import type {DatabaseSqlClient} from '@lumi/database';
import {PublicQuestionService,publicQuestionFrom} from '../questions/public-question.service.js';
import {PublicCatalogService,publicCatalogFrom} from '../catalog/public-catalog.js';
import type {SearchSource,SearchCandidate} from './search-source.js';
import {publicLineupRoots, currentPublicLineup} from '@lumi/server-domain/public-visibility';

interface Cursor {v:1;mode:'basic'|'indexed';anchor:string|number;expires:number;source:string}
const invalid=():never=>{throw new HttpException('搜索条件或分页已变化，请从第一页重新搜索',400);};
const changed=():never=>{throw new HttpException('全文搜索暂不可用，请刷新结果以使用基础搜索',409);};
const snippet=(value:string|null)=>Array.from(value??'').slice(0,160).join('');
type SearchRow={id:string;revision:string;generation:number;title:string;version:string|null;published_at:string;excerpt:string|null};
const lineupColumns=`l.id,head.id::text AS revision,head.payload->>'title' AS title,
 head.payload->>'gameVersion' AS version,head.published_at,head.payload->>'strategy' AS excerpt`;
const lineupFilters=`AND ($2::text IS NULL OR head.payload->>'gameVersion'=$2)
 AND ($3::text IS NULL OR head.payload->>'gameplayId'=$3)`;
const toItem=(row:SearchRow,type:PublicSearchQuery['type'])=>decodePublicSearchItem({
 id:row.id,title:row.title,version:row.version,publishedAt:new Date(row.published_at).toISOString(),excerpt:snippet(row.excerpt),
},type);
export class PublicSearchService {
 constructor(private readonly db:Pick<DatabaseSqlClient,'query'>,private readonly posts:PublicQuestionService,private readonly catalog:PublicCatalogService,private readonly key:Uint8Array,private readonly namespace:string,private readonly source?:SearchSource){if(key.byteLength!==32)throw Error('SEARCH_CURSOR_CONFIGURATION_INVALID');}
 #sign(payload:string,input:PublicSearchQuery){return createHmac('sha256',this.key).update(JSON.stringify(['public-search-v1',this.namespace,input.q,input.type,payload,...(input.version||input.gameplay?['filters',input.version??null,input.gameplay??null]:[])])).digest('hex');}
 #cursor(value:unknown,input:PublicSearchQuery):Cursor|undefined{
  if(value===undefined)return undefined;if(typeof value!=='string'||value.length>2048)return invalid();
  const [payload,signature,...extra]=value.split('.');if(extra.length||!payload||!signature||!/^[A-Za-z0-9_-]+$/.test(payload)||!/^[a-f0-9]{64}$/.test(signature)||!timingSafeEqual(Buffer.from(signature,'hex'),Buffer.from(this.#sign(payload,input),'hex')))return invalid();
  try{const cursor=JSON.parse(Buffer.from(payload,'base64url').toString('utf8')) as Cursor;
   if(Buffer.from(JSON.stringify(cursor)).toString('base64url')!==payload||Object.keys(cursor).length!==5||cursor.v!==1||!Number.isSafeInteger(cursor.expires)||cursor.expires<Date.now()||cursor.expires>Date.now()+300000||!['basic','indexed'].includes(cursor.mode))return invalid();
   if(cursor.mode==='basic'&&(typeof cursor.anchor!=='string'||!cursor.anchor||cursor.source!=='basic')||cursor.mode==='indexed'&&(!Number.isSafeInteger(cursor.anchor)||Number(cursor.anchor)<1||Number(cursor.anchor)>=1000||cursor.source!==this.source?.identity))return invalid();
   return cursor;
  }catch{return invalid();}
 }
 #encode(cursor:Cursor,input:PublicSearchQuery){const payload=Buffer.from(JSON.stringify(cursor)).toString('base64url');return payload+'.'+this.#sign(payload,input);}
 #basicPage(input:PublicSearchQuery,items:PublicSearchItem[],next:string|null,cursor?:Cursor){
  return decodePublicSearchPage({q:input.q,type:input.type,...input.version?{version:input.version}:{},...input.gameplay?{gameplay:input.gameplay}:{},
   mode:'basic',notice:'FULLTEXT_UNAVAILABLE',items,hasMore:next!==null,
   nextCursor:next?this.#encode({v:1,mode:'basic',anchor:next,expires:cursor?.expires??Date.now()+300000,source:'basic'},input):null});
 }
 async #basic(input:PublicSearchQuery,cursor?:Cursor){
  if(input.type==='lineups'){
   const found=await this.db.query(`SELECT ${lineupColumns} ${publicLineupRoots} ${currentPublicLineup}
    WHERE strpos(lower(head.payload->>'title'),lower($1))>0 ${lineupFilters}
    AND ($4::uuid IS NULL OR l.id>$4) ORDER BY l.id LIMIT 21`,
   [input.q,input.version??null,input.gameplay??null,cursor?.anchor??null]);
   const items=(found.rows as SearchRow[]).slice(0,20).map(row=>toItem(row,input.type));
   return this.#basicPage(input,items,found.rows.length>20?items.at(-1)!.id:null,cursor);
  }
  const page=input.type==='posts'?await this.posts.list({sort:'latest',q:input.q,...input.version?{version:input.version}:{},...input.gameplay?{gameplay:input.gameplay}:{},...cursor?{cursor:cursor.anchor}:{}}):await this.catalog.list({q:input.q,...input.version?{gameVersion:input.version}:{},...cursor?{cursor:cursor.anchor}:{}});
  const items=input.type==='posts'?(page.items as Awaited<ReturnType<PublicQuestionService['list']>>['items']).map(row=>({id:row.id,title:row.title,version:row.version,publishedAt:row.publishedAt,excerpt:snippet(row.excerpt??null)})):(page.items as Awaited<ReturnType<PublicCatalogService['list']>>['items']).map(row=>({id:row.id,title:row.fields.name,version:row.fields.gameVersion,publishedAt:row.publishedAt,excerpt:snippet(row.fields.acquisition)}));
  return this.#basicPage(input,items,page.nextCursor,cursor);
 }
 // A single batch statement shares the same public roots as the public reading APIs.
 // Index text, highlights, totals and private fields never participate in a response.
 async #visible(input:PublicSearchQuery,candidates:SearchCandidate[]){
  if(!candidates.length)return new Map<string,{revision:string;generation:number;item:PublicSearchItem}>();
  const ids=candidates.map(candidate=>decodeObjectId(candidate.id));
  const found=input.type==='lineups'?await this.db.query(`SELECT ${lineupColumns},idx.generation
    ${publicLineupRoots} ${currentPublicLineup}
    JOIN search_index_objects idx ON idx.kind='lineups' AND idx.target_id=l.id
    WHERE l.id=ANY($1::uuid[]) ${lineupFilters}`,[ids,input.version??null,input.gameplay??null]):
    input.type==='posts'?await this.db.query(`SELECT p.id,p.published_revision::text AS revision,(SELECT generation FROM search_index_objects WHERE kind='posts' AND target_id=p.id) AS generation,r.title,r.version_label AS version,pub.published_at,r.plain_text AS excerpt ${publicQuestionFrom} AND p.id=ANY($1::uuid[]) AND ($2::text IS NULL OR r.version_label=$2) AND ($3::text IS NULL OR r.template_data->>'gameplay'=$3)`,[ids,input.version??null,input.gameplay??null]):await this.db.query(`SELECT e.id,p.id::text AS revision,(SELECT generation FROM search_index_objects WHERE kind='catalog' AND target_id=e.id) AS generation,s.payload->>'name' AS title,s.payload->>'gameVersion' AS version,p.created_at AS published_at,s.payload->>'acquisition' AS excerpt ${publicCatalogFrom} WHERE e.id=ANY($1::uuid[]) AND ($2::text IS NULL OR s.payload->>'gameVersion'=$2)`,[ids,input.version??null]);
  const result=new Map<string,{revision:string;generation:number;item:PublicSearchItem}>();
  for(const row of found.rows as SearchRow[])result.set(row.id,{revision:row.revision,generation:row.generation,item:toItem(row,input.type)});
  return result;
 }
 async #candidates(input:PublicSearchQuery,offset:number,limit:number,deadline:number){
  const {type,q}=input,controller=new AbortController();let timer:ReturnType<typeof setTimeout>|undefined;
  const timeout=new Promise<never>((_,reject)=>{timer=setTimeout(()=>{controller.abort();reject(Error('SEARCH_SOURCE_TIMEOUT'));},Math.max(1,deadline-Date.now()));});
  try{const rows=await Promise.race([this.source!.search(type,q,offset,limit,controller.signal,{...input.version?{version:input.version}:{},...input.gameplay?{gameplay:input.gameplay}:{}}),timeout]);
   if(!Array.isArray(rows)||rows.length>limit)throw Error('SEARCH_SOURCE_INVALID');
   return rows.map(row=>{const id=decodeObjectId(row.id);if(typeof row.revision!=='string'||(type==='posts'?!/^[1-9][0-9]{0,9}$/.test(row.revision)||Number(row.revision)>2147483646:decodeObjectId(row.revision)!==row.revision)||row.generation!==undefined&&(!Number.isSafeInteger(row.generation)||row.generation<1||row.generation>2147483646))throw Error('SEARCH_SOURCE_INVALID');return {id,revision:row.revision,...row.generation===undefined?{}:{generation:row.generation}};});
  }finally{if(timer)clearTimeout(timer);}
 }
 async search(query:Record<string,unknown>){
  let input:PublicSearchQuery;try{input=decodePublicSearchQuery(query);}catch{return invalid();}
  const cursor=this.#cursor(input.cursor,input);
  if(cursor?.mode==='basic'||!this.source||this.source.supports?.(input.type)===false)return this.#basic(input,cursor);
  const items:PublicSearchItem[]=[],seen=new Set<string>(),deadline=Date.now()+2500;let offset=cursor?Number(cursor.anchor):0,scanned=0,filtered=false,hasMore=false;
  while(items.length<20&&scanned<250&&offset<1000){
   const limit=Math.min(50,250-scanned,1000-offset);let candidates:SearchCandidate[];
   try{candidates=await this.#candidates(input,offset,limit,deadline);}catch{if(cursor)return changed();return this.#basic(input);}
   // Database failures propagate; they are never relabelled as a successful fallback.
   const visible=await this.#visible(input,candidates),start=offset;
   for(const candidate of candidates){offset++;scanned++;const current=visible.get(candidate.id);
    if(seen.has(candidate.id)||!current||current.revision!==candidate.revision||
      (input.type==='lineups'||candidate.generation!==undefined)&&candidate.generation!==current.generation){filtered=true;continue;}seen.add(candidate.id);items.push(current.item);if(items.length===20)break;
   }
   hasMore=offset<1000&&(offset-start<candidates.length||candidates.length===limit);
   // A short source batch is exhausted unless the page stopped before its final candidate.
   if(items.length===20)break;
   if(candidates.length<limit){hasMore=false;break;}
  }
  const limited=scanned>=250||offset>=1000;
  // Only expose category-level freshness, including when missing new documents yield no candidates.
  const freshness=await this.db.query(`SELECT EXISTS(SELECT 1 FROM search_index_objects WHERE kind=$1 AND generation>applied_generation AND pending_since<clock_timestamp()-interval '60 seconds') AS delayed`,[input.type]);
  const indexDelayed=(freshness.rows[0] as {delayed:boolean}).delayed;
  return decodePublicSearchPage({q:input.q,type:input.type,...input.version?{version:input.version}:{},...input.gameplay?{gameplay:input.gameplay}:{},...indexDelayed?{indexDelayed:true}:{},mode:'indexed',notice:limited?'WINDOW_LIMIT':filtered?'INDEX_REFRESHING':null,items,hasMore,nextCursor:hasMore?this.#encode({v:1,mode:'indexed',anchor:offset,expires:cursor?.expires??Date.now()+300000,source:this.source.identity},input):null});
 }
}
@Controller('search')class PublicSearchController {constructor(@Inject(PublicSearchService)private readonly service:PublicSearchService){} @Get()search(@Query()query:Record<string,unknown>){return this.service.search(query);}}
@Module({})export class PublicSearchModule {static configure(service?:PublicSearchService):DynamicModule{return {module:PublicSearchModule,controllers:service?[PublicSearchController]:[],providers:service?[{provide:PublicSearchService,useValue:service}]:[]};}}
