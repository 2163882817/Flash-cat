import {Body,Controller,Get,HttpCode,HttpException,Inject,Module,Param,Post,Query,Req} from '@nestjs/common';
import type {DynamicModule} from '@nestjs/common';
import type {FastifyRequest} from 'fastify';
import {createHash,createHmac,timingSafeEqual} from 'node:crypto';
import {decodeCatalogCorrectionInput,decodeCatalogCorrectionReceipt,decodeCatalogCorrectionPage,decodeIdempotencyKey,decodeObjectId} from '@lumi/contracts';
import {decodeCatalogCorrectionFollowup,decodeCatalogCorrectionSupplementInput} from '@lumi/contracts';
import type {DatabaseSqlClient} from '@lumi/database';
import type {AuthDatabase} from '../identity/auth-types.js';
import type {EmailAuthService} from '../identity/email-auth.js';
const fail=(status:number):never=>{throw new HttpException('资料纠错暂未完成，请重新核对',status);};
interface Row {id:string;entry_id:string;publication_id:string;field:string;proposed_value:string;reason:string;evidence_url:string;created_at:string;state:string;public_result:string|null;version:number;updated_at:string;target_name:string;published_version:number}
const select="SELECT c.id,c.entry_id,c.publication_id,c.field,c.proposed_value,c.reason,c.evidence_url,c.created_at,k.state,k.public_result,k.version,k.updated_at,s.payload->>'name' AS target_name,s.version AS published_version FROM catalog_corrections c JOIN catalog_correction_cases k ON k.correction_id=c.id JOIN catalog_publications p ON p.id=c.publication_id AND p.entry_id=c.entry_id JOIN catalog_edit_submissions s ON s.id=p.submission_id WHERE c.owner_id=$1";
const dto=(r:Row)=>decodeCatalogCorrectionReceipt({id:r.id,entryId:r.entry_id,publicationId:r.publication_id,field:r.field,proposedValue:r.proposed_value,reason:r.reason,evidenceUrl:r.evidence_url,targetName:r.target_name,publishedVersion:r.published_version,state:r.state,result:r.public_result,version:r.version,createdAt:new Date(r.created_at).toISOString(),updatedAt:new Date(r.updated_at).toISOString()});
export class CatalogCorrectionService {
 constructor(private readonly db:AuthDatabase,private readonly auth:EmailAuthService,private readonly key:Uint8Array,private readonly namespace:string){}
 guard(origin:unknown,csrf:unknown,cookie:string|undefined){this.auth.authorize(origin,csrf,cookie);}
 async #actor<T>(cookie:string|undefined,expected:unknown,run:(tx:DatabaseSqlClient,owner:string)=>Promise<T>){
  const raw=this.auth.readCookie(cookie,'lumi_session'),initial=await this.auth.session(raw);if(!initial)return fail(401);
  let owner:string;try{owner=decodeObjectId(expected);}catch{return fail(400);}if(initial.id!==owner)return fail(412);
  return this.db.transaction(async tx=>{await tx.query('SELECT id FROM users WHERE id=$1 FOR UPDATE',[owner]);const current=await this.auth.session(raw,tx,true);if(!current)return fail(401);if(current.id!==owner)return fail(412);return run(tx,owner);});
 }
 #signature(owner:string,id:string){return createHmac('sha256',this.key).update(JSON.stringify(['catalog-corrections-v1',this.namespace,owner,id])).digest('hex');}
 async #receipt(tx:DatabaseSqlClient,owner:string,id:string){const rows=await tx.query(select+' AND c.id=$2',[owner,id]);if(!rows.rows.length)return fail(404);return dto(rows.rows[0] as Row);}
 submit(cookie:string|undefined,expected:unknown,body:unknown,rawKey:unknown){return this.#actor(cookie,expected,async(tx,owner)=>{
  let input:ReturnType<typeof decodeCatalogCorrectionInput>,key:string;try{input=decodeCatalogCorrectionInput(body);key=decodeIdempotencyKey(rawKey);}catch{return fail(400);}
  const hash=createHash('sha256').update(JSON.stringify(input)).digest('hex'),prior=await tx.query('SELECT correction_id,request_hash FROM catalog_correction_keys WHERE owner_id=$1 AND key=$2',[owner,key]);
  if(prior.rows.length){const old=prior.rows[0] as {correction_id:string;request_hash:string};if(old.request_hash!==hash)return fail(409);return this.#receipt(tx,owner,old.correction_id);}
  const mappings=await tx.query("SELECT count(*)::int AS count FROM catalog_correction_keys WHERE owner_id=$1 AND created_at>clock_timestamp()-interval '1 hour'",[owner]);if(Number((mappings.rows[0] as {count:number}).count)>=60)return fail(429);
  const same=await tx.query('SELECT id FROM catalog_corrections WHERE owner_id=$1 AND request_hash=$2',[owner,hash]);let id:string;
  if(same.rows.length)id=(same.rows[0] as {id:string}).id;
  else {
   const entry=await tx.query('SELECT published_publication_id FROM catalog_entries WHERE id=$1 FOR UPDATE',[input.entryId]);if(!entry.rows.length||!(entry.rows[0] as {published_publication_id:string|null}).published_publication_id)return fail(404);
   if((entry.rows[0] as {published_publication_id:string}).published_publication_id!==input.publicationId)return fail(409);
   const count=await tx.query("SELECT count(*)::int AS count FROM catalog_corrections WHERE owner_id=$1 AND created_at>clock_timestamp()-interval '1 hour'",[owner]);if(Number((count.rows[0] as {count:number}).count)>=10)return fail(429);
   const inserted=await tx.query('INSERT INTO catalog_corrections(owner_id,entry_id,publication_id,field,proposed_value,reason,evidence_url,request_hash) VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id',[owner,input.entryId,input.publicationId,input.field,input.proposedValue,input.reason,input.evidenceUrl,hash]);id=(inserted.rows[0] as {id:string}).id;
   await tx.query('INSERT INTO catalog_correction_cases(correction_id) VALUES($1)',[id]);
  }
  await tx.query('INSERT INTO catalog_correction_keys(owner_id,key,request_hash,correction_id) VALUES($1,$2,$3,$4)',[owner,key,hash,id]);return this.#receipt(tx,owner,id);
 });}
 list(cookie:string|undefined,expected:unknown,query:Record<string,unknown>={}){return this.#actor(cookie,expected,async(tx,owner)=>{
  if(Object.keys(query).some(k=>k!=='cursor'))return fail(400);let after:string|null=null;
  if(query.cursor!==undefined){if(typeof query.cursor!=='string'||query.cursor.length!==101)return fail(400);const [id,signature]=query.cursor.split('.');try{after=decodeObjectId(id);}catch{return fail(400);}if(!/^[a-f0-9]{64}$/.test(signature??'')||!timingSafeEqual(Buffer.from(signature!),Buffer.from(this.#signature(owner,after))))return fail(400);}
  const rows=await tx.query(select+' AND ($2::uuid IS NULL OR c.id>$2) ORDER BY c.id LIMIT 21',[owner,after]),items=(rows.rows as Row[]).slice(0,20).map(dto),hasMore=rows.rows.length>20,last=items.at(-1)?.id;
  return decodeCatalogCorrectionPage({items,hasMore,nextCursor:hasMore&&last?last+'.'+this.#signature(owner,last):null});
 });}
 read(cookie:string|undefined,expected:unknown,id:unknown,query:Record<string,unknown>={}){return this.#actor(cookie,expected,async(tx,owner)=>{if(Object.keys(query).length)return fail(400);let receiptId:string;try{receiptId=decodeObjectId(id);}catch{return fail(404);}return this.#receipt(tx,owner,receiptId);});}
 async #lockOwn(tx:DatabaseSqlClient,owner:string,id:unknown){
  let receiptId:string;try{receiptId=decodeObjectId(id);}catch{return fail(404);}
  const found=await tx.query('SELECT entry_id FROM catalog_corrections WHERE id=$1 AND owner_id=$2',[receiptId,owner]);if(!found.rows.length)return fail(404);
  await tx.query('SELECT id FROM catalog_entries WHERE id=$1 FOR UPDATE',[(found.rows[0] as {entry_id:string}).entry_id]);return receiptId;
 }
 async #followup(tx:DatabaseSqlClient,owner:string,id:string){
  const receipt=await this.#receipt(tx,owner,id),found=await tx.query('SELECT id,correction_id,expected_version,explanation,evidence_url,created_at FROM catalog_correction_supplements WHERE correction_id=$1 AND owner_id=$2',[id,owner]);
  const row=found.rows[0] as {id:string;correction_id:string;expected_version:number;explanation:string;evidence_url:string;created_at:string}|undefined;
  return decodeCatalogCorrectionFollowup({receipt,supplement:row?{id:row.id,correctionId:row.correction_id,expectedVersion:row.expected_version,explanation:row.explanation,evidenceUrl:row.evidence_url,createdAt:new Date(row.created_at).toISOString()}:null});
 }
 followup(cookie:string|undefined,expected:unknown,id:unknown,query:Record<string,unknown>={}){return this.#actor(cookie,expected,async(tx,owner)=>{
  if(Object.keys(query).length)return fail(400);return this.#followup(tx,owner,await this.#lockOwn(tx,owner,id));
 });}
 supplement(cookie:string|undefined,expected:unknown,id:unknown,body:unknown,query:Record<string,unknown>={}){return this.#actor(cookie,expected,async(tx,owner)=>{
  if(Object.keys(query).length)return fail(400);
  const receiptId=await this.#lockOwn(tx,owner,id);let input:ReturnType<typeof decodeCatalogCorrectionSupplementInput>;
  try{input=decodeCatalogCorrectionSupplementInput(body);}catch{return fail(400);}
  const hash=createHash('sha256').update(JSON.stringify(input)).digest('hex'),prior=await tx.query('SELECT request_hash FROM catalog_correction_supplements WHERE correction_id=$1',[receiptId]);
  if(prior.rows.length){if((prior.rows[0] as {request_hash:string}).request_hash!==hash)return fail(409);return this.#followup(tx,owner,receiptId);}
  const receipt=await this.#receipt(tx,owner,receiptId);if(receipt.state!=='NEEDS_INFO'||receipt.version!==input.expectedVersion)return fail(409);
  await tx.query('INSERT INTO catalog_correction_supplements(correction_id,owner_id,expected_version,explanation,evidence_url,request_hash) VALUES($1,$2,$3,$4,$5,$6)',[receiptId,owner,input.expectedVersion,input.explanation,input.evidenceUrl,hash]);
  return this.#followup(tx,owner,receiptId);
 });}
}
@Controller()class CatalogCorrectionController {
 constructor(@Inject(CatalogCorrectionService)private readonly service:CatalogCorrectionService){}
 @Post('catalog-corrections')@HttpCode(200)submit(@Req()r:FastifyRequest,@Body()body:unknown){this.service.guard(r.headers.origin,r.headers['x-csrf-token'],r.headers.cookie);return this.service.submit(r.headers.cookie,r.headers['x-expected-account'],body,r.headers['idempotency-key']);}
 @Get('me/catalog-corrections')list(@Req()r:FastifyRequest,@Query()q:Record<string,unknown>){return this.service.list(r.headers.cookie,r.headers['x-expected-account'],q);}
 @Get('me/catalog-corrections/:id')read(@Req()r:FastifyRequest,@Param('id')id:string,@Query()q:Record<string,unknown>){return this.service.read(r.headers.cookie,r.headers['x-expected-account'],id,q);}
 @Get('me/catalog-corrections/:id/supplement')followup(@Req()r:FastifyRequest,@Param('id')id:string,@Query()q:Record<string,unknown>){return this.service.followup(r.headers.cookie,r.headers['x-expected-account'],id,q);}
 @Post('me/catalog-corrections/:id/supplement')@HttpCode(200)supplement(@Req()r:FastifyRequest,@Param('id')id:string,@Body()body:unknown,@Query()q:Record<string,unknown>){this.service.guard(r.headers.origin,r.headers['x-csrf-token'],r.headers.cookie);return this.service.supplement(r.headers.cookie,r.headers['x-expected-account'],id,body,q);}
}
@Module({})export class CatalogCorrectionModule {static configure(service?:CatalogCorrectionService):DynamicModule{return {module:CatalogCorrectionModule,controllers:service?[CatalogCorrectionController]:[],providers:service?[{provide:CatalogCorrectionService,useValue:service}]:[]};}}
