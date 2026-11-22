import {publicQuestionFrom} from '../questions/public-question.service.js';
import {HttpException} from '@nestjs/common';
import {createHmac,timingSafeEqual} from 'node:crypto';
import {COMMENT_REVIEW_ACTIONS,decodeObjectId,decodeCommentState,decodeCommentDecision,decodeCommentReviewItem,decodeCommentReviewPage} from '@lumi/contracts';
import type {CommentState} from '@lumi/contracts';
import type {DatabaseSqlClient} from '@lumi/database';
import type {AuthDatabase} from '../identity/auth-types.js';
import type {PublicQuestionService} from '../questions/public-question.service.js';
import {commentDto,commentSelect,commentEvent} from '../comments/comment.service.js';
import type {CommentRow} from '../comments/comment.service.js';
import {audit} from './admin-service.js';
import type {AdminAuthService} from './admin-service.js';
const fail=(status:number):never=>{throw new HttpException('评论审核未完成',status);};
export class AdminCommentService {
 constructor(private readonly db:AuthDatabase,private readonly auth:AdminAuthService,private readonly posts:PublicQuestionService,private readonly key:Uint8Array,private readonly namespace:string){if(key.byteLength!==32)throw Error('评论审核游标配置无效');}
 guard(origin:unknown,csrf:unknown,cookie:string|undefined){this.auth.authorize(origin,csrf,cookie);}
 #login(v:unknown){if(typeof v!=='string'||!/^[a-z0-9][a-z0-9_.-]{2,47}$/.test(v))return fail(400);return v;}
 #sign(login:string,state:string,sequence:string){return createHmac('sha256',this.key).update(JSON.stringify(['comment-review-v1',this.namespace,login,state,sequence])).digest('hex');}
 async #identity(tx:DatabaseSqlClient,id:string,login:string){const found=await tx.query('SELECT login_name FROM admin_accounts WHERE id=$1',[id]);if((found.rows[0] as {login_name:string}).login_name!==login)return fail(412);}
 async #dto(tx:DatabaseSqlClient,row:CommentRow){const events=await tx.query('SELECT action,reason,created_at FROM comment_review_events WHERE comment_id=$1 ORDER BY version DESC LIMIT 10',[row.id]);return decodeCommentReviewItem({comment:commentDto(row,'admin'),body:row.body,mediaIds:row.media_ids??[],authorId:row.author_id,history:events.rows.map(e=>{const r=e as {action:string;reason:string;created_at:Date};return {action:r.action,reason:r.reason,createdAt:new Date(r.created_at).toISOString()};})});}
 async list(cookie:string|undefined,expected:unknown,query:Record<string,unknown>){
  const raw=this.auth.readCookie(cookie);await this.auth.requirePermission(raw,'REVIEW_POSTS');const login=this.#login(expected);let state:CommentState;try{state=decodeCommentState(query.state??'PENDING_REVIEW');}catch{return fail(400);}
  if(Object.keys(query).some(k=>!['state','cursor'].includes(k)))return fail(400);let after:string|null=null;
  if(query.cursor!==undefined){if(typeof query.cursor!=='string'||query.cursor.length>90)return fail(400);const [seq,sig,...extra]=query.cursor.split('.');if(extra.length||!/^[1-9]\d{0,18}$/.test(seq)||BigInt(seq)>9223372036854775807n||!/^[a-f0-9]{64}$/.test(sig??'')||!timingSafeEqual(Buffer.from(sig,'hex'),Buffer.from(this.#sign(login,state,seq),'hex')))return fail(400);after=seq;}
  return this.auth.withPermission(raw,'REVIEW_POSTS',[],async(tx,permit)=>{await this.#identity(tx,permit.adminId,login);const found=await tx.query(commentSelect+' WHERE c.status=$1 AND ($2::bigint IS NULL OR c.sequence>$2) ORDER BY c.sequence LIMIT 21',[state,after]);const rows=(found.rows as CommentRow[]).slice(0,20),items=[];for(const row of rows)items.push(await this.#dto(tx,row));const last=rows.at(-1),hasMore=found.rows.length>20;return decodeCommentReviewPage({items,hasMore,nextCursor:hasMore&&last?last.sequence+'.'+this.#sign(login,state,last.sequence):null});});
 }
 async image(cookie:string|undefined,expected:unknown,value:unknown,position:unknown){const raw=this.auth.readCookie(cookie),login=this.#login(expected);let id:string;try{id=decodeObjectId(value);}catch{return fail(404);}if(typeof position!=='string'||!/^[0-2]$/.test(position))return fail(404);return this.auth.withPermission(raw,'REVIEW_POSTS',[],async(tx,permit)=>{await this.#identity(tx,permit.adminId,login);const rows=await tx.query(`SELECT m.display_bytes FROM comment_images m JOIN comments attached ON attached.id=m.comment_id JOIN users cu ON cu.id=attached.author_id WHERE attached.id=$1 AND m.position=$2 AND attached.status IN ('PENDING_REVIEW','REJECTED','PUBLISHED') AND cu.status='ACTIVE' AND cu.deleted_at IS NULL AND EXISTS(SELECT 1 ${publicQuestionFrom} AND p.id=attached.post_id)`,[id,Number(position)]);const bytes=(rows.rows[0] as {display_bytes:Uint8Array}|undefined)?.display_bytes;if(!bytes)return fail(404);return Buffer.from(bytes);});}
 async decide(cookie:string|undefined,expected:unknown,value:unknown,action:unknown,body:unknown,requestId?:string){
  const raw=this.auth.readCookie(cookie);await this.auth.requirePermission(raw,'REVIEW_POSTS',undefined,requestId);const login=this.#login(expected);let id:string,input:ReturnType<typeof decodeCommentDecision>;try{id=decodeObjectId(value);input=decodeCommentDecision(body);if(!COMMENT_REVIEW_ACTIONS.includes(action as typeof COMMENT_REVIEW_ACTIONS[number]))return fail(400);}catch{return fail(400);}
  const hints=await this.db.query('SELECT c.author_id,p.author_id AS post_author,pc.author_id AS parent_author,rc.author_id AS root_author FROM comments c JOIN posts p ON p.id=c.post_id LEFT JOIN comments pc ON pc.id=c.parent_id LEFT JOIN comments rc ON rc.id=c.root_id WHERE c.id=$1',[id]);const hint=hints.rows[0] as Record<string,string|null>|undefined;
  return this.auth.withPermission(raw,'REVIEW_POSTS',hint?Object.values(hint).filter((id):id is string=>!!id):[],async(tx,permit)=>{
   await this.#identity(tx,permit.adminId,login);const target=await tx.query('SELECT post_id FROM comments WHERE id=$1',[id]);if(!target.rows.length)return fail(404);const postId=(target.rows[0] as {post_id:string}).post_id;
   await tx.query('SELECT id FROM posts WHERE id=$1 FOR SHARE',[postId]);const found=await tx.query(commentSelect+' WHERE c.id=$1 FOR UPDATE OF c',[id]);const row=found.rows[0] as CommentRow;
   if(row.version!==input.expectedVersion||row.status==='WITHDRAWN')return fail(409);
   const allowed=action==='approve'||action==='reject'?row.status==='PENDING_REVIEW':action==='restore'?row.status==='HIDDEN':row.status!=='HIDDEN';if(!allowed)return fail(409);
   if(action==='approve'){
    await this.posts.read(row.post_id,tx);const active=await tx.query("SELECT id FROM users WHERE id=$1 AND status='ACTIVE' AND deleted_at IS NULL",[row.author_id]);if(!active.rows.length)return fail(409);
    if(row.parent_id){const parents=await tx.query(commentSelect+' WHERE c.id=ANY($1::uuid[])',[ [...new Set([row.parent_id,row.root_id!])]]);if(parents.rows.length!==new Set([row.parent_id,row.root_id]).size||(parents.rows as CommentRow[]).some(p=>!p.visible))return fail(409);}
    const targets=hint?Object.values(hint).filter((v):v is string=>!!v):[];const blocked=await tx.query('SELECT id FROM blocks WHERE (blocker_id=$1 AND blocked_id=ANY($2::uuid[])) OR (blocked_id=$1 AND blocker_id=ANY($2::uuid[])) LIMIT 1',[row.author_id,targets]);if(blocked.rows.length)return fail(409);
   }
   const state:CommentState=action==='approve'?'PUBLISHED':action==='reject'?'REJECTED':action==='hide'?'HIDDEN':'PENDING_REVIEW';
   await commentEvent(tx,row,state,String(action),input.reason,permit.userId,permit.adminId,requestId);
   await audit(tx,permit.adminId,permit.userId,'COMMENT_REVIEWED','SUCCESS',`评论 ${id} ${String(action)}：${[...input.reason].slice(0,180).join('')}`,requestId,{pendingReview:row.status==='PENDING_REVIEW'},{pendingReview:state==='PENDING_REVIEW'});
   return this.#dto(tx,(await tx.query(commentSelect+' WHERE c.id=$1',[id])).rows[0] as CommentRow);
  },requestId);
 }
}
