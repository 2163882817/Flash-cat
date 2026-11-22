import {HttpException} from '@nestjs/common';
import {createHmac,timingSafeEqual} from 'node:crypto';
import {decodeObjectId,decodeReportState,decodeCommentReportDecision,decodeAdminCommentReportCase,decodeAdminCommentReportPage} from '@lumi/contracts';
import type {DatabaseSqlClient} from '@lumi/database';
import type {AuthDatabase} from '../identity/auth-types.js';
import {commentSelect,commentEvent} from '../comments/comment.service.js';
import type {CommentRow} from '../comments/comment.service.js';
import {audit} from './admin-service.js';
import type {AdminAuthService} from './admin-service.js';
const fail=(status:number):never=>{throw new HttpException('评论举报处理未完成',status);};
const select=`SELECT k.*,q.body,q.version AS comment_version,q.status AS comment_status,
 (SELECT count(*)::int FROM comment_reports WHERE case_id=k.id) AS count,
 COALESCE((SELECT jsonb_agg(jsonb_build_object('reason',s.reason,'details',s.details,'evidence',s.evidence)) FROM (SELECT reason,details,evidence FROM comment_reports WHERE case_id=k.id ORDER BY created_at DESC,id LIMIT 20) s),'[]'::jsonb) AS submissions,
 COALESCE((SELECT jsonb_agg(jsonb_build_object('fromState',e.from_state,'toState',e.to_state,'result',e.result,'createdAt',e.created_at)) FROM (SELECT from_state,to_state,result,created_at FROM comment_report_events WHERE case_id=k.id ORDER BY version DESC LIMIT 10) e),'[]'::jsonb) AS history
 FROM comment_report_cases k JOIN (${commentSelect}) q ON q.id=k.comment_id`;
