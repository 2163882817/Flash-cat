import {Controller,Get,HttpException,Inject,Module,Param,Query} from '@nestjs/common';
import {createHmac,randomBytes,timingSafeEqual} from 'node:crypto';
import type {DynamicModule} from '@nestjs/common';
import type {DatabaseSqlClient} from '@lumi/database';
import {decodePublicCatalogEntry,decodePublicCatalogQuery,decodePublicCatalogPage,decodeObjectId,decodeCatalogHistoryCursor,decodePublicCatalogHistory,decodePublicCatalogRevision} from '@lumi/contracts';
import type {PublicCatalogQuery} from '@lumi/contracts';
interface Row {id:string;publication_id:string;version:number;base_revision_no:number;payload:unknown;evidence_url:string;source_url:string;checked_at:string;created_at:string}
const columns='e.id,p.id AS publication_id,s.version,s.base_revision_no,s.payload,s.evidence_url,r.source_url,r.checked_at,p.created_at';
import {publicCatalogFrom as joins} from '@lumi/server-domain/public-visibility';
export {joins as publicCatalogFrom};
// The current pointer is the sole public root. Only its same-entry predecessors are public history.
const chain=`WITH RECURSIVE chain AS (
 SELECT p.*,e.published_publication_id AS head FROM catalog_entries e JOIN catalog_publications p ON p.entry_id=e.id AND p.id=e.published_publication_id WHERE e.id=$1
 UNION ALL SELECT previous.*,chain.head FROM chain JOIN catalog_publications previous ON previous.entry_id=chain.entry_id AND previous.id=chain.previous_publication_id
 )`;
