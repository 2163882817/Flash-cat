import {HttpException} from '@nestjs/common';
import {createHash,createHmac,randomUUID,timingSafeEqual} from 'node:crypto';
import {decodeObjectId,decodeIdempotencyKey,decodeCommentInput,decodeCommentVersion,decodeCommentItem,decodeCommentPage,decodeCommentAppealInput,decodeCommentAppeal,decodeCommentAppealPage} from '@lumi/contracts';
import type {CommentItem,CommentState} from '@lumi/contracts';
import type {DatabaseSqlClient} from '@lumi/database';
import type {AuthDatabase} from '../identity/auth-types.js';
import type {EmailAuthService} from '../identity/email-auth.js';
import type {PublicQuestionService} from '../questions/public-question.service.js';
const fail=(status:number):never=>{throw new HttpException('评论请求未完成',status);};
export interface CommentRow {id:string;post_id:string;author_id:string;parent_id:string|null;root_id:string|null;version:number;status:CommentState;created_at:Date;sequence:string;body:string;nickname:string|null;visible:boolean;last_reason:string|null;reply_nickname:string|null;media_ids?:string[]}
export const commentSelect=`SELECT c.id,c.post_id,c.author_id,c.parent_id,c.root_id,c.version,c.status,c.created_at,c.updated_at,c.published_at,c.last_reason,c.sequence::text AS sequence,r.body,(SELECT COALESCE(jsonb_agg(m.id ORDER BY m.position),'[]'::jsonb) FROM comment_images m WHERE m.comment_id=c.id) AS media_ids,
 (SELECT pp.nickname FROM profiles pr JOIN profile_publications pp ON pp.id=pr.public_revision_id AND pp.user_id=pr.user_id WHERE pr.user_id=c.author_id) AS nickname,
 (c.status='PUBLISHED' AND u.status='ACTIVE' AND u.deleted_at IS NULL) AS visible
 FROM comments c JOIN comment_revisions r ON r.comment_id=c.id AND r.revision_no=c.revision_no JOIN users u ON u.id=c.author_id`;
