import {recordPostReviewNotification} from '../notifications/notification-sources.js';
import {taxonomyColumns,taxonomyFields} from '../questions/post-taxonomy.js';
import type {TaxonomyRow} from '../questions/post-taxonomy.js';
import {publishQuestion} from '../../../worker/src/publication.mjs';
import {HttpException} from '@nestjs/common';
import {decodeObjectId,decodePostReviewDecision,decodePostReviewItem,decodePostReviewPage,decodePostReviewState,POST_REVIEW_ACTIONS,decodePostDocument} from '@lumi/contracts';
import type {PostReviewAction,PostReviewState} from '@lumi/contracts';
import type {DatabaseSqlClient} from '@lumi/database';
import type {AuthDatabase} from '../identity/auth-types.js';
import {audit} from './admin-service.js';
import type {AdminAuthService} from './admin-service.js';

const fail=(status:number):never=>{throw new HttpException('帖子审核请求未完成',status);};
type Row=TaxonomyRow&{type:import('@lumi/contracts').CommunityPostType;template_data:Record<string,string>;id:string;post_id:string;author_id:string;revision_no:number;latest_revision:number;published_revision:number|null;version:number;state:PostReviewState;last_reason:string|null;created_at:Date;updated_at:Date;title:string;plain_text:string;version_label:string;media_id:string|null;media_ids:string[];body_json:unknown;doc_schema_version:number;media_checked:boolean;history:{action:string;reason:string;createdAt:string}[]};
const select=`SELECT c.*,p.type,r.template_data,${taxonomyColumns},p.author_id,p.revision AS latest_revision,p.published_revision,r.title,r.plain_text,r.version_label,r.body_json,r.doc_schema_version,m.id AS media_id,COALESCE((SELECT jsonb_agg(id ORDER BY position) FROM question_images WHERE post_id=p.id),'[]'::jsonb) AS media_ids,
 (NOT EXISTS(SELECT 1 FROM question_images mi WHERE mi.post_id=p.id AND (mi.width IS NULL OR mi.display_bytes IS NULL OR mi.status NOT IN ('PROCESSING','READY')))) AS media_checked,
 COALESCE((SELECT jsonb_agg(jsonb_build_object('action',e.action,'reason',e.reason,'createdAt',e.created_at) ORDER BY e.version DESC)
  FROM (SELECT action,reason,created_at,version FROM post_review_events WHERE case_id=c.id ORDER BY version DESC LIMIT 10) e),'[]'::jsonb) AS history
 FROM post_review_cases c JOIN posts p ON p.id=c.post_id JOIN users u ON u.id=p.author_id
 JOIN post_revisions r ON r.post_id=c.post_id AND r.revision_no=c.revision_no LEFT JOIN question_images m ON m.post_id=p.id AND m.position=0
 WHERE u.status='ACTIVE' AND u.deleted_at IS NULL AND p.status<>'DELETED'`;
