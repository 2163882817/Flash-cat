import {HttpException} from '@nestjs/common';
import {createHash,createHmac,timingSafeEqual} from 'node:crypto';
import {blockUser} from '@lumi/database';
import type {DatabaseSqlClient} from '@lumi/database';
import {decodeIdempotencyKey,decodeObjectId,decodePostReportInput,decodeReportPage,decodeReportReceipt} from '@lumi/contracts';
import type {AuthDatabase} from '../identity/auth-types.js';
import type {EmailAuthService} from '../identity/email-auth.js';
import {publicQuestionFrom} from '../questions/public-question.service.js';
const fail=(status:number):never=>{throw new HttpException('举报操作未完成',status);};
const receiptSelect=`SELECT r.id,r.post_id,r.revision_no,r.reason,r.details,r.evidence,r.created_at,c.status,c.result,c.updated_at FROM post_reports r JOIN post_report_cases c ON c.id=r.case_id WHERE r.reporter_id=$1`;
type ReceiptRow={id:string;post_id:string;revision_no:number;reason:string;details:string;evidence:string;status:string;result:string|null;created_at:Date;updated_at:Date};
const receipt=(r:ReceiptRow)=>decodeReportReceipt({id:r.id,postId:r.post_id,revision:r.revision_no,reason:r.reason,details:r.details,evidence:r.evidence,status:r.status,result:r.result,createdAt:new Date(r.created_at).toISOString(),updatedAt:new Date(r.updated_at).toISOString()});
export class PostReportService{
 readonly #key:Buffer;
 constructor(private readonly db:AuthDatabase,private readonly auth:EmailAuthService,key:Uint8Array,private readonly namespace:string){if(key.byteLength!==32)throw Error('举报游标配置无效');this.#key=Buffer.from(key);}
 guard(origin:unknown,csrf:unknown,cookie:string|undefined){this.auth.authorize(origin,csrf,cookie);}
 #sign(owner:string,id:string){return createHmac('sha256',this.#key).update(JSON.stringify(['report-receipt-cursor-v1',this.namespace,owner,id])).digest('hex');}
 async #actor<T>(cookie:string|undefined,expected:unknown,postId:string|undefined,run:(tx:DatabaseSqlClient,actor:string,author:string|undefined)=>Promise<T>){
  let owner:string;try{owner=decodeObjectId(expected);}catch{return fail(400);}
  const raw=this.auth.readCookie(cookie,'lumi_session'),initial=await this.auth.session(raw);if(!initial)return fail(401);if(initial.id!==owner)return fail(412);
  const found=postId?await this.db.query('SELECT author_id FROM posts WHERE id=$1',[postId]):{rows:[]};const author=(found.rows[0] as {author_id:string}|undefined)?.author_id;
  return this.db.transaction(async tx=>{
   const ids=[...new Set([owner,...author?[author]:[]])].sort();await tx.query('SELECT id FROM users WHERE id=ANY($1::uuid[]) ORDER BY id FOR UPDATE',[ids]);
   const current=await this.auth.session(raw,tx,true);if(!current)return fail(401);if(current.id!==owner)return fail(412);
   return run(tx,owner,author);
  });
 }
 async #receipt(tx:DatabaseSqlClient,actor:string,id:string){const rows=await tx.query(receiptSelect+' AND r.id=$2',[actor,id]);if(!rows.rows.length)return fail(404);return receipt(rows.rows[0] as ReceiptRow);}
 async submit(cookie:string|undefined,body:unknown,rawKey:unknown,expected:unknown){
  let input:ReturnType<typeof decodePostReportInput>,key:string;try{input=decodePostReportInput(body);key=decodeIdempotencyKey(rawKey);}catch{return fail(400);}
  const canonical={postId:input.postId,reason:input.reason,details:input.details,evidence:input.evidence,...(input.revision&&input.revision!==1?{revision:input.revision}:{})};
  const hash=createHash('sha256').update(JSON.stringify(canonical)).digest('hex'),targetRevision=input.revision??1;
  return this.#actor(cookie,expected,input.postId,async(tx,actor)=>{
   await tx.query('DELETE FROM report_submission_keys WHERE reporter_id=$1 AND key=$2 AND expires_at<=clock_timestamp()',[actor,key]);
   const old=await tx.query('SELECT report_id,request_hash FROM report_submission_keys WHERE reporter_id=$1 AND key=$2',[actor,key]);
   if(old.rows.length){const saved=old.rows[0] as {report_id:string;request_hash:string};if(saved.request_hash!==hash)return fail(409);return this.#receipt(tx,actor,saved.report_id);}
   const existing=await tx.query('SELECT id,request_hash FROM post_reports WHERE reporter_id=$1 AND post_id=$2 AND revision_no=$3',[actor,input.postId,targetRevision]);
   let id:string;
   if(existing.rows.length){const saved=existing.rows[0] as {id:string;request_hash:string};if(saved.request_hash!==hash)return fail(409);id=saved.id;}
   else{
    const visible=await tx.query('SELECT p.id,p.published_revision '+publicQuestionFrom+' AND p.id=$1 FOR UPDATE OF p,c',[input.postId]);if(!visible.rows.length)return fail(404);if((visible.rows[0] as {published_revision:number}).published_revision!==targetRevision)return fail(409);
    const recent=await tx.query("SELECT ((SELECT count(*) FROM post_reports WHERE reporter_id=$1 AND created_at>clock_timestamp()-interval '1 hour')+(SELECT count(*) FROM comment_reports WHERE reporter_id=$1 AND created_at>clock_timestamp()-interval '1 hour')+(SELECT count(*) FROM lineup_reports WHERE reporter_id=$1 AND created_at>clock_timestamp()-interval '1 hour')+(SELECT count(*) FROM profile_reports WHERE reporter_id=$1 AND created_at>clock_timestamp()-interval '1 hour'))::int AS count",[actor]);if((recent.rows[0] as {count:number}).count>=10)return fail(429);
    let cases=await tx.query("SELECT id FROM post_report_cases WHERE post_id=$1 AND revision_no=$2 AND status IN ('SUBMITTED','PROCESSING') FOR UPDATE",[input.postId,targetRevision]);
    if(!cases.rows.length)cases=await tx.query('INSERT INTO post_report_cases(post_id,revision_no) VALUES($1,$2) RETURNING id',[input.postId,targetRevision]);
    const rows=await tx.query('INSERT INTO post_reports(case_id,post_id,reporter_id,reason,details,evidence,request_hash,revision_no) VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id',[(cases.rows[0] as {id:string}).id,input.postId,actor,input.reason,input.details,input.evidence,hash,targetRevision]);id=(rows.rows[0] as {id:string}).id;
   }
   await tx.query(`INSERT INTO report_submission_keys(reporter_id,key,request_hash,report_id,created_at,expires_at) SELECT $1,$2,$3,$4,t,t+interval '24 hours' FROM (SELECT clock_timestamp() AS t) clock`,[actor,key,hash,id]);
   return this.#receipt(tx,actor,id);
  });
 }
 async list(cookie:string|undefined,query:Record<string,unknown>,expected:unknown){
  if(Object.keys(query).some(k=>k!=='cursor'))return fail(400);
  return this.#actor(cookie,expected,undefined,async(tx,actor)=>{
   let after:string|null=null;if(query.cursor!==undefined){if(typeof query.cursor!=='string'||query.cursor.length!==101)return fail(400);const [id,signature]=query.cursor.split('.');try{after=decodeObjectId(id);}catch{return fail(400);}if(!/^[a-f0-9]{64}$/.test(signature??'')||!timingSafeEqual(Buffer.from(signature,'hex'),Buffer.from(this.#sign(actor,after),'hex')))return fail(400);}
   const rows=await tx.query(receiptSelect+' AND ($2::uuid IS NULL OR r.id>$2::uuid) ORDER BY r.id LIMIT 21',[actor,after]);const items=(rows.rows as ReceiptRow[]).slice(0,20).map(receipt),hasMore=rows.rows.length>20,last=items.at(-1);
   return decodeReportPage({items,hasMore,nextCursor:hasMore&&last?last.id+'.'+this.#sign(actor,last.id):null});
  });
 }
 async blockAuthor(cookie:string|undefined,value:unknown,body:unknown,expected:unknown){
  let id:string;try{id=decodeObjectId(value);}catch{return fail(404);}if(!body||typeof body!=='object'||Array.isArray(body)||Object.keys(body).length)return fail(400);
  return this.#actor(cookie,expected,id,async(tx,actor,author)=>{
   const visible=await tx.query('SELECT p.id '+publicQuestionFrom+' AND p.id=$1 FOR UPDATE OF p,c',[id]);if(!visible.rows.length||!author)return fail(404);if(actor===author)return fail(400);
   await blockUser(tx,{actorId:actor,targetId:author});return {blocked:true};
  });
 }
}