export function commentDto(row:CommentRow,mode:'public'|'own'|'admin'='public'):CommentItem {
 const hidden=mode==='public'?!row.visible:['HIDDEN','WITHDRAWN'].includes(row.status);
 return decodeCommentItem({id:row.id,postId:row.post_id,parentId:row.parent_id,rootId:row.root_id,version:row.version,status:mode==='public'?(hidden?'UNAVAILABLE':'PUBLISHED'):row.status,createdAt:new Date(row.created_at).toISOString(),...(mode==='own'?{reason:row.last_reason}:{}),...(!hidden?{body:row.body,...(row.media_ids?.length?{mediaIds:row.media_ids}:{}),author:{userId:row.author_id,nickname:row.nickname},...(row.parent_id?{replyTo:{id:row.parent_id,nickname:row.reply_nickname??null}}:{}),...(mode==='own'?{reason:row.last_reason}:{})}:{})});
}
export async function commentEvent(tx:DatabaseSqlClient,row:CommentRow,state:CommentState,action:string,reason:string,actor:string,adminId?:string,requestId?:string){
 await tx.query("UPDATE comments SET status=$2::varchar,version=version+1,last_reason=$3,published_at=CASE WHEN $2::varchar='PUBLISHED' THEN COALESCE(published_at,clock_timestamp()) ELSE published_at END,updated_at=clock_timestamp() WHERE id=$1",[row.id,state,reason]);
 await tx.query('INSERT INTO comment_review_events(comment_id,version,action,from_state,to_state,reason,actor_user_id,admin_id,request_id) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)',[row.id,row.version+1,action,row.status,state,reason,actor,adminId??null,requestId??null]);
}
export class CommentService {
 readonly #key:Buffer;
 constructor(private readonly db:AuthDatabase,private readonly auth:EmailAuthService,private readonly posts:PublicQuestionService,key:Uint8Array,private readonly namespace:string){if(key.byteLength!==32)throw Error('评论游标配置无效');this.#key=Buffer.from(key);}
 guard(origin:unknown,csrf:unknown,cookie:string|undefined){this.auth.authorize(origin,csrf,cookie);}
 async #appealActor<T>(cookie:string|undefined,expected:unknown,run:(tx:DatabaseSqlClient,owner:string)=>Promise<T>){
  const raw=this.auth.readCookie(cookie,'lumi_session'),first=await this.auth.session(raw);if(!first)return fail(401);const owner=this.#id(expected);if(first.id!==owner)return fail(412);
  return this.db.transaction(async tx=>{await tx.query('SELECT id FROM users WHERE id=$1 FOR UPDATE',[owner]);const current=await this.auth.session(raw,tx,true);if(!current)return fail(401);if(current.id!==owner)return fail(412);return run(tx,owner);});
 }
 appealTarget(cookie:string|undefined,expected:unknown,value:unknown){return this.#appealActor(cookie,expected,async(tx,owner)=>{const id=this.#id(value),found=await tx.query(commentSelect+' WHERE c.id=$1 AND c.author_id=$2',[id,owner]);if(!found.rows.length)return fail(404);return commentDto(found.rows[0] as CommentRow,'own');});}
 #appealDto(value:unknown){const row=value as Record<string,unknown>;return decodeCommentAppeal({id:row.id,commentId:row.comment_id,postId:row.post_id,decisionVersion:row.decision_version,status:row.status,reason:row.reason,decisionReason:row.decision_reason,result:row.result,createdAt:new Date(row.created_at as Date).toISOString(),updatedAt:new Date(row.updated_at as Date).toISOString()});}
 submitAppeal(cookie:string|undefined,expected:unknown,value:unknown,body:unknown){return this.#appealActor(cookie,expected,async(tx,owner)=>{
  const id=this.#id(value);let input:ReturnType<typeof decodeCommentAppealInput>;try{input=decodeCommentAppealInput(body);}catch{return fail(400);}
  const found=await tx.query(commentSelect+' WHERE c.id=$1 AND c.author_id=$2 FOR UPDATE OF c',[id,owner]);const row=found.rows[0] as CommentRow|undefined;if(!row)return fail(404);
  // A durable per-decision receipt makes uncertain network retries safe even after later moderation.
  const old=await tx.query('SELECT a.*,c.post_id FROM comment_appeals a JOIN comments c ON c.id=a.comment_id WHERE a.comment_id=$1 AND a.decision_version=$2 AND a.author_id=$3',[id,input.expectedVersion,owner]);
  if(old.rows.length){if((old.rows[0] as {reason:string}).reason!==input.reason)return fail(409);return this.#appealDto(old.rows[0]);}
  if(row.version!==input.expectedVersion||!['REJECTED','HIDDEN'].includes(row.status))return fail(409);
  const rate=await tx.query("SELECT count(*)::int AS count FROM comment_appeals WHERE author_id=$1 AND created_at>clock_timestamp()-interval '1 minute'",[owner]);if(Number((rate.rows[0] as {count:number}).count)>=5)return fail(429);
  const event=await tx.query("SELECT reason FROM comment_review_events WHERE comment_id=$1 AND version=$2 AND to_state=$3 AND action IN ('reject','hide')",[id,row.version,row.status]);if(!event.rows.length)return fail(409);
  const inserted=await tx.query('INSERT INTO comment_appeals(comment_id,author_id,decision_version,reason,decision_reason) VALUES($1,$2,$3,$4,$5) RETURNING *',[id,owner,row.version,input.reason,(event.rows[0] as {reason:string}).reason]);return this.#appealDto({...inserted.rows[0] as Record<string,unknown>,post_id:row.post_id});
 });}
 listAppeals(cookie:string|undefined,expected:unknown,query:Record<string,unknown>){return this.#appealActor(cookie,expected,async(tx,owner)=>{
  if(Object.keys(query).some(k=>k!=='cursor'))return fail(400);const after=this.after(query.cursor,['appeals',owner]);const found=await tx.query('SELECT a.*,c.post_id,a.sequence::text AS sequence FROM comment_appeals a JOIN comments c ON c.id=a.comment_id WHERE a.author_id=$1 AND ($2::bigint IS NULL OR a.sequence>$2) ORDER BY a.sequence LIMIT 21',[owner,after]);const rows=found.rows.slice(0,20),last=rows.at(-1) as {sequence:string}|undefined,hasMore=found.rows.length>20;return decodeCommentAppealPage({items:rows.map(row=>this.#appealDto(row)),hasMore,nextCursor:hasMore&&last?this.cursor(last.sequence,['appeals',owner]):null});
 });}
 #id(v:unknown){try{return decodeObjectId(v);}catch{return fail(400);}}
 #sign(parts:unknown[]){return createHmac('sha256',this.#key).update(JSON.stringify(['comments-v1',this.namespace,...parts])).digest('hex');}
 cursor(sequence:string,scope:unknown[]){return sequence+'.'+this.#sign([...scope,sequence]);}
 after(value:unknown,scope:unknown[]){if(value===undefined)return null;if(typeof value!=='string'||value.length>90)return fail(400);const [seq,sig,...extra]=value.split('.');if(extra.length||!/^[1-9]\d{0,18}$/.test(seq)||BigInt(seq)>9223372036854775807n||!/^[a-f0-9]{64}$/.test(sig??'')||!timingSafeEqual(Buffer.from(sig,'hex'),Buffer.from(this.#sign([...scope,seq]),'hex')))return fail(400);return seq;}
 async #actor<T>(cookie:string|undefined,expected:unknown,postId:string,related:string[],run:(tx:DatabaseSqlClient,owner:string)=>Promise<T>){
  const owner=this.#id(expected),raw=this.auth.readCookie(cookie,'lumi_session'),first=await this.auth.session(raw);if(!first)return fail(401);if(first.id!==owner)return fail(412);
  const authors=await this.db.query('SELECT author_id FROM posts WHERE id=$1 UNION SELECT author_id FROM comments WHERE id=ANY($2::uuid[])',[postId,related]);
  const ids=[...new Set([owner,...authors.rows.map(row=>(row as {author_id:string}).author_id)])].sort();
  return this.db.transaction(async tx=>{await tx.query('SELECT id FROM users WHERE id=ANY($1::uuid[]) ORDER BY id FOR UPDATE',[ids]);const current=await this.auth.session(raw,tx,true);if(!current)return fail(401);if(current.id!==owner)return fail(412);return run(tx,owner);});
 }
 async #post(tx:DatabaseSqlClient,id:string){await tx.query('SELECT id FROM posts WHERE id=$1 FOR SHARE',[id]);return this.posts.read(id,tx);}
 async #blocked(tx:DatabaseSqlClient,owner:string,targets:string[]){const result=await tx.query('SELECT id FROM blocks WHERE (blocker_id=$1 AND blocked_id=ANY($2::uuid[])) OR (blocked_id=$1 AND blocker_id=ANY($2::uuid[])) LIMIT 1',[owner,targets]);if(result.rows.length)return fail(403);}
 async submit(cookie:string|undefined,value:unknown,body:unknown,rawKey:unknown,expected:unknown){
  const postId=this.#id(value);let input:ReturnType<typeof decodeCommentInput>,key:string;try{input=decodeCommentInput(body);key=decodeIdempotencyKey(rawKey);}catch{return fail(400);}
  const hash=createHash('sha256').update(JSON.stringify([postId,input])).digest('hex');
  // Parent/root authors are immutable; acquire all relationship locks before the post.
  const parent=input.parentId?await this.db.query('SELECT root_id FROM comments WHERE id=$1',[input.parentId]):{rows:[]};
  const root=(parent.rows[0] as {root_id:string|null}|undefined)?.root_id;
  return this.#actor(cookie,expected,postId,[...(input.parentId?[input.parentId]:[]),...(root?[root]:[])],async(tx,owner)=>{
   await this.#post(tx,postId);
   await tx.query('DELETE FROM comment_submission_keys WHERE author_id=$1 AND key=$2 AND expires_at<=clock_timestamp()',[owner,key]);
   const old=await tx.query('SELECT request_hash,comment_id FROM comment_submission_keys WHERE author_id=$1 AND key=$2',[owner,key]);
   if(old.rows.length){const saved=old.rows[0] as {request_hash:string;comment_id:string};if(saved.request_hash!==hash)return fail(409);return commentDto((await tx.query(commentSelect+' WHERE c.id=$1',[saved.comment_id])).rows[0] as CommentRow,'own');}
   const restricted=await tx.query("SELECT id FROM user_sanctions WHERE user_id=$1 AND kind IN ('MUTE','RESTRICT_INTERACTION') AND lifted_at IS NULL AND (permanent OR expires_at>clock_timestamp()) LIMIT 1",[owner]);
   if(restricted.rows.length)return fail(403);
   const post=await tx.query('SELECT author_id FROM posts WHERE id=$1',[postId]);let rootId:string|null=null;
   const targets=[(post.rows[0] as {author_id:string}).author_id];
   if(input.parentId){
    const found=await tx.query(commentSelect+' WHERE c.id=$1 AND c.post_id=$2 FOR SHARE OF c',[input.parentId,postId]);const p=found.rows[0] as CommentRow|undefined;if(!p||!p.visible)return fail(404);
    rootId=p.root_id??p.id;targets.push(p.author_id);
    const rootRow=await tx.query(commentSelect+' WHERE c.id=$1 AND c.post_id=$2 AND c.parent_id IS NULL FOR SHARE OF c',[rootId,postId]);const r=rootRow.rows[0] as CommentRow|undefined;if(!r||!r.visible)return fail(404);targets.push(r.author_id);
   }
   await this.#blocked(tx,owner,targets);
   const rate=await tx.query("SELECT count(*)::int AS count FROM comments WHERE author_id=$1 AND created_at>clock_timestamp()-interval '1 minute'",[owner]);if(Number((rate.rows[0] as {count:number}).count)>=10)return fail(429);
   const id=randomUUID();await tx.query('INSERT INTO comments(id,post_id,author_id,parent_id,root_id) VALUES($1,$2,$3,$4,$5)',[id,postId,owner,input.parentId??null,rootId]);
   await tx.query('INSERT INTO comment_revisions(comment_id,body) VALUES($1,$2)',[id,input.body]);
   for(const [position,mediaId] of (input.mediaIds??[]).entries()){
    const linked=await tx.query(`UPDATE comment_images SET comment_id=$2,position=$3 WHERE id=$1 AND owner_id=$4 AND comment_id IS NULL AND cleanup_at>clock_timestamp() AND status='PROCESSING' AND width IS NOT NULL AND display_bytes IS NOT NULL RETURNING id`,[mediaId,id,position,owner]);if(linked.rows.length!==1)return fail(422);
   }
   await tx.query("INSERT INTO comment_submission_keys(author_id,key,request_hash,comment_id,expires_at) VALUES($1,$2,$3,$4,clock_timestamp()+interval '24 hours')",[owner,key,hash,id]);
   return commentDto((await tx.query(commentSelect+' WHERE c.id=$1',[id])).rows[0] as CommentRow,'own');
  });
 }
 async #page(tx:DatabaseSqlClient,id:string,query:Record<string,unknown>,owner?:string,mine=false){
  if(Object.keys(query).some(k=>!(mine?['cursor']:['cursor','root']).includes(k)))return fail(400);
  const root=query.root===undefined?null:this.#id(query.root),after=this.after(query.cursor,[id,root,owner??null,mine]);await this.#post(tx,id);
  if(root){const exists=await tx.query('SELECT id FROM comments WHERE id=$1 AND post_id=$2 AND parent_id IS NULL AND published_at IS NOT NULL',[root,id]);if(!exists.rows.length)return fail(404);}
  const rows=await tx.query(`SELECT q.*,
   (q.visible AND ($4::uuid IS NULL OR NOT EXISTS(SELECT 1 FROM blocks b WHERE (b.blocker_id=$4 AND b.blocked_id=q.author_id) OR (b.blocked_id=$4 AND b.blocker_id=q.author_id)))) AS visible,
   (SELECT pp.nickname FROM comments pc JOIN users pu ON pu.id=pc.author_id JOIN profiles pr ON pr.user_id=pu.id JOIN profile_publications pp ON pp.id=pr.public_revision_id AND pp.user_id=pu.id WHERE pc.id=q.parent_id AND pc.status='PUBLISHED' AND pu.status='ACTIVE' AND pu.deleted_at IS NULL AND ($4::uuid IS NULL OR NOT EXISTS(SELECT 1 FROM blocks b WHERE (b.blocker_id=$4 AND b.blocked_id=pc.author_id) OR (b.blocked_id=$4 AND b.blocker_id=pc.author_id)))) AS reply_nickname
   FROM (${commentSelect}) q WHERE q.post_id=$1 AND ($2::bigint IS NULL OR q.sequence::bigint>$2)
   AND ${mine?'q.author_id=$4 AND $3::uuid IS NULL':"q.published_at IS NOT NULL AND (($3::uuid IS NULL AND q.parent_id IS NULL) OR q.root_id=$3)"}
   ORDER BY q.sequence::bigint LIMIT 21`,[id,after,root,owner??null]);
  const visible=(rows.rows as CommentRow[]).slice(0,20),last=visible.at(-1),hasMore=rows.rows.length>20;
  return decodeCommentPage({items:visible.map(row=>commentDto(row,mine?'own':'public')),hasMore,nextCursor:hasMore&&last?this.cursor(last.sequence,[id,root,owner??null,mine]):null});
 }
 async list(value:unknown,query:Record<string,unknown>){const id=this.#id(value),found=await this.db.query('SELECT author_id FROM posts WHERE id=$1',[id]);const author=(found.rows[0] as {author_id:string}|undefined)?.author_id;return this.db.transaction(async tx=>{if(author)await tx.query('SELECT id FROM users WHERE id=$1 FOR SHARE',[author]);return this.#page(tx,id,query);});}
 listPersonal(cookie:string|undefined,expected:unknown,value:unknown,query:Record<string,unknown>,mine=false){const id=this.#id(value);return this.#actor(cookie,expected,id,[],(tx,owner)=>this.#page(tx,id,query,owner,mine));}
 async image(value:unknown,position:unknown,cookie?:string,expected?:unknown){const id=this.#id(value);if(typeof position!=='string'||!/^[0-2]$/.test(position))return fail(404);const hint=await this.db.query('SELECT c.post_id,c.author_id,p.author_id AS post_author FROM comments c JOIN posts p ON p.id=c.post_id WHERE c.id=$1',[id]);const row=hint.rows[0] as {post_id:string;author_id:string;post_author:string}|undefined;if(!row)return fail(404);
  const read=async(tx:DatabaseSqlClient,owner?:string)=>{await this.#post(tx,row.post_id);const found=await tx.query(commentSelect+' WHERE c.id=$1 FOR SHARE OF c',[id]);const c=found.rows[0] as CommentRow;if(!c||['HIDDEN','WITHDRAWN'].includes(c.status)||(!c.visible&&c.author_id!==owner))return fail(404);if(owner)await this.#blocked(tx,owner,[c.author_id,row.post_author]);const image=await tx.query('SELECT display_bytes FROM comment_images WHERE comment_id=$1 AND position=$2',[id,Number(position)]);const bytes=(image.rows[0] as {display_bytes:Uint8Array}|undefined)?.display_bytes;if(!bytes)return fail(404);return Buffer.from(bytes);};
  if(expected!==undefined)return this.#actor(cookie,expected,row.post_id,[id],(tx,owner)=>read(tx,owner));return this.db.transaction(async tx=>{const authors=await tx.query('SELECT author_id FROM posts WHERE id=$1',[row.post_id]);const ids=[row.author_id,...authors.rows.map(r=>(r as {author_id:string}).author_id)].sort();await tx.query('SELECT id FROM users WHERE id=ANY($1::uuid[]) ORDER BY id FOR SHARE',[ids]);return read(tx);});
 }
 async withdraw(cookie:string|undefined,expected:unknown,value:unknown,body:unknown){
  const id=this.#id(value);let input:ReturnType<typeof decodeCommentVersion>;try{input=decodeCommentVersion(body);}catch{return fail(400);}
  const target=await this.db.query('SELECT post_id FROM comments WHERE id=$1',[id]);const row=target.rows[0] as {post_id:string}|undefined;if(!row)return fail(404);
  return this.#actor(cookie,expected,row.post_id,[id],async(tx,owner)=>{
   await tx.query('SELECT id FROM posts WHERE id=$1 FOR SHARE',[row.post_id]);
   const found=await tx.query(commentSelect+' WHERE c.id=$1 AND c.author_id=$2 FOR UPDATE OF c',[id,owner]);const comment=found.rows[0] as CommentRow|undefined;if(!comment)return fail(404);
   if(comment.status==='WITHDRAWN')return commentDto(comment,'own');if(comment.version!==input.expectedVersion)return fail(409);
   await commentEvent(tx,comment,'WITHDRAWN','withdraw','作者撤回',owner);
   return commentDto((await tx.query(commentSelect+' WHERE c.id=$1',[id])).rows[0] as CommentRow,'own');
  });
 }
}