type Row={id:string;comment_id:string;post_id:string;revision_no:number;version:number;status:string;result:string|null;created_at:Date;updated_at:Date;body:string;comment_version:number;comment_status:string;count:number;submissions:unknown[];history:{fromState:string;toState:string;result:string;createdAt:string}[]};
const dto=(r:Row)=>decodeAdminCommentReportCase({id:r.id,commentId:r.comment_id,postId:r.post_id,revision:r.revision_no,version:r.version+r.count-1,status:r.status,result:r.result,createdAt:new Date(r.created_at).toISOString(),updatedAt:new Date(r.updated_at).toISOString(),body:r.body,commentVersion:r.comment_version,commentStatus:r.comment_status,count:r.count,submissions:r.submissions,history:r.history.map(e=>({...e,createdAt:new Date(e.createdAt).toISOString()}))});
export class AdminCommentReportService {
 readonly #key:Buffer;
 constructor(private readonly db:AuthDatabase,private readonly auth:AdminAuthService,key:Uint8Array,private readonly namespace:string){if(key.byteLength!==32)throw Error('评论举报后台游标配置无效');this.#key=Buffer.from(key);}
 guard(origin:unknown,csrf:unknown,cookie:string|undefined){this.auth.authorize(origin,csrf,cookie);}
 #login(v:unknown){if(typeof v!=='string'||!/^[a-z0-9][a-z0-9_.-]{2,47}$/.test(v))return fail(400);return v;}
 #sign(login:string,state:string,id:string){return createHmac('sha256',this.#key).update(JSON.stringify(['admin-comment-report-v1',this.namespace,login,state,id])).digest('hex');}
 async #identity(tx:DatabaseSqlClient,id:string,login:string){const found=await tx.query('SELECT login_name FROM admin_accounts WHERE id=$1',[id]);if((found.rows[0] as {login_name:string}).login_name!==login)return fail(412);}
 async list(cookie:string|undefined,expected:unknown,query:Record<string,unknown>){
  const raw=this.auth.readCookie(cookie);await this.auth.requirePermission(raw,'REVIEW_POSTS');const login=this.#login(expected);if(Object.keys(query).some(k=>!['state','cursor'].includes(k)))return fail(400);let state:string;try{state=decodeReportState(query.state??'SUBMITTED');}catch{return fail(400);}let after:string|null=null;
  if(query.cursor!==undefined){if(typeof query.cursor!=='string'||query.cursor.length!==101)return fail(400);const [id,sig,...extra]=query.cursor.split('.');try{after=decodeObjectId(id);}catch{return fail(400);}if(extra.length||!/^[a-f0-9]{64}$/.test(sig??'')||!timingSafeEqual(Buffer.from(sig,'hex'),Buffer.from(this.#sign(login,state,after),'hex')))return fail(400);}
  return this.auth.withPermission(raw,'REVIEW_POSTS',[],async(tx,permit)=>{await this.#identity(tx,permit.adminId,login);const rows=await tx.query(select+' WHERE k.status=$1 AND ($2::uuid IS NULL OR k.id>$2) ORDER BY k.id LIMIT 21',[state,after]);const items=(rows.rows as Row[]).slice(0,20).map(dto),last=items.at(-1),hasMore=rows.rows.length>20;return decodeAdminCommentReportPage({items,hasMore,nextCursor:hasMore&&last?last.id+'.'+this.#sign(login,state,last.id):null});});
 }
 async decide(cookie:string|undefined,expected:unknown,value:unknown,body:unknown,requestId?:string){
  const raw=this.auth.readCookie(cookie);await this.auth.requirePermission(raw,'REVIEW_POSTS',undefined,requestId);const login=this.#login(expected);let id:string,input:ReturnType<typeof decodeCommentReportDecision>;try{id=decodeObjectId(value);input=decodeCommentReportDecision(body);}catch{return fail(400);}
  const hints=await this.db.query('SELECT c.author_id,p.author_id AS post_author FROM comment_report_cases k JOIN comments c ON c.id=k.comment_id JOIN posts p ON p.id=c.post_id WHERE k.id=$1',[id]);const hint=hints.rows[0] as {author_id:string;post_author:string}|undefined;
  return this.auth.withPermission(raw,'REVIEW_POSTS',hint?[hint.author_id,hint.post_author]:[],async(tx,permit)=>{
   await this.#identity(tx,permit.adminId,login);const target=await tx.query('SELECT post_id,comment_id FROM comment_report_cases WHERE id=$1',[id]);const relation=target.rows[0] as {post_id:string;comment_id:string}|undefined;if(!relation)return fail(404);
   // Same order as submission, withdrawal and comment moderation: users, post,
   // exact comment, then report case. New reports invalidate an old case page.
   await tx.query('SELECT id FROM posts WHERE id=$1 FOR SHARE',[relation.post_id]);const comment=(await tx.query(commentSelect+' WHERE c.id=$1 FOR UPDATE OF c',[relation.comment_id])).rows[0] as CommentRow;
   const found=await tx.query(select+' WHERE k.id=$1 FOR UPDATE OF k',[id]);const row=found.rows[0] as Row;
   if(row.version+row.count-1!==input.expectedVersion||comment.version!==input.expectedCommentVersion||!['SUBMITTED','PROCESSING'].includes(row.status)||input.status===row.status)return fail(409);
   if(input.status==='ACTIONED'&&!['HIDDEN','WITHDRAWN'].includes(comment.status)){
    await commentEvent(tx,comment,'HIDDEN','hide',input.result,permit.userId,permit.adminId,requestId);
    await audit(tx,permit.adminId,permit.userId,'COMMENT_REVIEWED','SUCCESS','举报处置隐藏评论 '+comment.id,requestId);
   }
   await tx.query('UPDATE comment_report_cases SET version=version+1,status=$2,result=$3,last_admin_id=$4,updated_at=clock_timestamp() WHERE id=$1',[id,input.status,input.result,permit.adminId]);
   await tx.query('INSERT INTO comment_report_events(case_id,version,from_state,to_state,result,admin_id,request_id) VALUES($1,$2,$3,$4,$5,$6,$7)',[id,row.version+1,row.status,input.status,input.result,permit.adminId,requestId??null]);
   await audit(tx,permit.adminId,permit.userId,'COMMENT_REPORT_UPDATED','SUCCESS','评论举报案件 '+id+'：'+input.status,requestId);
   return dto((await tx.query(select+' WHERE k.id=$1',[id])).rows[0] as Row);
  },requestId);
 }
}
