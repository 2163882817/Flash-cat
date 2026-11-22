import {HttpException} from '@nestjs/common';
import {createHash,createHmac,timingSafeEqual} from 'node:crypto';
import {decodeAdminCatalogCorrection,decodeAdminCatalogCorrectionPage,decodeCatalogCorrectionDecisionInput,decodeObjectId,CATALOG_CORRECTION_STATES} from '@lumi/contracts';
import type {CatalogCorrectionReceipt,CatalogEditFields,PublicCatalogEntry,CatalogCorrectionDecision,CatalogCorrectionSupplement} from '@lumi/contracts';
import type {DatabaseSqlClient} from '@lumi/database';
import {audit} from './admin-service.js';
import type {AdminAuthService} from './admin-service.js';

const fail=(status:number):never=>{throw new HttpException('纠错处理尚未完成，请重新核对',status);};
interface Row {id:string;owner_id:string;entry_id:string;publication_id:string;field:CatalogCorrectionReceipt['field'];proposed_value:string;reason:string;evidence_url:string;created_at:string;state:CatalogCorrectionReceipt['state'];public_result:string|null;version:number;updated_at:string;target_fields:CatalogEditFields;published_version:number;current_publication:PublicCatalogEntry|null;decisions:CatalogCorrectionDecision[];supplement:CatalogCorrectionSupplement|null}
const select=`SELECT c.*,k.state,k.public_result,k.version,k.updated_at,s.payload AS target_fields,s.version AS published_version,
 (SELECT jsonb_build_object('id',extra.id,'correctionId',extra.correction_id,'expectedVersion',extra.expected_version,'explanation',extra.explanation,'evidenceUrl',extra.evidence_url,'createdAt',extra.created_at) FROM catalog_correction_supplements extra WHERE extra.correction_id=c.id) AS supplement,
 CASE WHEN cp.id IS NULL THEN NULL ELSE jsonb_build_object('id',c.entry_id,'publicationId',cp.id,'version',cs.version,'baseRevisionNo',cs.base_revision_no,'fields',cs.payload,'sourceUrl',r.source_url,'evidenceUrl',cs.evidence_url,'sourceCheckedAt',r.checked_at,'publishedAt',cp.created_at) END AS current_publication,
 COALESCE((SELECT jsonb_agg(jsonb_build_object('id',d.id,'expectedVersion',d.expected_version,'state',d.state,'result',d.public_result,'publicationId',d.publication_id,'duplicateId',d.duplicate_id,'decidedBy',a.login_name,'createdAt',d.created_at) ORDER BY d.expected_version) FROM catalog_correction_decisions d JOIN admin_accounts a ON a.id=d.admin_id WHERE d.correction_id=c.id),'[]') AS decisions
 FROM catalog_corrections c JOIN catalog_correction_cases k ON k.correction_id=c.id
 JOIN catalog_publications p ON p.id=c.publication_id AND p.entry_id=c.entry_id JOIN catalog_edit_submissions s ON s.id=p.submission_id
 JOIN catalog_entries e ON e.id=c.entry_id LEFT JOIN catalog_publications cp ON cp.id=e.published_publication_id AND cp.entry_id=e.id
 LEFT JOIN catalog_edit_submissions cs ON cs.id=cp.submission_id LEFT JOIN catalog_revisions r ON r.entry_id=e.id AND r.revision_no=cs.base_revision_no`;
