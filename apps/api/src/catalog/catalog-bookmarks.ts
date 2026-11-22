import {Body,Controller,Get,HttpCode,HttpException,Inject,Module,Param,Post,Query,Req} from '@nestjs/common';
import type {DynamicModule} from '@nestjs/common';
import type {FastifyRequest} from 'fastify';
import {createHash,createHmac,timingSafeEqual} from 'node:crypto';
import {decodeCatalogBookmarkInput,decodeCatalogBookmarkState,decodeCatalogBookmarkPage,decodeIdempotencyKey,decodeObjectId} from '@lumi/contracts';
import type {PublicCatalogEntry} from '@lumi/contracts';
import type {DatabaseSqlClient} from '@lumi/database';
import type {AuthDatabase} from '../identity/auth-types.js';
import type {EmailAuthService} from '../identity/email-auth.js';

const fail=(status:number):never=>{throw new HttpException('资料收藏尚未完成，请重新核对',status);};
export class CatalogBookmarkService {
 constructor(private readonly db:AuthDatabase,private readonly auth:EmailAuthService,private readonly key:Uint8Array,private readonly namespace:string){if(key.byteLength!==32)throw Error('资料收藏游标配置无效');}
 guard(origin:unknown,csrf:unknown,cookie:string|undefined){this.auth.authorize(origin,csrf,cookie);}
 #id(value:unknown){try{return decodeObjectId(value);}catch{return fail(404);}}
 async #actor<T>(cookie:string|undefined,expected:unknown,run:(tx:DatabaseSqlClient,owner:string)=>Promise<T>){
  const raw=this.auth.readCookie(cookie,'lumi_session'),initial=await this.auth.session(raw);if(!initial)return fail(401);
  let owner:string;try{owner=decodeObjectId(expected);}catch{return fail(400);}if(initial.id!==owner)return fail(412);
  return this.db.transaction(async tx=>{await tx.query('SELECT id FROM users WHERE id=$1 FOR UPDATE',[owner]);const current=await this.auth.session(raw,tx,true);if(!current)return fail(401);if(current.id!==owner)return fail(412);return run(tx,owner);});
 }
 async #lockEntry(tx:DatabaseSqlClient,id:string){const row=await tx.query('SELECT published_publication_id FROM catalog_entries WHERE id=$1 FOR UPDATE',[id]);return !!(row.rows[0] as {published_publication_id:string|null}|undefined)?.published_publication_id;}
 async #state(tx:DatabaseSqlClient,owner:string,id:string,available:boolean){
  const found=await tx.query('SELECT saved,version FROM catalog_bookmarks WHERE owner_id=$1 AND entry_id=$2',[owner,id]),row=found.rows[0] as {saved:boolean;version:number}|undefined;
  if(!row&&!available)return fail(404);return decodeCatalogBookmarkState({entryId:id,saved:row?.saved??false,version:row?.version??0,available});
 }
 read(cookie:string|undefined,expected:unknown,id:unknown,query:Record<string,unknown>={}){return this.#actor(cookie,expected,async(tx,owner)=>{
  if(Object.keys(query).length)return fail(400);const entryId=this.#id(id);return this.#state(tx,owner,entryId,await this.#lockEntry(tx,entryId));
 });}
 change(cookie:string|undefined,expected:unknown,id:unknown,body:unknown,rawKey:unknown,query:Record<string,unknown>={}){return this.#actor(cookie,expected,async(tx,owner)=>{
  if(Object.keys(query).length)return fail(400);const entryId=this.#id(id);
  let input:ReturnType<typeof decodeCatalogBookmarkInput>,key:string;try{input=decodeCatalogBookmarkInput(body);key=decodeIdempotencyKey(rawKey);}catch{return fail(400);}
  const available=await this.#lockEntry(tx,entryId),state=await this.#state(tx,owner,entryId,available),hash=createHash('sha256').update(JSON.stringify([entryId,input])).digest('hex');
  await tx.query('DELETE FROM catalog_bookmark_keys WHERE owner_id=$1 AND expires_at<=clock_timestamp()',[owner]);
  const prior=await tx.query('SELECT request_hash FROM catalog_bookmark_keys WHERE owner_id=$1 AND key=$2',[owner,key]);
  if(prior.rows.length){if((prior.rows[0] as {request_hash:string}).request_hash!==hash)return fail(409);return state;}
  if(input.saved&&!available||!input.saved&&!state.version)return fail(404);
  if(state.version!==input.expectedVersion)return fail(409);
  const count=await tx.query("SELECT count(*)::int AS count FROM catalog_bookmark_keys WHERE owner_id=$1 AND created_at>clock_timestamp()-interval '1 hour'",[owner]);if(Number((count.rows[0] as {count:number}).count)>=60)return fail(429);
  if(!state.version){await tx.query('INSERT INTO catalog_bookmarks(entry_id,owner_id,saved,version) VALUES($1,$2,true,1)',[entryId,owner]);}
  else if(state.saved!==input.saved){await tx.query(`UPDATE catalog_bookmarks SET saved=$3,version=version+1,
   sequence=CASE WHEN $3 THEN nextval('catalog_bookmarks_sequence_seq') ELSE sequence END,
   saved_at=CASE WHEN $3 THEN greatest(clock_timestamp(),saved_at) ELSE saved_at END WHERE entry_id=$1 AND owner_id=$2`,[entryId,owner,input.saved]);}
  await tx.query("INSERT INTO catalog_bookmark_keys(owner_id,key,entry_id,request_hash,created_at,expires_at) VALUES($1,$2,$3,$4,statement_timestamp(),statement_timestamp()+interval '24 hours')",[owner,key,entryId,hash]);
  return this.#state(tx,owner,entryId,available);
 });}
 #sign(owner:string,sequence:string){return createHmac('sha256',this.key).update(JSON.stringify(['catalog-bookmarks-v1',this.namespace,owner,sequence])).digest('hex');}
 list(cookie:string|undefined,expected:unknown,query:Record<string,unknown>={}){return this.#actor(cookie,expected,async(tx,owner)=>{
  if(Object.keys(query).some(key=>key!=='cursor'))return fail(400);let after:string|null=null;
  if(query.cursor!==undefined){if(typeof query.cursor!=='string'||query.cursor.length>100)return fail(400);const match=/^([1-9][0-9]{0,18})\.([a-f0-9]{64})$/.exec(query.cursor);if(!match||BigInt(match[1]!)>9223372036854775807n||!timingSafeEqual(Buffer.from(match[2]!),Buffer.from(this.#sign(owner,match[1]!))))return fail(400);after=match[1]!;}
  const found=await tx.query(`WITH page AS (SELECT * FROM catalog_bookmarks WHERE owner_id=$1 AND saved AND ($2::bigint IS NULL OR sequence<$2::bigint) ORDER BY sequence DESC LIMIT 21)
   SELECT page.entry_id,page.version,page.sequence::text,page.saved_at,
    CASE WHEN p.id IS NULL THEN NULL ELSE jsonb_build_object('id',e.id,'publicationId',p.id,'version',s.version,'baseRevisionNo',s.base_revision_no,'fields',s.payload,'sourceUrl',r.source_url,'evidenceUrl',s.evidence_url,'sourceCheckedAt',r.checked_at,'publishedAt',p.created_at) END AS entry
   FROM page JOIN catalog_entries e ON e.id=page.entry_id LEFT JOIN catalog_publications p ON p.id=e.published_publication_id AND p.entry_id=e.id
   LEFT JOIN catalog_edit_submissions s ON s.id=p.submission_id LEFT JOIN catalog_revisions r ON r.entry_id=e.id AND r.revision_no=s.base_revision_no ORDER BY page.sequence DESC`,[owner,after]);
  const rows=found.rows as {entry_id:string;version:number;sequence:string;saved_at:string;entry:PublicCatalogEntry|null}[],hasMore=rows.length>20,last=rows.slice(0,20).at(-1);
  return decodeCatalogBookmarkPage({items:rows.slice(0,20).map(row=>({entryId:row.entry_id,version:row.version,savedAt:new Date(row.saved_at).toISOString(),entry:row.entry?{...row.entry,sourceCheckedAt:new Date(row.entry.sourceCheckedAt).toISOString(),publishedAt:new Date(row.entry.publishedAt).toISOString()}:null})),hasMore,nextCursor:hasMore&&last?last.sequence+'.'+this.#sign(owner,last.sequence):null});
 });}
}
@Controller()class CatalogBookmarkController {
 constructor(@Inject(CatalogBookmarkService)private readonly service:CatalogBookmarkService){}
 @Get('me/catalog-bookmarks')list(@Req()r:FastifyRequest,@Query()q:Record<string,unknown>){return this.service.list(r.headers.cookie,r.headers['x-expected-account'],q);}
 @Get('me/catalog/:id/bookmark')read(@Req()r:FastifyRequest,@Param('id')id:string,@Query()q:Record<string,unknown>){return this.service.read(r.headers.cookie,r.headers['x-expected-account'],id,q);}
 @Post('me/catalog/:id/bookmark')@HttpCode(200)change(@Req()r:FastifyRequest,@Param('id')id:string,@Body()body:unknown,@Query()q:Record<string,unknown>){this.service.guard(r.headers.origin,r.headers['x-csrf-token'],r.headers.cookie);return this.service.change(r.headers.cookie,r.headers['x-expected-account'],id,body,r.headers['idempotency-key'],q);}
}
@Module({})export class CatalogBookmarkModule {static configure(service?:CatalogBookmarkService):DynamicModule{return {module:CatalogBookmarkModule,controllers:service?[CatalogBookmarkController]:[],providers:service?[{provide:CatalogBookmarkService,useValue:service}]:[]};}}