const historyJoins=`FROM chain p JOIN catalog_entries e ON e.id=p.entry_id JOIN catalog_edit_submissions s ON s.id=p.submission_id AND s.entry_id=e.id JOIN catalog_revisions r ON r.entry_id=e.id AND r.revision_no=s.base_revision_no`;
const dto=(r:Row)=>decodePublicCatalogEntry({id:r.id,publicationId:r.publication_id,version:r.version,baseRevisionNo:r.base_revision_no,fields:r.payload,sourceUrl:r.source_url,evidenceUrl:r.evidence_url,sourceCheckedAt:new Date(r.checked_at).toISOString(),publishedAt:new Date(r.created_at).toISOString()});
const invalid=():never=>{throw new HttpException('资料筛选或分页已变化，请重新浏览',400);};
export class PublicCatalogService {
 constructor(private readonly db:DatabaseSqlClient,private readonly key:Uint8Array=randomBytes(32),private readonly namespace='catalog'){}
 #signature(input:PublicCatalogQuery,id:string){return createHmac('sha256',this.key).update(JSON.stringify(['public-catalog-v1',this.namespace,input.q,input.attribute,input.stage,input.gameVersion,id])).digest('hex');}
 #historySignature(entryId:string,head:string,before:number){return createHmac('sha256',this.key).update(JSON.stringify(['catalog-history-v1',this.namespace,entryId,head,before])).digest('hex');}
 async history(id:string,query:Record<string,unknown>={}){
  if(Object.keys(query).some(k=>k!=='cursor'))return invalid();
  let cursor:ReturnType<typeof decodeCatalogHistoryCursor>|undefined;if(query.cursor!==undefined){try{cursor=decodeCatalogHistoryCursor(query.cursor);}catch{return invalid();}}
  const current=await this.read(id);let before:number|null=null;
  if(cursor){if(cursor.head!==current.publicationId||!timingSafeEqual(Buffer.from(cursor.signature),Buffer.from(this.#historySignature(current.id,cursor.head,cursor.before))))return invalid();before=cursor.before;}
  const result=await this.db.query(`${chain}, page AS (SELECT ${columns} ${historyJoins} WHERE ($2::int IS NULL OR s.version<$2) ORDER BY s.version DESC LIMIT 21)
   SELECT (SELECT head FROM chain LIMIT 1) AS head,COALESCE((SELECT jsonb_agg(to_jsonb(page) ORDER BY version DESC) FROM page),'[]') AS items`,[current.id,before]);
  const batch=result.rows[0] as {head:string|null;items:Row[]},head=batch.head;if(!head)throw new HttpException('资料暂未发布',404);const rows=batch.items;
  // A publication between the initial lookup and this statement invalidates an old continuation.
  if(query.cursor&&head!==current.publicationId)return invalid();
  const items=rows.slice(0,20).map(dto),hasMore=rows.length>20,last=items.at(-1)?.version;
  return decodePublicCatalogHistory({entryId:current.id,currentPublicationId:head,items,hasMore,nextCursor:hasMore&&last?head+'.'+last+'.'+this.#historySignature(current.id,head,last):null});
 }
 async revision(id:string,publication:unknown,query:Record<string,unknown>={}){
  if(Object.keys(query).length)return invalid();let publicationId:string;try{publicationId=decodeObjectId(publication);}catch{throw new HttpException('历史版本暂时无法查看',404);}
  const current=await this.read(id),result=await this.db.query(`${chain} SELECT ${columns},p.head ${historyJoins} WHERE p.id=$2 LIMIT 1`,[current.id,publicationId]);
  if(!result.rows.length)throw new HttpException('历史版本暂时无法查看',404);const row=result.rows[0] as Row&{head:string};return decodePublicCatalogRevision({entry:dto(row),currentPublicationId:row.head});
 }
 async list(query:Record<string,unknown>={}){
  let input:PublicCatalogQuery;try{input=decodePublicCatalogQuery(query);}catch{return invalid();}
  let after:string|null=null;if(input.cursor){const [id,signature]=input.cursor.split('.');if(!timingSafeEqual(Buffer.from(signature!),Buffer.from(this.#signature(input,id!))))return invalid();after=id!;}
  const literal='%'+input.q.replace(/[\\%_]/g,'\\$&')+'%';
  const result=await this.db.query(`SELECT ${columns} ${joins} WHERE ($1::uuid IS NULL OR e.id>$1)
   AND ($2='' OR s.payload->>'name' ILIKE $3 ESCAPE '\\' OR s.payload->>'acquisition' ILIKE $3 ESCAPE '\\'
    OR e.id::text=$2 OR EXISTS(SELECT 1 FROM catalog_aliases a WHERE a.entry_id=e.id AND a.alias=lower($2)))
   AND ($4='' OR s.payload->'attributes' ? $4) AND ($5::int IS NULL OR (s.payload->>'stage')::int=$5)
   AND ($6='' OR s.payload->>'gameVersion'=$6) ORDER BY e.id LIMIT 21`,[after,input.q,literal,input.attribute,input.stage||null,input.gameVersion]);
  // Options come only from published fields; imported and unapproved values never become filters.
  const facets=await this.db.query(`WITH published AS (SELECT s.payload ${joins}) SELECT
   (SELECT COALESCE(jsonb_agg(value),'[]') FROM (SELECT DISTINCT jsonb_array_elements_text(payload->'attributes') AS value FROM published ORDER BY value LIMIT 100) a) AS attributes,
   (SELECT COALESCE(jsonb_agg(value),'[]') FROM (SELECT DISTINCT (payload->>'stage')::int AS value FROM published WHERE payload->>'stage' IS NOT NULL ORDER BY value) b) AS stages,
   (SELECT COALESCE(jsonb_agg(value),'[]') FROM (SELECT DISTINCT payload->>'gameVersion' AS value FROM published WHERE payload->>'gameVersion' IS NOT NULL ORDER BY value LIMIT 100) c) AS "gameVersions"`,[]);
  const items=(result.rows as Row[]).slice(0,20).map(dto),hasMore=result.rows.length>20,last=items.at(-1)?.id;
  return decodePublicCatalogPage({items,hasMore,nextCursor:hasMore&&last?last+'.'+this.#signature(input,last):null,facets:facets.rows[0]});
 }
 async read(id:string,query:Record<string,unknown>={}){
  if(Object.keys(query).length)throw new HttpException('资料查询条件无效',400);
  if(!/^[a-z0-9][a-z0-9_-]{0,63}$/.test(id))throw new HttpException('资料暂未发布',404);
  const result=await this.db.query(`SELECT ${columns} ${joins}
   WHERE e.id::text=$1 OR EXISTS(SELECT 1 FROM catalog_aliases a WHERE a.entry_id=e.id AND a.alias=$1) LIMIT 1`,[id]);
  if(!result.rows.length)throw new HttpException('资料暂未发布',404);
  return dto(result.rows[0] as Row);
 }
}
@Controller('catalog')class PublicCatalogController {
 constructor(@Inject(PublicCatalogService)private readonly service:PublicCatalogService){}
 @Get()list(@Query()q:Record<string,unknown>){return this.service.list(q);}
 @Get(':id/revisions')history(@Param('id')id:string,@Query()q:Record<string,unknown>){return this.service.history(id,q);}
 @Get(':id/revisions/:publicationId')revision(@Param('id')id:string,@Param('publicationId')publicationId:string,@Query()q:Record<string,unknown>){return this.service.revision(id,publicationId,q);}
 @Get(':id')read(@Param('id')id:string,@Query()q:Record<string,unknown>){return this.service.read(id,q);}
}
@Module({})export class PublicCatalogModule {static configure(service?:PublicCatalogService):DynamicModule{return {module:PublicCatalogModule,controllers:service?[PublicCatalogController]:[],providers:service?[{provide:PublicCatalogService,useValue:service}]:[]};}}