const dto=(row:Row)=>decodePostReviewItem({id:row.id,postId:row.post_id,authorId:row.author_id,revision:row.revision_no,version:row.version,state:row.state,lastReason:row.last_reason,createdAt:new Date(row.created_at).toISOString(),updatedAt:new Date(row.updated_at).toISOString(),question:{type:row.type,...row.template_data,...taxonomyFields(row),title:row.title,body:row.plain_text,version:row.version_label,...(row.media_ids.length===1?{mediaId:row.media_ids[0]}:row.media_ids.length?{mediaIds:row.media_ids}:{}),...(row.doc_schema_version===1?{document:decodePostDocument(row.body_json,row.media_ids)}:{})},history:row.history.map(event=>({...event,createdAt:new Date(event.createdAt).toISOString()}))});
export class AdminPostReviewService{
  constructor(private readonly db:AuthDatabase,private readonly auth:AdminAuthService){}
  guard(origin:unknown,csrf:unknown,cookie:string|undefined){this.auth.authorize(origin,csrf,cookie);}
  #login(value:unknown){if(typeof value!=='string'||! /^[a-z0-9][a-z0-9_.-]{2,47}$/.test(value))return fail(400);return value;}
  async #identity(tx:DatabaseSqlClient,adminId:string,expected:string){const row=await tx.query('SELECT login_name FROM admin_accounts WHERE id=$1',[adminId]);if((row.rows[0] as {login_name:string}|undefined)?.login_name!==expected)return fail(412);}
  async list(cookie:string|undefined,expected:unknown,query:Record<string,unknown>){
    const raw=this.auth.readCookie(cookie);await this.auth.requirePermission(raw,'REVIEW_POSTS');
    if(Object.keys(query).some(key=>!['state','cursor'].includes(key)))return fail(400);
    const login=this.#login(expected);let state:PostReviewState;try{state=decodePostReviewState(query.state??'PENDING_REVIEW');}catch{return fail(400);}
    const after=query.cursor===undefined?null:this.auth.parsePostReviewCursor(query.cursor,state,login);if(query.cursor!==undefined&&!after)return fail(400);
    return this.auth.withPermission(raw,'REVIEW_POSTS',[],async(tx,permit)=>{
      await this.#identity(tx,permit.adminId,login);
      const result=await tx.query(select+' AND (c.revision_no=p.revision OR c.revision_no=p.published_revision) AND c.state=$1 AND ($2::uuid IS NULL OR c.id>$2::uuid) ORDER BY c.id LIMIT 21',[state,after]);
      const items=(result.rows as Row[]).slice(0,20).map(dto),hasMore=result.rows.length>20,last=items.at(-1);
      return decodePostReviewPage({items,hasMore,nextCursor:hasMore&&last?this.auth.postReviewCursor(last.id,state,login):null});
    });
  }
  async #withCase<T>(cookie:string|undefined,expected:unknown,value:unknown,run:(tx:DatabaseSqlClient,row:Row,permit:{adminId:string;userId:string})=>Promise<T>,requestId?:string){
    const raw=this.auth.readCookie(cookie);await this.auth.requirePermission(raw,'REVIEW_POSTS',undefined,requestId);
    const login=this.#login(expected);let id:string;try{id=decodeObjectId(value);}catch{return fail(404);}
    const found=await this.db.query('SELECT p.author_id FROM post_review_cases c JOIN posts p ON p.id=c.post_id WHERE c.id=$1',[id]);
    const owner=(found.rows[0] as {author_id:string}|undefined)?.author_id;
    return this.auth.withPermission(raw,'REVIEW_POSTS',owner?[owner]:[],async(tx,permit)=>{
      await this.#identity(tx,permit.adminId,login);
      const result=await tx.query(select+' AND c.id=$1 FOR UPDATE OF p,c',[id]);if(!result.rows.length)return fail(404);
      return run(tx,result.rows[0] as Row,permit);
    },requestId);
  }
  decide(cookie:string|undefined,expected:unknown,id:string,action:unknown,body:unknown,requestId?:string){
    let input:ReturnType<typeof decodePostReviewDecision>;try{input=decodePostReviewDecision(body);if(!POST_REVIEW_ACTIONS.includes(action as PostReviewAction))return fail(400);}catch{return fail(400);}
    const operation=action as PostReviewAction;
    return this.#withCase(cookie,expected,id,async(tx,row,permit)=>{
      if(row.version!==input.expectedVersion)return fail(409);
      if(operation!=='hide'&&row.revision_no!==row.latest_revision)return fail(409);
      const allowed=operation==='approve'||operation==='reject'?row.state==='PENDING_REVIEW':operation==='hide'?row.state!=='HIDDEN':row.state==='HIDDEN';if(!allowed)return fail(409);
      if(operation==='approve'&&row.media_id&&!row.media_checked)return fail(422);
      if(operation==='hide'){await hideReportedPost(tx,row.post_id,permit,input.reason,requestId,row.id);const result=await tx.query(select+' AND c.id=$1',[row.id]);return dto(result.rows[0] as Row);}
      const state:PostReviewState=operation==='approve'?'APPROVED':operation==='reject'?'REJECTED':'PENDING_REVIEW';
      const postStatus=state==='APPROVED'?'PENDING_REVIEW':state;
      // Publication and review commit atomically before downstream work.
      // Restore the post first, so the locked case remains aligned on the next read.
      if(operation!=='approve')await tx.query("UPDATE posts SET status=CASE WHEN $2='REJECTED' AND published_revision IS NOT NULL THEN 'PUBLISHED' ELSE $2 END,published_revision=CASE WHEN $2='PENDING_REVIEW' THEN NULL ELSE published_revision END,updated_at=clock_timestamp() WHERE id=$1",[row.post_id,postStatus]);
      await tx.query('UPDATE post_review_cases SET version=version+1,state=$2,last_reason=$3,last_admin_id=$4,updated_at=clock_timestamp() WHERE id=$1',[row.id,state,input.reason,permit.adminId]);
      await tx.query(`INSERT INTO post_review_events(case_id,version,action,from_state,to_state,reason,admin_id,request_id) VALUES($1,$2,$3,$4,$5,$6,$7,$8)`,[row.id,row.version+1,operation,row.state,state,input.reason,permit.adminId,requestId??null]);
      const actions={approve:'POST_REVIEW_APPROVED',reject:'POST_REVIEW_REJECTED',hide:'POST_REVIEW_HIDDEN',restore:'POST_REVIEW_RESTORED'} as const;
      await audit(tx,permit.adminId,permit.userId,actions[operation],'SUCCESS',`帖子 ${row.post_id} 修订${row.revision_no}：${[...input.reason].slice(0,180).join('')}`,requestId,{pendingReview:row.state==='PENDING_REVIEW'},{pendingReview:state==='PENDING_REVIEW'});
      if(operation==='approve')await publishQuestion(tx,row.post_id);
      if(state==='APPROVED'||state==='REJECTED')await recordPostReviewNotification(tx,row.id,row.version+1,state);
      const result=await tx.query(select+' AND c.id=$1',[row.id]);return dto(result.rows[0] as Row);
    },requestId);
  }
  preview(cookie:string|undefined,expected:unknown,id:string,position:unknown='0'){if(typeof position!=='string'||! /^[0-8]$/.test(position))return fail(404);return this.#withCase(cookie,expected,id,async(tx,row)=>{
    if(!row.media_id||!row.media_checked)return fail(404);
    const image=await tx.query('SELECT display_bytes FROM question_images WHERE post_id=$1 AND position=$2',[row.post_id,Number(position)]);
    const bytes=(image.rows[0] as {display_bytes:Uint8Array}|undefined)?.display_bytes;if(!bytes)return fail(404);return Buffer.from(bytes);
  });}
}

