import {HttpException} from '@nestjs/common';
import {createHash,createHmac,timingSafeEqual} from 'node:crypto';
import {COMMENT_APPEAL_LABELS,COMMENT_APPEAL_EFFECTS,decodeObjectId,decodeCommentAppeal,decodeCommentAppealDecision,decodeAdminCommentAppeal,decodeAdminCommentAppealPage} from '@lumi/contracts';
import type {DatabaseSqlClient} from '@lumi/database';
import type {AuthDatabase} from '../identity/auth-types.js';
import {commentSelect,commentDto,commentEvent} from '../comments/comment.service.js';
import type {CommentRow} from '../comments/comment.service.js';
import {audit} from './admin-service.js';
import type {AdminAuthService} from './admin-service.js';
const fail=(status:number):never=>{throw new HttpException('评论申诉复核未完成',status);};
interface Row {id:string;comment_id:string;author_id:string;decision_version:number;version:number;reason:string;decision_reason:string;status:string;result:string|null;created_at:Date;updated_at:Date;sequence:string}
interface ReviewRow {action:'uphold'|'overturn';reason:string;effect:keyof typeof COMMENT_APPEAL_EFFECTS;created_at:Date;request_hash:string;reviewer_admin_id:string;reviewer_user_id:string}
export class AdminCommentAppealService {
 constructor(private readonly db:AuthDatabase,private readonly auth:AdminAuthService,private readonly key:Uint8Array,private readonly namespace:string){if(key.byteLength!==32)throw Error('评论申诉复核游标配置无效');}
 guard(origin:unknown,csrf:unknown,cookie:string|undefined){this.auth.authorize(origin,csrf,cookie);}
 #login(v:unknown){if(typeof v!=='string'||!/^[a-z0-9][a-z0-9_.-]{2,47}$/.test(v))return fail(400);return v;}
 #id(v:unknown){try{return decodeObjectId(v);}catch{return fail(400);}}
 #sign(login:string,state:string,sequence:string){return createHmac('sha256',this.key).update(JSON.stringify(['comment-appeal-review-v1',this.namespace,login,state,sequence])).digest('hex');}
 async #identity(tx:DatabaseSqlClient,permit:{adminId:string},login:string){const found=await tx.query('SELECT login_name FROM admin_accounts WHERE id=$1',[permit.adminId]);if((found.rows[0] as {login_name:string}|undefined)?.login_name!==login)return fail(412);}
 async #blocked(tx:DatabaseSqlClient,row:Row,permit:{adminId:string;userId:string}){if(row.author_id===permit.userId)return 'COMMENT_AUTHOR' as const;const old=await tx.query('SELECT id FROM comment_review_events WHERE comment_id=$1 AND version<=$2 AND admin_id IS NOT NULL AND (admin_id=$3 OR actor_user_id=$4) LIMIT 1',[row.comment_id,row.decision_version,permit.adminId,permit.userId]);return old.rows.length?'ORIGINAL_REVIEWER' as const:null;}
 async #dto(tx:DatabaseSqlClient,row:Row,permit:{adminId:string;userId:string}){
  const found=await tx.query(commentSelect+' WHERE c.id=$1',[row.comment_id]),comment=found.rows[0] as CommentRow;
  const reviews=await tx.query('SELECT * FROM comment_appeal_reviews WHERE appeal_id=$1',[row.id]),review=reviews.rows[0] as ReviewRow|undefined,blockedReason=await this.#blocked(tx,row,permit);
  const appeal=decodeCommentAppeal({id:row.id,commentId:row.comment_id,postId:comment.post_id,decisionVersion:row.decision_version,status:row.status,reason:row.reason,decisionReason:row.decision_reason,result:row.result,createdAt:new Date(row.created_at).toISOString(),updatedAt:new Date(row.updated_at).toISOString()});
  return decodeAdminCommentAppeal({appeal,version:row.version,comment:commentDto(comment,'admin'),body:comment.body,mediaIds:comment.media_ids??[],canReview:blockedReason===null,blockedReason,review:review?{action:review.action,reason:review.reason,effect:review.effect,createdAt:new Date(review.created_at).toISOString()}:null});
 }
 async image(cookie:string|undefined,expected:unknown,value:unknown,position:unknown){const raw=this.auth.readCookie(cookie);await this.auth.requirePermission(raw,'REVIEW_POSTS');const login=this.#login(expected),id=this.#id(value);if(typeof position!=='string'||!/^[0-2]$/.test(position))return fail(404);return this.auth.withPermission(raw,'REVIEW_POSTS',[],async(tx,permit)=>{await this.#identity(tx,permit,login);const found=await tx.query('SELECT m.display_bytes FROM comment_appeals a JOIN comment_images m ON m.comment_id=a.comment_id WHERE a.id=$1 AND m.position=$2',[id,Number(position)]);const bytes=(found.rows[0] as {display_bytes:Uint8Array}|undefined)?.display_bytes;if(!bytes)return fail(404);return Buffer.from(bytes);});}
 async list(cookie:string|undefined,expected:unknown,query:Record<string,unknown>){
  const raw=this.auth.readCookie(cookie);await this.auth.requirePermission(raw,'REVIEW_POSTS');const login=this.#login(expected),state=query.state??'SUBMITTED';if(typeof state!=='string'||!Object.hasOwn(COMMENT_APPEAL_LABELS,state)||Object.keys(query).some(k=>!['state','cursor'].includes(k)))return fail(400);let after:string|null=null;
  if(query.cursor!==undefined){if(typeof query.cursor!=='string'||query.cursor.length>90)return fail(400);const [seq,sig,...extra]=query.cursor.split('.');if(extra.length||!/^[1-9]\d{0,18}$/.test(seq)||BigInt(seq)>9223372036854775807n||!/^[a-f0-9]{64}$/.test(sig??'')||!timingSafeEqual(Buffer.from(sig,'hex'),Buffer.from(this.#sign(login,state,seq),'hex')))return fail(400);after=seq;}
  return this.auth.withPermission(raw,'REVIEW_POSTS',[],async(tx,permit)=>{await this.#identity(tx,permit,login);const found=await tx.query('SELECT id,comment_id,author_id,decision_version,version,reason,decision_reason,status,result,created_at,updated_at,sequence::text AS sequence FROM comment_appeals WHERE status=$1 AND ($2::bigint IS NULL OR sequence>$2) ORDER BY comment_appeals.sequence LIMIT 21',[state,after]),rows=(found.rows as Row[]).slice(0,20),items=[];for(const row of rows)items.push(await this.#dto(tx,row,permit));const last=rows.at(-1),hasMore=found.rows.length>20;return decodeAdminCommentAppealPage({items,hasMore,nextCursor:hasMore&&last?last.sequence+'.'+this.#sign(login,state,last.sequence):null});});
 }
 async decide(cookie:string|undefined,expected:unknown,value:unknown,body:unknown,requestId?:string){
  const raw=this.auth.readCookie(cookie);await this.auth.requirePermission(raw,'REVIEW_POSTS',undefined,requestId);const login=this.#login(expected),id=this.#id(value);let input:ReturnType<typeof decodeCommentAppealDecision>;try{input=decodeCommentAppealDecision(body);}catch{return fail(400);}
  const hint=await this.db.query('SELECT author_id,comment_id FROM comment_appeals WHERE id=$1',[id]),h=hint.rows[0] as {author_id:string;comment_id:string}|undefined;if(!h)return fail(404);
  const hash=createHash('sha256').update(JSON.stringify(input)).digest('hex');
  const result=await this.auth.withPermission(raw,'REVIEW_POSTS',[h.author_id],async(tx,permit)=>{
   await this.#identity(tx,permit,login);const comments=await tx.query(commentSelect+' WHERE c.id=$1 FOR UPDATE OF c',[h.comment_id]),comment=comments.rows[0] as CommentRow;
   const appeals=await tx.query('SELECT * FROM comment_appeals WHERE id=$1 FOR UPDATE',[id]),row=appeals.rows[0] as Row;
   if(await this.#blocked(tx,row,permit)){await audit(tx,permit.adminId,permit.userId,'ADMIN_ACCESS_DENIED','DENIED','评论申诉复核须由未参与原处理且非评论作者的人员执行',requestId);return null;}
   const prior=await tx.query('SELECT * FROM comment_appeal_reviews WHERE appeal_id=$1',[id]),old=prior.rows[0] as ReviewRow|undefined;
   if(old){if(old.request_hash!==hash||old.reviewer_admin_id!==permit.adminId||old.reviewer_user_id!==permit.userId)return fail(409);return this.#dto(tx,row,permit);}
   if(row.version!==input.expectedVersion||comment.version!==input.expectedCommentVersion||!['SUBMITTED','PROCESSING'].includes(row.status))return fail(409);
   const restore=input.action==='overturn'&&comment.version===row.decision_version&&['REJECTED','HIDDEN'].includes(comment.status);
   const effect=input.action==='uphold'?'UNCHANGED':restore?'RETURNED_TO_REVIEW':'UNCHANGED_LATER_STATE',state=input.action==='uphold'?'UPHELD':'OVERTURNED';
   await tx.query('INSERT INTO comment_appeal_reviews(appeal_id,comment_id,reviewer_admin_id,reviewer_user_id,action,reason,effect,request_hash,expected_appeal_version,expected_comment_version,restored_comment_version,request_id) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)',[id,comment.id,permit.adminId,permit.userId,input.action,input.reason,effect,hash,row.version,comment.version,restore?comment.version+1:null,requestId??null]);
   if(restore)await commentEvent(tx,comment,'PENDING_REVIEW','restore',input.reason,permit.userId,permit.adminId,requestId);
   const result=input.reason+'\n'+COMMENT_APPEAL_EFFECTS[effect]+'。';
   await tx.query('UPDATE comment_appeals SET status=$2,result=$3,version=version+1,updated_at=clock_timestamp() WHERE id=$1',[id,state,result]);
   await audit(tx,permit.adminId,permit.userId,'COMMENT_APPEAL_REVIEWED','SUCCESS',`评论申诉 ${id} ${input.action}：${[...input.reason].slice(0,160).join('')}`,requestId,{pendingReview:true},{pendingReview:false});
   return this.#dto(tx,(await tx.query('SELECT * FROM comment_appeals WHERE id=$1',[id])).rows[0] as Row,permit);
  },requestId);if(result===null)return fail(403);return result;
 }
}
