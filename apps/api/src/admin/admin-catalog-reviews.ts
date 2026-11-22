import {HttpException} from '@nestjs/common';
import {createHash,createHmac,timingSafeEqual} from 'node:crypto';
import {decodeCatalogReviewInput,decodeCatalogReviewItem,decodeCatalogReviewPage,decodeObjectId} from '@lumi/contracts';
import type {DatabaseSqlClient} from '@lumi/database';
import {audit} from './admin-service.js';
import type {AdminAuthService} from './admin-service.js';
import {catalogSubmissionColumns,catalogSubmissionJoins,catalogSubmissionDto} from './admin-catalog-edits.js';
import type {CatalogSubmissionRow} from './admin-catalog-edits.js';
const fail=(status:number):never=>{throw new HttpException('资料复核未完成，请重新核对',status);};
interface ReviewRow extends CatalogSubmissionRow {baseline:Record<string,unknown>;source_url:string;contributor:boolean}
const extras=`base.payload AS baseline,base.source_url,EXISTS(SELECT 1 FROM catalog_edit_submissions contributor
 JOIN admin_accounts editor ON editor.id=contributor.admin_id JOIN admin_accounts reader ON reader.id=$1
 WHERE contributor.entry_id=s.entry_id AND contributor.base_revision_no=s.base_revision_no AND contributor.version<=s.version AND editor.user_id=reader.user_id) AS contributor`;
const joins=`${catalogSubmissionJoins} JOIN catalog_revisions base ON base.entry_id=s.entry_id AND base.revision_no=s.base_revision_no`;
export class AdminCatalogReviewService {
 constructor(private readonly auth:AdminAuthService,private readonly key:Uint8Array,private readonly namespace:string){}
 guard(origin:unknown,csrf:unknown,cookie:string|undefined){this.auth.authorize(origin,csrf,cookie);}
 #run<T>(cookie:string|undefined,expected:unknown,write:boolean,operation:(tx:DatabaseSqlClient,permit:{adminId:string;userId:string},login:string)=>Promise<T>){
  return this.auth.withPermission(this.auth.readCookie(cookie),write?'REVIEW_CATALOG':'READ_CATALOG',[],async(tx,permit)=>{
   if(typeof expected!=='string'||!/^[a-z0-9][a-z0-9_.-]{2,47}$/.test(expected))return fail(400);
   const found=await tx.query('SELECT login_name FROM admin_accounts WHERE id=$1',[permit.adminId]);if((found.rows[0] as {login_name:string}).login_name!==expected)return fail(412);
   return operation(tx,permit,expected);
  });
 }
 #dto(row:ReviewRow){const submission=catalogSubmissionDto(row),p=row.baseline;
  return decodeCatalogReviewItem({submission,sourceUrl:row.source_url,baseline:{name:p.name,attributes:p.attributes,stage:p.stage,category:p.type,acquisition:p.acquisition,stats:p.stats??{attack:null,defense:null,health:null,work:null},gameVersion:null},eligibility:submission.review?'DECIDED':row.contributor?'CONTRIBUTOR':!submission.baseIsCurrent?'STALE_SOURCE':submission.version!==submission.currentVersion?'SUPERSEDED':'ELIGIBLE'});
 }
 #signature(login:string,state:string,id:string){return createHmac('sha256',this.key).update(JSON.stringify(['catalog-review-v1',this.namespace,login,state,id])).digest('hex');}
 list(cookie:string|undefined,expected:unknown,query:Record<string,unknown>){return this.#run(cookie,expected,false,async(tx,permit,login)=>{
  if(Object.keys(query).some(k=>!['state','cursor'].includes(k)))return fail(400);const state=query.state??'PENDING_REVIEW';if(state!=='PENDING_REVIEW'&&state!=='DECIDED')return fail(400);let after:string|null=null;
  if(query.cursor!==undefined){if(typeof query.cursor!=='string'||query.cursor.length>180)return fail(400);const [id,signature,...rest]=query.cursor.split('.');if(rest.length||!/^[a-f0-9]{64}$/.test(signature??''))return fail(400);try{after=decodeObjectId(id);}catch{return fail(400);}if(!timingSafeEqual(Buffer.from(signature!),Buffer.from(this.#signature(login,state,after))))return fail(400);}
  const found=await tx.query(`SELECT ${catalogSubmissionColumns},${extras} ${joins} WHERE ($2::uuid IS NULL OR s.id>$2)
   AND CASE WHEN $3='DECIDED' THEN review.id IS NOT NULL ELSE review.id IS NULL AND s.version=(SELECT max(version) FROM catalog_edit_submissions WHERE entry_id=s.entry_id) END ORDER BY s.id LIMIT 21`,[permit.adminId,after,state]);
  const rows=found.rows as ReviewRow[],items=rows.slice(0,20).map(row=>this.#dto(row)),hasMore=rows.length>20,last=items.at(-1)?.submission.id;
  return decodeCatalogReviewPage({items,hasMore,nextCursor:hasMore&&last?last+'.'+this.#signature(login,state,last):null});
 });}
 async #locked(tx:DatabaseSqlClient,adminId:string,id:unknown){let submissionId:string;try{submissionId=decodeObjectId(id);}catch{return fail(404);}
  const hint=await tx.query('SELECT entry_id FROM catalog_edit_submissions WHERE id=$1',[submissionId]);if(!hint.rows.length)return fail(404);await tx.query('SELECT id FROM catalog_entries WHERE id=$1 FOR UPDATE',[(hint.rows[0] as {entry_id:string}).entry_id]);
  const found=await tx.query(`SELECT ${catalogSubmissionColumns},${extras} ${joins} WHERE s.id=$2`,[adminId,submissionId]);if(!found.rows.length)return fail(404);return found.rows[0] as ReviewRow;
 }
 read(cookie:string|undefined,expected:unknown,id:unknown,query:Record<string,unknown>={}){return this.#run(cookie,expected,false,async(tx,permit)=>{if(Object.keys(query).length)return fail(400);return this.#dto(await this.#locked(tx,permit.adminId,id));});}
 decide(cookie:string|undefined,expected:unknown,id:unknown,body:unknown,requestId?:string){return this.#run(cookie,expected,true,async(tx,permit)=>{
  const row=await this.#locked(tx,permit.adminId,id);let input:ReturnType<typeof decodeCatalogReviewInput>;try{input=decodeCatalogReviewInput(body);}catch{return fail(400);}
  const hash=createHash('sha256').update(JSON.stringify([row.id,input])).digest('hex');
  if(row.review_id){if(row.reviewer_admin_id!==permit.adminId||row.review_request_hash!==hash)return fail(409);return this.#dto(row);}
  if(row.contributor)return fail(403);if(row.version!==row.current_version||row.base_revision_no!==row.source_version||row.version!==input.expectedVersion||row.base_revision_no!==input.baseRevisionNo)return fail(409);
  await tx.query('INSERT INTO catalog_edit_reviews(submission_id,reviewer_admin_id,action,reason,request_hash) VALUES($1,$2,$3,$4,$5)',[row.id,permit.adminId,input.action,input.reason,hash]);
  await audit(tx,permit.adminId,permit.userId,'CATALOG_EDIT_REVIEWED','SUCCESS',`资料修订复核 ${row.id} ${input.action}`,requestId);
  return this.#dto(await this.#locked(tx,permit.adminId,row.id));
 });}
}