export async function hideReportedPost(tx:DatabaseSqlClient,postId:string,permit:{adminId:string;userId:string},reason:string,requestId?:string,selectedCaseId?:string){
 const found=await tx.query('SELECT status,revision,published_revision FROM posts WHERE id=$1 FOR UPDATE',[postId]);
 const post=found.rows[0] as {status:string;revision:number;published_revision:number|null}|undefined;if(!post)return fail(404);
 if(post.status==='DELETED')return;
 const cases=await tx.query("SELECT id,version,state FROM post_review_cases WHERE post_id=$1 AND (revision_no=$2 OR revision_no=$3 OR id=$4::uuid) ORDER BY revision_no FOR UPDATE",[postId,post.revision,post.published_revision,selectedCaseId??null]);
 await tx.query("UPDATE posts SET status='HIDDEN',published_revision=NULL,updated_at=clock_timestamp() WHERE id=$1",[postId]);
 for(const row of cases.rows as {id:string;version:number;state:string}[]){
  if(row.state==='HIDDEN')continue;
  await tx.query("UPDATE post_review_cases SET state='HIDDEN',version=version+1,last_reason=$2,last_admin_id=$3,updated_at=clock_timestamp() WHERE id=$1",[row.id,reason,permit.adminId]);
  await tx.query("INSERT INTO post_review_events(case_id,version,action,from_state,to_state,reason,admin_id,request_id) VALUES($1,$2,'hide',$3,'HIDDEN',$4,$5,$6)",[row.id,row.version+1,row.state,reason,permit.adminId,requestId??null]);
 }
 await audit(tx,permit.adminId,permit.userId,'POST_REVIEW_HIDDEN','SUCCESS','隐藏帖子 '+postId+' 及当前公开／最新修订',requestId);
}
