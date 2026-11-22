import {HttpException} from '@nestjs/common';
import {createHash} from 'node:crypto';
import {decodeObjectId,decodeIdempotencyKey,decodeCatalogEditInput,decodeCatalogEditFields,decodeCatalogEditState,decodeCatalogEditSubmission} from '@lumi/contracts';
import type {DatabaseSqlClient} from '@lumi/database';
import {audit} from './admin-service.js';
import type {AdminAuthService} from './admin-service.js';
const fail=(status:number):never=>{throw new HttpException('资料修订提交未完成，请重新核对',status);};
export interface CatalogSubmissionRow {id:string;entry_id:string;version:number;base_revision_no:number;payload:unknown;reason:string;evidence_url:string;created_at:string;login_name:string;current_version:number;source_version:number;request_hash:string;review_id:string|null;review_action:'approve'|'reject'|null;review_reason:string|null;reviewed_by:string|null;review_created_at:string|null;reviewer_admin_id:string|null;review_request_hash:string|null}
export const catalogSubmissionColumns=`s.*,a.login_name,(SELECT max(version) FROM catalog_edit_submissions WHERE entry_id=s.entry_id) AS current_version,
 (SELECT max(revision_no) FROM catalog_revisions WHERE entry_id=s.entry_id) AS source_version,
 review.id AS review_id,review.action AS review_action,review.reason AS review_reason,review.created_at AS review_created_at,
 reviewer.login_name AS reviewed_by,review.reviewer_admin_id,review.request_hash AS review_request_hash`;
export const catalogSubmissionJoins=`FROM catalog_edit_submissions s JOIN admin_accounts a ON a.id=s.admin_id
 LEFT JOIN catalog_edit_reviews review ON review.submission_id=s.id LEFT JOIN admin_accounts reviewer ON reviewer.id=review.reviewer_admin_id`;
export function catalogSubmissionDto(row:CatalogSubmissionRow){const review=row.review_id?{id:row.review_id,action:row.review_action,reason:row.review_reason,reviewedBy:row.reviewed_by,createdAt:new Date(row.review_created_at!).toISOString()}:null;return decodeCatalogEditSubmission({id:row.id,entryId:row.entry_id,version:row.version,currentVersion:row.current_version,baseRevisionNo:row.base_revision_no,baseIsCurrent:row.base_revision_no===row.source_version,state:review?(review.action==='approve'?'APPROVED':'REJECTED'):(row.version===row.current_version?'PENDING_REVIEW':'SUPERSEDED'),review,fields:row.payload,reason:row.reason,evidenceUrl:row.evidence_url,submittedBy:row.login_name,createdAt:new Date(row.created_at).toISOString()});}
export class AdminCatalogEditService {
 constructor(private readonly auth:AdminAuthService){}
 guard(origin:unknown,csrf:unknown,cookie:string|undefined){this.auth.authorize(origin,csrf,cookie);}
 #run<T>(cookie:string|undefined,expected:unknown,id:unknown,write:boolean,operation:(tx:DatabaseSqlClient,entryId:string,permit:{adminId:string;userId:string})=>Promise<T>){
  return this.auth.withPermission(this.auth.readCookie(cookie),write?'EDIT_CATALOG':'READ_CATALOG',[],async(tx,permit)=>{
   if(typeof expected!=='string'||!/^[a-z0-9][a-z0-9_.-]{2,47}$/.test(expected))return fail(400);
   const user=await tx.query('SELECT login_name FROM admin_accounts WHERE id=$1',[permit.adminId]);if((user.rows[0] as {login_name:string}).login_name!==expected)return fail(412);
   let entryId:string;try{entryId=decodeObjectId(id);}catch{return fail(404);}
   const found=await tx.query('SELECT id FROM catalog_entries WHERE id=$1 FOR UPDATE',[entryId]);if(!found.rows.length)return fail(404);
   return operation(tx,entryId,permit);
  });
 }
 async #read(tx:DatabaseSqlClient,entryId:string,version?:number){
  const found=await tx.query(`SELECT ${catalogSubmissionColumns} ${catalogSubmissionJoins} WHERE s.entry_id=$1 AND ($2::int IS NULL OR s.version=$2) ORDER BY s.version DESC LIMIT 1`,[entryId,version??null]);return found.rows[0] as CatalogSubmissionRow|undefined;
 }
 #dto(row:CatalogSubmissionRow){return catalogSubmissionDto(row); }
 read(cookie:string|undefined,expected:unknown,id:unknown,rawVersion?:unknown,query:Record<string,unknown>={}){return this.#run(cookie,expected,id,false,async(tx,entryId)=>{
  if(Object.keys(query).length)return fail(400);
  if(rawVersion!==undefined&&(typeof rawVersion!=='string'||!/^[1-9][0-9]{0,9}$/.test(rawVersion)||Number(rawVersion)>2147483646))return fail(400);
  const row=await this.#read(tx,entryId,rawVersion===undefined?undefined:Number(rawVersion));if(rawVersion!==undefined){if(!row)return fail(404);return this.#dto(row);}
  return decodeCatalogEditState({version:row?.version??0,latest:row?this.#dto(row):null});
 });}
 submit(cookie:string|undefined,expected:unknown,id:unknown,rawKey:unknown,body:unknown,requestId?:string){return this.#run(cookie,expected,id,true,async(tx,entryId,permit)=>{
  let input:ReturnType<typeof decodeCatalogEditInput>,key:string;try{input=decodeCatalogEditInput(body);key=decodeIdempotencyKey(rawKey);}catch{return fail(400);}
  const hash=createHash('sha256').update(JSON.stringify([entryId,input])).digest('hex'),prior=await tx.query('SELECT entry_id,version,request_hash FROM catalog_edit_submissions WHERE admin_id=$1 AND idempotency_key=$2',[permit.adminId,key]);
  if(prior.rows.length){const old=prior.rows[0] as {entry_id:string;version:number;request_hash:string};if(old.entry_id!==entryId||old.request_hash!==hash)return fail(409);return this.#dto((await this.#read(tx,entryId,old.version))!);}
  const source=await tx.query('SELECT max(revision_no) AS version FROM catalog_revisions WHERE entry_id=$1',[entryId]),base=(source.rows[0] as {version:number}).version,last=await this.#read(tx,entryId);
  if(base!==input.baseRevisionNo||(last?.version??0)!==input.expectedVersion)return fail(409);
  if(last&&last.base_revision_no===base&&JSON.stringify(decodeCatalogEditFields(last.payload))===JSON.stringify(input.fields)&&last.reason===input.reason&&last.evidence_url===input.evidenceUrl)return fail(409);
  if((last?.version??0)>=2147483646)return fail(409);
  const rate=await tx.query("SELECT count(*)::int AS count FROM catalog_edit_submissions WHERE admin_id=$1 AND created_at>clock_timestamp()-interval '1 minute'",[permit.adminId]);if(Number((rate.rows[0] as {count:number}).count)>=10)return fail(429);
  const version=(last?.version??0)+1;
  await tx.query('INSERT INTO catalog_edit_submissions(entry_id,version,base_revision_no,admin_id,payload,reason,evidence_url,idempotency_key,request_hash) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)',[entryId,version,base,permit.adminId,JSON.stringify(input.fields),input.reason,input.evidenceUrl,key,hash]);
  await audit(tx,permit.adminId,permit.userId,'CATALOG_EDIT_SUBMITTED','SUCCESS',`提交资料修订 ${entryId} 版本 ${version}`,requestId);
  return this.#dto((await this.#read(tx,entryId,version))!);
 });}
}
