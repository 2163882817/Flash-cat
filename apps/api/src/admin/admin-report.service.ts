import {HttpException} from '@nestjs/common';
import {createHmac,timingSafeEqual} from 'node:crypto';
import {decodeObjectId,decodeReportState,decodePostReportDecision,decodeAdminReportCase,decodeAdminReportPage,decodePostDocument} from '@lumi/contracts';
import type {AuthDatabase} from '../identity/auth-types.js';
import {audit} from './admin-service.js';
import type {AdminAuthService} from './admin-service.js';
import {hideReportedPost} from './admin-post-review.js';
const fail=(status:number):never=>{throw new HttpException('举报处理未完成',status);};
const select=`SELECT c.*,p.type,p.revision AS latest_revision,p.published_revision,r.title,r.plain_text,r.body_json,r.doc_schema_version,COALESCE((SELECT jsonb_agg(id ORDER BY position) FROM question_images WHERE post_id=p.id),'[]'::jsonb) AS images,pr.id AS review_case_id,
 (SELECT count(*)::int FROM post_reports WHERE case_id=c.id) AS count,
 COALESCE((SELECT jsonb_agg(jsonb_build_object('reason',s.reason,'details',s.details,'evidence',s.evidence)) FROM (SELECT reason,details,evidence FROM post_reports WHERE case_id=c.id ORDER BY created_at DESC,id LIMIT 20) s),'[]'::jsonb) AS submissions
 FROM post_report_cases c JOIN posts p ON p.id=c.post_id JOIN post_revisions r ON r.post_id=c.post_id AND r.revision_no=c.revision_no JOIN post_review_cases pr ON pr.post_id=c.post_id AND pr.revision_no=c.revision_no`;
type Row={type:import('@lumi/contracts').CommunityPostType;id:string;post_id:string;revision_no:number;latest_revision:number;published_revision:number|null;version:number;status:string;result:string|null;created_at:Date;updated_at:Date;title:string;plain_text:string;body_json:unknown;doc_schema_version:number;images:string[];review_case_id:string;count:number;submissions:unknown[]};
const dto=(r:Row)=>decodeAdminReportCase({type:r.type,id:r.id,postId:r.post_id,version:r.version+r.count-1,status:r.status,result:r.result,createdAt:new Date(r.created_at).toISOString(),updatedAt:new Date(r.updated_at).toISOString(),title:r.title,body:r.plain_text,images:r.images,...(r.doc_schema_version===1?{document:decodePostDocument(r.body_json,r.images)}:{}),reviewCaseId:r.review_case_id,revision:r.revision_no,publishedRevision:r.published_revision,latestRevision:r.latest_revision,count:r.count,submissions:r.submissions});
export class AdminReportService{
 readonly #key:Buffer;
 constructor(private readonly db:AuthDatabase,private readonly auth:AdminAuthService,key:Uint8Array,private readonly namespace:string){if(key.byteLength!==32)throw Error('举报后台游标配置无效');this.#key=Buffer.from(key);}
 guard(origin:unknown,csrf:unknown,cookie:string|undefined){this.auth.authorize(origin,csrf,cookie);}
 #login(v:unknown){if(typeof v!=='string'||! /^[a-z0-9][a-z0-9_.-]{2,47}$/.test(v))return fail(400);return v;}
 #sign(login:string,state:string,id:string){return createHmac('sha256',this.#key).update(JSON.stringify(['admin-report-cursor-v1',this.namespace,login,state,id])).digest('hex');}
 async list(cookie:string|undefined,expected:unknown,query:Record<string,unknown>){
  const raw=this.auth.readCookie(cookie);await this.auth.requirePermission(raw,'REVIEW_POSTS');const login=this.#login(expected);if(Object.keys(query).some(k=>!['state','cursor'].includes(k)))return fail(400);
  let state:string;try{state=decodeReportState(query.state??'SUBMITTED');}catch{return fail(400);}let after:string|null=null;
  if(query.cursor!==undefined){if(typeof query.cursor!=='string'||query.cursor.length!==101)return fail(400);const [id,signature]=query.cursor.split('.');try{after=decodeObjectId(id);}catch{return fail(400);}if(!/^[a-f0-9]{64}$/.test(signature??'')||!timingSafeEqual(Buffer.from(signature,'hex'),Buffer.from(this.#sign(login,state,after),'hex')))return fail(400);}
  return this.auth.withPermission(raw,'REVIEW_POSTS',[],async(tx,permit)=>{
   const identity=await tx.query('SELECT login_name FROM admin_accounts WHERE id=$1',[permit.adminId]);if((identity.rows[0] as {login_name:string}).login_name!==login)return fail(412);
   const rows=await tx.query(select+' WHERE c.status=$1 AND ($2::uuid IS NULL OR c.id>$2::uuid) ORDER BY c.id LIMIT 21',[state,after]);const items=(rows.rows as Row[]).slice(0,20).map(dto),hasMore=rows.rows.length>20,last=items.at(-1);
   return decodeAdminReportPage({items,hasMore,nextCursor:hasMore&&last?last.id+'.'+this.#sign(login,state,last.id):null});
  });
 }
 async decide(cookie:string|undefined,expected:unknown,value:unknown,body:unknown,requestId?:string){
  const raw=this.auth.readCookie(cookie);await this.auth.requirePermission(raw,'REVIEW_POSTS',undefined,requestId);const login=this.#login(expected);
  let id:string,input:ReturnType<typeof decodePostReportDecision>;try{id=decodeObjectId(value);input=decodePostReportDecision(body);}catch{return fail(400);}
  const found=await this.db.query('SELECT p.author_id FROM post_report_cases c JOIN posts p ON p.id=c.post_id WHERE c.id=$1',[id]);const owner=(found.rows[0] as {author_id:string}|undefined)?.author_id;
  return this.auth.withPermission(raw,'REVIEW_POSTS',owner?[owner]:[],async(tx,permit)=>{
   const identity=await tx.query('SELECT login_name FROM admin_accounts WHERE id=$1',[permit.adminId]);if((identity.rows[0] as {login_name:string}).login_name!==login)return fail(412);
   // Same order as submission and ordinary post decisions: users, post/review, report case.
   await tx.query('SELECT p.id FROM posts p JOIN post_report_cases c ON c.post_id=p.id WHERE c.id=$1 FOR UPDATE OF p',[id]);
   const rows=await tx.query(select+' WHERE c.id=$1 FOR UPDATE OF c',[id]);if(!rows.rows.length)return fail(404);const row=rows.rows[0] as Row;
   if(row.version+row.count-1!==input.expectedVersion||!['SUBMITTED','PROCESSING'].includes(row.status)||input.status===row.status)return fail(409);
   if(input.status==='ACTIONED')await hideReportedPost(tx,row.post_id,permit,input.result,requestId);
   await tx.query('UPDATE post_report_cases SET version=version+1,status=$2,result=$3,last_admin_id=$4,updated_at=clock_timestamp() WHERE id=$1',[id,input.status,input.result,permit.adminId]);
   await tx.query('INSERT INTO report_case_events(case_id,version,from_state,to_state,result,admin_id,request_id) VALUES($1,$2,$3,$4,$5,$6,$7)',[id,row.version+1,row.status,input.status,input.result,permit.adminId,requestId??null]);
   await audit(tx,permit.adminId,permit.userId,'REPORT_CASE_UPDATED','SUCCESS','帖子举报案件 '+id+'：'+input.status,requestId);
   const result=await tx.query(select+' WHERE c.id=$1',[id]);return dto(result.rows[0] as Row);
  },requestId);
 }
}
