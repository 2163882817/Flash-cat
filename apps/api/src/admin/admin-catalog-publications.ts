import {HttpException} from '@nestjs/common';
import {createHash} from 'node:crypto';
import {decodeCatalogPublishInput,decodeCatalogPublication,decodeCatalogPublicationState,decodeObjectId} from '@lumi/contracts';
import type {DatabaseSqlClient} from '@lumi/database';
import {audit} from './admin-service.js';
import type {AdminAuthService} from './admin-service.js';
import {catalogSubmissionColumns,catalogSubmissionJoins} from './admin-catalog-edits.js';
import type {CatalogSubmissionRow} from './admin-catalog-edits.js';
const fail=(status:number):never=>{throw new HttpException('资料发布未完成，请重新核对',status);};
interface PublicationRow {id:string;entry_id:string;submission_id:string;review_id:string;previous_publication_id:string|null;admin_id:string;login_name:string;reason:string;request_hash:string;created_at:string;version:number;base_revision_no:number}
interface LockedPublication {row:CatalogSubmissionRow;currentId:string|null;publication:PublicationRow|undefined}
const publicationDto=(r:PublicationRow)=>decodeCatalogPublication({id:r.id,entryId:r.entry_id,submissionId:r.submission_id,reviewId:r.review_id,version:r.version,baseRevisionNo:r.base_revision_no,previousPublicationId:r.previous_publication_id,publishedBy:r.login_name,reason:r.reason,createdAt:new Date(r.created_at).toISOString()});
export class AdminCatalogPublicationService {
 constructor(private readonly auth:AdminAuthService){}
 guard(origin:unknown,csrf:unknown,cookie:string|undefined){this.auth.authorize(origin,csrf,cookie);}
 #run<T>(cookie:string|undefined,expected:unknown,write:boolean,run:(tx:DatabaseSqlClient,permit:{adminId:string;userId:string})=>Promise<T>){return this.auth.withPermission(this.auth.readCookie(cookie),write?'PUBLISH_CATALOG':'READ_CATALOG',[],async(tx,permit)=>{
  if(typeof expected!=='string'||!/^[a-z0-9][a-z0-9_.-]{2,47}$/.test(expected))return fail(400);
  const account=await tx.query('SELECT login_name FROM admin_accounts WHERE id=$1',[permit.adminId]);if((account.rows[0] as {login_name:string}).login_name!==expected)return fail(412);
  return run(tx,permit);
 });}
 async #locked(tx:DatabaseSqlClient,id:unknown){let submissionId:string;try{submissionId=decodeObjectId(id);}catch{return fail(404);}
  const hint=await tx.query('SELECT entry_id FROM catalog_edit_submissions WHERE id=$1',[submissionId]);if(!hint.rows.length)return fail(404);
  const entryId=(hint.rows[0] as {entry_id:string}).entry_id,entry=await tx.query('SELECT published_publication_id FROM catalog_entries WHERE id=$1 FOR UPDATE',[entryId]);
  const rows=await tx.query(`SELECT ${catalogSubmissionColumns} ${catalogSubmissionJoins} WHERE s.id=$1`,[submissionId]);
  const existing=await tx.query(`SELECT p.*,a.login_name,s.version,s.base_revision_no FROM catalog_publications p JOIN admin_accounts a ON a.id=p.admin_id JOIN catalog_edit_submissions s ON s.id=p.submission_id WHERE p.submission_id=$1`,[submissionId]);
  return {row:rows.rows[0] as CatalogSubmissionRow,currentId:(entry.rows[0] as {published_publication_id:string|null}).published_publication_id,publication:existing.rows[0] as PublicationRow|undefined};
 }
 #dto(value:LockedPublication){const {row,currentId,publication}=value;return decodeCatalogPublicationState({submissionId:row.id,currentPublicationId:currentId,publication:publication?publicationDto(publication):null,eligibility:publication?'PUBLISHED':row.review_action!=='approve'?'NOT_APPROVED':row.base_revision_no!==row.source_version?'STALE_SOURCE':row.version!==row.current_version?'SUPERSEDED':'ELIGIBLE'});}
 read(cookie:string|undefined,expected:unknown,id:unknown,query:Record<string,unknown>={}){return this.#run(cookie,expected,false,async tx=>{if(Object.keys(query).length)return fail(400);return this.#dto(await this.#locked(tx,id));});}
 publish(cookie:string|undefined,expected:unknown,id:unknown,body:unknown,requestId?:string){return this.#run(cookie,expected,true,async(tx,permit)=>{
  let input:ReturnType<typeof decodeCatalogPublishInput>;try{input=decodeCatalogPublishInput(body);}catch{return fail(400);}
  const value=await this.#locked(tx,id),{row,publication,currentId}=value,hash=createHash('sha256').update(JSON.stringify([row.id,input])).digest('hex');
  if(publication){if(publication.admin_id!==permit.adminId||publication.request_hash!==hash)return fail(409);return this.#dto(value);}
  if(row.review_action!=='approve'||!row.review_id||row.version!==row.current_version||row.base_revision_no!==row.source_version||row.version!==input.expectedVersion||row.base_revision_no!==input.baseRevisionNo||currentId!==input.expectedPublicationId)return fail(409);
  // The AFTER INSERT trigger switches the guarded same-entry pointer atomically.
  await tx.query('INSERT INTO catalog_publications(entry_id,submission_id,review_id,previous_publication_id,admin_id,reason,request_hash) VALUES($1,$2,$3,$4,$5,$6,$7)',[row.entry_id,row.id,row.review_id,currentId,permit.adminId,input.reason,hash]);
  await audit(tx,permit.adminId,permit.userId,'CATALOG_PUBLISHED','SUCCESS',`发布资料修订 ${row.id} 版本 ${row.version}`,requestId);
  return this.#dto(await this.#locked(tx,row.id));
 });}
}
