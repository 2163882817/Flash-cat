import {HttpException} from '@nestjs/common';
import {createHash,createHmac,timingSafeEqual} from 'node:crypto';
import {decodeObjectId,decodeIdempotencyKey,decodeCommentReportInput,decodeCommentReportReceipt,decodeCommentReportPage,decodeCommentReportTarget} from '@lumi/contracts';
import type {DatabaseSqlClient} from '@lumi/database';
import type {AuthDatabase} from '../identity/auth-types.js';
import type {EmailAuthService} from '../identity/email-auth.js';
import type {PublicQuestionService} from '../questions/public-question.service.js';
import {commentDto,commentSelect} from '../comments/comment.service.js';
import type {CommentRow} from '../comments/comment.service.js';
const fail=(status:number):never=>{throw new HttpException('评论举报未完成',status);};
const receiptSelect=`SELECT r.id,r.comment_id,c.post_id,r.revision_no,r.reason,r.details,r.evidence,r.created_at,c.status,c.result,c.updated_at FROM comment_reports r JOIN comment_report_cases c ON c.id=r.case_id WHERE r.reporter_id=$1`;
type ReceiptRow={id:string;comment_id:string;post_id:string;revision_no:number;reason:string;details:string;evidence:string;status:string;result:string|null;created_at:Date;updated_at:Date};
const receipt=(r:ReceiptRow)=>decodeCommentReportReceipt({id:r.id,commentId:r.comment_id,postId:r.post_id,revision:r.revision_no,reason:r.reason,details:r.details,evidence:r.evidence,status:r.status,result:r.result,createdAt:new Date(r.created_at).toISOString(),updatedAt:new Date(r.updated_at).toISOString()});
export class CommentReportService {
 readonly #key:Buffer;
 constructor(private readonly db:AuthDatabase,private readonly auth:EmailAuthService,private readonly posts:PublicQuestionService,key:Uint8Array,private readonly namespace:string){if(key.byteLength!==32)throw Error('评论举报游标配置无效');this.#key=Buffer.from(key);}
 guard(origin:unknown,csrf:unknown,cookie:string|undefined){this.auth.authorize(origin,csrf,cookie);}
 #id(v:unknown){try{return decodeObjectId(v);}catch{return fail(400);}}
 #sign(owner:string,id:string){return createHmac('sha256',this.#key).update(JSON.stringify(['comment-report-receipt-v1',this.namespace,owner,id])).digest('hex');}
 async #actor<T>(cookie:string|undefined,expected:unknown,commentId:string|undefined,run:(tx:DatabaseSqlClient,owner:string,postId?:string)=>Promise<T>){
  const owner=this.#id(expected),raw=this.auth.readCookie(cookie,'lumi_session'),initial=await this.auth.session(raw);if(!initial)return fail(401);if(initial.id!==owner)return fail(412);
  const hints=commentId?await this.db.query('SELECT c.author_id,p.author_id AS post_author,c.post_id FROM comments c JOIN posts p ON p.id=c.post_id WHERE c.id=$1',[commentId]):{rows:[]};const hint=hints.rows[0] as {author_id:string;post_author:string;post_id:string}|undefined;
  return this.db.transaction(async tx=>{const ids=[...new Set([owner,...hint?[hint.author_id,hint.post_author]:[]])].sort();await tx.query('SELECT id FROM users WHERE id=ANY($1::uuid[]) ORDER BY id FOR UPDATE',[ids]);const current=await this.auth.session(raw,tx,true);if(!current)return fail(401);if(current.id!==owner)return fail(412);return run(tx,owner,hint?.post_id);});
 }
 async #visible(tx:DatabaseSqlClient,owner:string,id:string,postId:string|undefined){
  if(!postId)return fail(404);await tx.query('SELECT id FROM posts WHERE id=$1 FOR SHARE',[postId]);await this.posts.read(postId,tx);
  const found=await tx.query(commentSelect+' WHERE c.id=$1 AND c.post_id=$2 FOR UPDATE OF c',[id,postId]);const row=found.rows[0] as CommentRow|undefined;if(!row||!row.visible)return fail(404);
  const blocked=await tx.query('SELECT id FROM blocks WHERE (blocker_id=$1 AND blocked_id=$2) OR (blocker_id=$2 AND blocked_id=$1) LIMIT 1',[owner,row.author_id]);if(blocked.rows.length)return fail(404);return row;
 }
 target(cookie:string|undefined,expected:unknown,value:unknown){const id=this.#id(value);return this.#actor(cookie,expected,id,async(tx,owner,postId)=>decodeCommentReportTarget({comment:commentDto(await this.#visible(tx,owner,id,postId)),revision:1}));}
 async #receipt(tx:DatabaseSqlClient,owner:string,id:string){const rows=await tx.query(receiptSelect+' AND r.id=$2',[owner,id]);if(!rows.rows.length)return fail(404);return receipt(rows.rows[0] as ReceiptRow);}
 async submit(cookie:string|undefined,body:unknown,rawKey:unknown,expected:unknown){
  let input:ReturnType<typeof decodeCommentReportInput>,key:string;try{input=decodeCommentReportInput(body);key=decodeIdempotencyKey(rawKey);}catch{return fail(400);}
  // Replay the exact accepted request before checking today's visibility. A
  // changed moderation precondition is still a changed request (409).
  const hash=createHash('sha256').update(JSON.stringify([input.commentId,1,input.commentVersion,input.reason,input.details,input.evidence])).digest('hex');
  return this.#actor(cookie,expected,input.commentId,async(tx,owner,postId)=>{
   await tx.query('DELETE FROM comment_report_submission_keys WHERE reporter_id=$1 AND key=$2 AND expires_at<=clock_timestamp()',[owner,key]);
   const old=await tx.query('SELECT report_id,request_hash FROM comment_report_submission_keys WHERE reporter_id=$1 AND key=$2',[owner,key]);
   if(old.rows.length){const saved=old.rows[0] as {report_id:string;request_hash:string};if(saved.request_hash!==hash)return fail(409);return this.#receipt(tx,owner,saved.report_id);}
   const existing=await tx.query('SELECT id,request_hash FROM comment_reports WHERE reporter_id=$1 AND comment_id=$2 AND revision_no=1',[owner,input.commentId]);let id:string;
   if(existing.rows.length){const saved=existing.rows[0] as {id:string;request_hash:string};if(saved.request_hash!==hash)return fail(409);id=saved.id;}
   else{
    const comment=await this.#visible(tx,owner,input.commentId,postId);if(comment.version!==input.commentVersion)return fail(409);
    const rate=await tx.query("SELECT ((SELECT count(*) FROM post_reports WHERE reporter_id=$1 AND created_at>clock_timestamp()-interval '1 hour')+(SELECT count(*) FROM comment_reports WHERE reporter_id=$1 AND created_at>clock_timestamp()-interval '1 hour')+(SELECT count(*) FROM lineup_reports WHERE reporter_id=$1 AND created_at>clock_timestamp()-interval '1 hour')+(SELECT count(*) FROM profile_reports WHERE reporter_id=$1 AND created_at>clock_timestamp()-interval '1 hour'))::int AS count",[owner]);if(Number((rate.rows[0] as {count:number}).count)>=10)return fail(429);
    let cases=await tx.query("SELECT id FROM comment_report_cases WHERE comment_id=$1 AND revision_no=1 AND status IN ('SUBMITTED','PROCESSING') FOR UPDATE",[input.commentId]);
    if(!cases.rows.length)cases=await tx.query('INSERT INTO comment_report_cases(comment_id,post_id) VALUES($1,$2) RETURNING id',[input.commentId,postId]);
    const rows=await tx.query('INSERT INTO comment_reports(case_id,comment_id,reporter_id,reason,details,evidence,request_hash) VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING id',[(cases.rows[0] as {id:string}).id,input.commentId,owner,input.reason,input.details,input.evidence,hash]);id=(rows.rows[0] as {id:string}).id;
   }
   await tx.query("INSERT INTO comment_report_submission_keys(reporter_id,key,request_hash,report_id,created_at,expires_at) SELECT $1,$2,$3,$4,t,t+interval '24 hours' FROM (SELECT clock_timestamp() AS t) clock",[owner,key,hash,id]);return this.#receipt(tx,owner,id);
  });
 }
 list(cookie:string|undefined,query:Record<string,unknown>,expected:unknown){
  if(Object.keys(query).some(k=>k!=='cursor'))return fail(400);
  return this.#actor(cookie,expected,undefined,async(tx,owner)=>{let after:string|null=null;if(query.cursor!==undefined){if(typeof query.cursor!=='string'||query.cursor.length!==101)return fail(400);const [id,sig,...extra]=query.cursor.split('.');after=this.#id(id);if(extra.length||!/^[a-f0-9]{64}$/.test(sig??'')||!timingSafeEqual(Buffer.from(sig,'hex'),Buffer.from(this.#sign(owner,after),'hex')))return fail(400);}
   const rows=await tx.query(receiptSelect+' AND ($2::uuid IS NULL OR r.id>$2) ORDER BY r.id LIMIT 21',[owner,after]);const items=(rows.rows as ReceiptRow[]).slice(0,20).map(receipt),last=items.at(-1),hasMore=rows.rows.length>20;return decodeCommentReportPage({items,hasMore,nextCursor:hasMore&&last?last.id+'.'+this.#sign(owner,last.id):null});
  });
 }
}