const stamp=(value:string)=>new Date(value).toISOString();
function dto(row:Row,userId:string){
 const receipt={id:row.id,entryId:row.entry_id,publicationId:row.publication_id,field:row.field,proposedValue:row.proposed_value,reason:row.reason,evidenceUrl:row.evidence_url,targetName:row.target_fields.name,publishedVersion:row.published_version,state:row.state,result:row.public_result,version:row.version,createdAt:stamp(row.created_at),updatedAt:stamp(row.updated_at)};
 const current=row.current_publication;
 return decodeAdminCatalogCorrection({receipt,supplement:row.supplement?{...row.supplement,createdAt:stamp(row.supplement.createdAt)}:null,targetFields:row.target_fields,currentPublication:current?{...current,sourceCheckedAt:stamp(current.sourceCheckedAt),publishedAt:stamp(current.publishedAt)}:null,canDecide:row.owner_id!==userId&&['SUBMITTED','NEEDS_INFO'].includes(row.state),decisions:row.decisions.map(event=>({...event,createdAt:stamp(event.createdAt)}))});
}
function fieldValue(fields:CatalogEditFields,field:CatalogCorrectionReceipt['field']){return field in fields?fields[field as keyof CatalogEditFields]:fields.stats[field as keyof CatalogEditFields['stats']];}
export class AdminCatalogCorrectionService {
 constructor(private readonly auth:AdminAuthService,private readonly key:Uint8Array,private readonly namespace:string){}
 guard(origin:unknown,csrf:unknown,cookie:string|undefined){this.auth.authorize(origin,csrf,cookie);}
 #run<T>(cookie:string|undefined,expected:unknown,write:boolean,run:(tx:DatabaseSqlClient,permit:{adminId:string;userId:string},login:string)=>Promise<T>,requestId?:string){
  return this.auth.withPermission(this.auth.readCookie(cookie),write?'EDIT_CATALOG':'READ_CATALOG',[],async(tx,permit)=>{
   if(typeof expected!=='string'||!/^[a-z0-9][a-z0-9_.-]{2,47}$/.test(expected))return fail(400);
   const found=await tx.query('SELECT login_name FROM admin_accounts WHERE id=$1',[permit.adminId]);
   if((found.rows[0] as {login_name:string}).login_name!==expected)return fail(412);
   return run(tx,permit,expected);
  },requestId);
 }
 #signature(login:string,state:string,id:string){return createHmac('sha256',this.key).update(JSON.stringify(['catalog-correction-decisions-v1',this.namespace,login,state,id])).digest('hex');}
 list(cookie:string|undefined,expected:unknown,query:Record<string,unknown>={}){return this.#run(cookie,expected,false,async(tx,permit,login)=>{
  if(Object.keys(query).some(key=>!['state','cursor'].includes(key)))return fail(400);
  const state=query.state??'SUBMITTED';if(typeof state!=='string'||!Object.hasOwn(CATALOG_CORRECTION_STATES,state))return fail(400);
  let after:string|null=null;
  if(query.cursor!==undefined){if(typeof query.cursor!=='string'||query.cursor.length!==101)return fail(400);const [id,signature]=query.cursor.split('.');try{after=decodeObjectId(id);}catch{return fail(400);}if(!/^[a-f0-9]{64}$/.test(signature??'')||!timingSafeEqual(Buffer.from(signature!),Buffer.from(this.#signature(login,state,after))))return fail(400);}
  const found=await tx.query(select+' WHERE k.state=$1 AND ($2::uuid IS NULL OR c.id>$2) ORDER BY c.id LIMIT 21',[state,after]);
  const items=(found.rows as Row[]).slice(0,20).map(row=>dto(row,permit.userId)),hasMore=found.rows.length>20,last=items.at(-1)?.receipt.id;
  return decodeAdminCatalogCorrectionPage({items,hasMore,nextCursor:hasMore&&last?last+'.'+this.#signature(login,state,last):null});
 });}
 async #locked(tx:DatabaseSqlClient,id:unknown){let correctionId:string;try{correctionId=decodeObjectId(id);}catch{return fail(404);}
  const hint=await tx.query('SELECT entry_id FROM catalog_corrections WHERE id=$1',[correctionId]);if(!hint.rows.length)return fail(404);
  await tx.query('SELECT id FROM catalog_entries WHERE id=$1 FOR UPDATE',[(hint.rows[0] as {entry_id:string}).entry_id]);
  const found=await tx.query(select+' WHERE c.id=$1',[correctionId]);if(!found.rows.length)return fail(404);return found.rows[0] as Row;
 }
 read(cookie:string|undefined,expected:unknown,id:unknown,query:Record<string,unknown>={}){return this.#run(cookie,expected,false,async(tx,permit)=>{if(Object.keys(query).length)return fail(400);return dto(await this.#locked(tx,id),permit.userId);});}
 decide(cookie:string|undefined,expected:unknown,id:unknown,body:unknown,requestId?:string){return this.#run(cookie,expected,true,async(tx,permit)=>{
  let input:ReturnType<typeof decodeCatalogCorrectionDecisionInput>;try{input=decodeCatalogCorrectionDecisionInput(body);}catch{return fail(400);}
  const row=await this.#locked(tx,id),hash=createHash('sha256').update(JSON.stringify([row.id,input])).digest('hex');
  if(row.owner_id===permit.userId)return fail(403);
  const prior=await tx.query('SELECT admin_id,request_hash FROM catalog_correction_decisions WHERE correction_id=$1 AND expected_version=$2',[row.id,input.expectedVersion]);
  if(prior.rows.length){const event=prior.rows[0] as {admin_id:string;request_hash:string};if(event.admin_id!==permit.adminId||event.request_hash!==hash)return fail(409);return dto(row,permit.userId);}
  if(row.version!==input.expectedVersion||!['SUBMITTED','NEEDS_INFO'].includes(row.state)||row.state==='NEEDS_INFO'&&input.state==='NEEDS_INFO')return fail(409);
  if(input.state==='ACCEPTED'){
   const current=row.current_publication;
   if(!current||current.publicationId!==input.publicationId||current.version<=row.published_version||JSON.stringify(fieldValue(row.target_fields,row.field))===JSON.stringify(fieldValue(current.fields,row.field)))return fail(409);
  }
  if(input.state==='DUPLICATE'){
   const duplicate=await tx.query('SELECT 1 FROM catalog_corrections d JOIN catalog_correction_cases k ON k.correction_id=d.id WHERE d.id=$1 AND d.id<>$2 AND d.entry_id=$3 AND d.field=$4 AND k.state<>$5',[input.duplicateId,row.id,row.entry_id,row.field,'DUPLICATE']);
   const dependent=await tx.query('SELECT 1 FROM catalog_correction_decisions WHERE duplicate_id=$1 LIMIT 1',[row.id]);
   if(!duplicate.rows.length||dependent.rows.length)return fail(409);
  }
  await tx.query('INSERT INTO catalog_correction_decisions(correction_id,admin_id,expected_version,state,public_result,publication_id,duplicate_id,request_hash) VALUES($1,$2,$3,$4,$5,$6,$7,$8)',[row.id,permit.adminId,input.expectedVersion,input.state,input.result,input.publicationId,input.duplicateId,hash]);
  await audit(tx,permit.adminId,permit.userId,'CATALOG_CORRECTION_DECIDED','SUCCESS',`资料纠错处理 ${row.id} ${input.state}`,requestId);
  return dto(await this.#locked(tx,row.id),permit.userId);
 },requestId);}
}
