import {taxonomyColumns,taxonomyFields,validateRevisionTaxonomy,writeRevisionTaxonomy} from './post-taxonomy.js';
import {publicCatalogFrom} from '@lumi/server-domain/public-visibility';
import type {TaxonomyRow} from './post-taxonomy.js';
import {consumePostDraft,liveDraftImage} from '../drafts/post-draft.service.js';
import type {DraftCondition} from '@lumi/contracts';
import {postMediaIds,decodePostDocument} from '@lumi/contracts';
import type {CommunityPostInput,CommunityPostContent,CommunityPostType} from '@lumi/contracts';
import {HttpException} from '@nestjs/common';
import {createHash,createHmac,randomUUID,timingSafeEqual} from 'node:crypto';
import {decodeIdempotencyKey,decodeObjectId,decodeQuestionAvailability,decodeQuestionDto,decodeQuestionInput,decodeCommunityPostInput,decodeCommunityPostRevisionInput,canonicalPostInput,decodeIfMatch,decodeQuestionPage,IDEMPOTENCY_RESULT_TTL_MS} from '@lumi/contracts';
import type {DatabaseSqlClient} from '@lumi/database';
import type {AuthDatabase} from '../identity/auth-types.js';
import type {EmailAuthService} from '../identity/email-auth.js';
const fail=(status:number):never=>{throw new HttpException('提问请求未完成',status);};
type Row=TaxonomyRow&{type:CommunityPostType;template_data:Record<string,string>;id:string;author_id:string;status:string;revision:number;published_revision:number|null;created_at:Date;title:string;plain_text:string;version_label:string;media_ids:string[];body_json:unknown;doc_schema_version:number;review_state:string|null;last_reason:string|null;review_updated_at:Date|null};
const select=`SELECT p.id,p.author_id,p.type,r.template_data,${taxonomyColumns},CASE WHEN p.status='PUBLISHED' AND c.state IN ('PENDING_REVIEW','REJECTED') THEN c.state ELSE p.status END AS status,r.revision_no AS revision,p.published_revision,p.created_at,r.title,r.plain_text,r.version_label,COALESCE((SELECT jsonb_agg(id ORDER BY position) FROM question_images WHERE post_id=p.id),'[]'::jsonb) AS media_ids,r.body_json,r.doc_schema_version,c.state AS review_state,c.last_reason,c.updated_at AS review_updated_at
 FROM posts p JOIN post_revisions r ON r.post_id=p.id AND r.revision_no=p.revision
 LEFT JOIN post_review_cases c ON c.post_id=p.id AND c.revision_no=r.revision_no
 WHERE p.author_id=$1 AND p.status IN ('PENDING_REVIEW','REJECTED','PUBLISHED') AND c.state<>'HIDDEN'`;
const review=(row:Row)=>row.review_state&&row.review_state!=='HIDDEN'&&row.review_updated_at?{review:{state:row.review_state,reason:row.last_reason,updatedAt:new Date(row.review_updated_at).toISOString()}}:{};
const dto=(row:Row)=>decodeQuestionDto({type:row.type,...row.template_data,...taxonomyFields(row),id:row.id,authorId:row.author_id,status:row.status,revision:row.revision,publishedRevision:row.published_revision!==null&&row.published_revision<=row.revision?row.published_revision:null,title:row.title,body:row.plain_text,version:row.version_label,createdAt:new Date(row.created_at).toISOString(),...(row.media_ids.length===1?{mediaId:row.media_ids[0]}:row.media_ids.length?{mediaIds:row.media_ids}:{}),...(row.doc_schema_version===1?{document:decodePostDocument(row.body_json,row.media_ids)}:{}),...review(row)});
export class QuestionService{
  readonly #key:Buffer;
  constructor(private readonly db:AuthDatabase,private readonly auth:EmailAuthService,key:Uint8Array,private readonly namespace:string){if(key.byteLength!==32)throw Error('提问游标配置无效');this.#key=Buffer.from(key);}
  guard(origin:unknown,csrf:unknown,cookie:string|undefined){this.auth.authorize(origin,csrf,cookie);}
  async validateCatalog(client:DatabaseSqlClient,input:CommunityPostContent){
    if(!input.catalogEntryId)return;
    const found=await client.query('SELECT e.id '+publicCatalogFrom+' WHERE e.id=$1',[input.catalogEntryId]);
    if(!found.rows.length)throw new HttpException('关联资料尚未发布或已失效，请移除或重新选择后提交。',422);
  }
  #sign(owner:string,id:string){return createHmac('sha256',this.#key).update(JSON.stringify(['question-cursor-v1',this.namespace,owner,id])).digest('hex');}
  async #owner<T>(cookie:string|undefined,run:(tx:DatabaseSqlClient,owner:string)=>Promise<T>,expected?:string){
    const raw=this.auth.readCookie(cookie,'lumi_session'),initial=await this.auth.session(raw);if(!initial)return fail(401);
    if(expected&&initial.id!==expected)return fail(412);
    return this.db.transaction(async tx=>{
      await tx.query('SELECT id FROM users WHERE id=$1 FOR UPDATE',[initial.id]);
      const current=await this.auth.session(raw,tx,true);if(!current||current.id!==initial.id)return fail(401);
      if(expected&&current.id!==expected)return fail(412);
      return run(tx,current.id);
    });
  }
  async submit(cookie:string|undefined,body:unknown,rawKey:unknown,expectedOwner:unknown,questionOnly=false,draftCondition?:DraftCondition){
    let input:CommunityPostInput,key:string,expected:string;
    try{input=decodeCommunityPostInput(questionOnly?decodeQuestionInput(body):body);key=decodeIdempotencyKey(rawKey);expected=decodeObjectId(expectedOwner);}catch{return fail(400);}
    const hash=createHash('sha256').update(JSON.stringify(canonicalPostInput(input))).digest('hex');
    return this.#owner(cookie,async(tx,owner)=>{
      // The owner row serialises this user's submissions, including replays.
      await tx.query('DELETE FROM post_submission_keys WHERE author_id=$1 AND key=$2 AND expires_at<=clock_timestamp()',[owner,key]);
      const previous=await tx.query('SELECT request_hash,post_id FROM post_submission_keys WHERE author_id=$1 AND key=$2',[owner,key]);
      if(previous.rows.length){
        const saved=previous.rows[0] as {request_hash:string;post_id:string};if(saved.request_hash!==hash)return fail(409);
        const result=await tx.query(select+' AND p.id=$2',[owner,saved.post_id]);if(!result.rows.length)return fail(404);return dto(result.rows[0] as Row);
      }
      const muted=await tx.query("SELECT id FROM user_sanctions WHERE user_id=$1 AND kind='MUTE' AND lifted_at IS NULL AND (permanent OR expires_at>clock_timestamp()) LIMIT 1",[owner]);
      if(muted.rows.length)return fail(403);
      const id=randomUUID();
      await validateRevisionTaxonomy(tx,input);
      await this.validateCatalog(tx,input);
      await tx.query('INSERT INTO posts(id,author_id,type) VALUES($1,$2,$3)',[id,owner,input.type]);
      await tx.query(`INSERT INTO post_revisions(post_id,title,plain_text,body_json,version_label,template_data,doc_schema_version,board_id,tag_ids) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)`,[id,input.title,input.body,JSON.stringify(input.document??{type:'plain-text',text:input.body}),input.version,JSON.stringify({...(input.gameplay?{gameplay:input.gameplay}:{}),...(input.direction?{direction:input.direction}:{}),...(input.catalogEntryId?{catalogEntryId:input.catalogEntryId}:{})}),input.document?1:0,input.boardId??null,input.tagIds??[]]);
      await writeRevisionTaxonomy(tx,id,1,input);
      for(const [position,mediaId] of postMediaIds(input).entries()){
        const attached=await tx.query(`UPDATE question_images SET post_id=$1,position=$4 WHERE id=$2 AND owner_id=$3 AND purpose='POST_IMAGE'
          AND status='PROCESSING' AND width IS NOT NULL AND display_bytes IS NOT NULL AND post_id IS NULL AND (cleanup_at>clock_timestamp() OR ${liveDraftImage}) RETURNING id`,[id,mediaId,owner,position]);
        if(!attached.rows.length)return fail(422);
      }
      await tx.query(`INSERT INTO post_submission_keys(author_id,key,request_hash,post_id,created_at,expires_at)
       SELECT $1,$2,$3,$4,t,t+($5::bigint*interval '1 millisecond') FROM (SELECT clock_timestamp() AS t) clock`,[owner,key,hash,id,IDEMPOTENCY_RESULT_TTL_MS]);
      await consumePostDraft(tx,owner,draftCondition,'CREATE',null,key);
      const result=await tx.query(select+' AND p.id=$2',[owner,id]);return dto(result.rows[0] as Row);
    },expected);
  }
  async revise(cookie:string|undefined,value:unknown,body:unknown,rawKey:unknown,ifMatch:unknown,expectedOwner:unknown,draftCondition?:DraftCondition){
    let id:string,input:CommunityPostContent,key:string,expected:string,revision:number;
    try{id=decodeObjectId(value);key=decodeIdempotencyKey(rawKey);expected=decodeObjectId(expectedOwner);revision=decodeIfMatch(ifMatch);}catch{return fail(400);}
    return this.#owner(cookie,async(tx,owner)=>{
      const found=await tx.query(`SELECT p.*,c.state,r.title,r.plain_text,r.version_label,r.template_data,${taxonomyColumns},r.body_json,r.doc_schema_version,COALESCE((SELECT jsonb_agg(id ORDER BY position) FROM question_images WHERE post_id=p.id),'[]'::jsonb) AS media_ids,(EXISTS(SELECT 1 FROM question_images WHERE post_id=p.id)) AS has_image FROM posts p JOIN post_review_cases c ON c.post_id=p.id AND c.revision_no=p.revision JOIN post_revisions r ON r.post_id=p.id AND r.revision_no=p.revision WHERE p.id=$1 AND p.author_id=$2 FOR UPDATE OF p,c`,[id,owner]);
      const row=found.rows[0] as TaxonomyRow&{type:CommunityPostType;template_data:Record<string,string>;has_image:boolean;media_ids:string[];body_json:unknown;doc_schema_version:number;revision:number;status:string;state:string;published_revision:number|null;title:string;plain_text:string;version_label:string}|undefined;
      if(!row||['HIDDEN','DELETED'].includes(row.status))return fail(404);
      try{input=decodeCommunityPostRevisionInput(body,row.has_image,row.type);if(input.document)decodePostDocument(input.document,row.media_ids);}catch{return fail(400);}
      const hash=createHash('sha256').update(JSON.stringify([revision,canonicalPostInput(input)])).digest('hex');
      await tx.query('DELETE FROM question_revision_keys WHERE author_id=$1 AND post_id=$2 AND key=$3 AND expires_at<=clock_timestamp()',[owner,id,key]);
      const old=await tx.query('SELECT request_hash,revision_no FROM question_revision_keys WHERE author_id=$1 AND post_id=$2 AND key=$3',[owner,id,key]);
      let target:number;
      if(old.rows.length){const saved=old.rows[0] as {request_hash:string;revision_no:number};if(saved.request_hash!==hash)return fail(409);target=saved.revision_no;}
      else{
        if(row.revision!==revision||!['APPROVED','REJECTED'].includes(row.state)||!['PUBLISHED','REJECTED'].includes(row.status)||revision>=2147483646)return fail(409);
        if(JSON.stringify(canonicalPostInput(input))===JSON.stringify(canonicalPostInput({type:row.type,title:row.title,body:row.plain_text,version:row.version_label,...row.template_data,...taxonomyFields(row),...(row.doc_schema_version===1?{document:decodePostDocument(row.body_json,row.media_ids)}:{})})))return fail(422);
        target=revision+1;
        await validateRevisionTaxonomy(tx,input);
        await this.validateCatalog(tx,input);
        await tx.query('INSERT INTO post_revisions(post_id,revision_no,title,plain_text,body_json,version_label,template_data,doc_schema_version,board_id,tag_ids) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)',[id,target,input.title,input.body,JSON.stringify(input.document??{type:'plain-text',text:input.body}),input.version,JSON.stringify({...(input.gameplay?{gameplay:input.gameplay}:{}),...(input.direction?{direction:input.direction}:{}),...(input.catalogEntryId?{catalogEntryId:input.catalogEntryId}:{})}),input.document?1:0,input.boardId??null,input.tagIds??[]]);
        await writeRevisionTaxonomy(tx,id,target,input);
        await tx.query("UPDATE posts SET revision=$2,status=CASE WHEN published_revision IS NULL THEN 'PENDING_REVIEW' ELSE 'PUBLISHED' END,updated_at=clock_timestamp() WHERE id=$1",[id,target]);
        await tx.query(`INSERT INTO question_revision_keys(author_id,post_id,key,request_hash,revision_no,created_at,expires_at) SELECT $1,$2,$3,$4,$5,t,t+interval '24 hours' FROM (SELECT clock_timestamp() AS t) clock`,[owner,id,key,hash,target]);
      }
      if(!old.rows.length)await consumePostDraft(tx,owner,draftCondition,'REVISION',id,key);
      const result=await tx.query(select.replace('r.revision_no=p.revision','r.revision_no=$3')+' AND p.id=$2',[owner,id,target]);
      if(!result.rows.length)return fail(404);
      const value=dto(result.rows[0] as Row);
      // A replayed historical revision reports only a compatible published pointer.
      return value;
    },expected);
  }
  #expected(value:unknown){if(value===undefined)return undefined;try{return decodeObjectId(value);}catch{return fail(400);}}
  async read(cookie:string|undefined,value:unknown,expectedOwner?:unknown){
    let id:string;try{id=decodeObjectId(value);}catch{return fail(404);}
    return this.#owner(cookie,async(tx,owner)=>{const result=await tx.query(select+' AND p.id=$2',[owner,id]);if(!result.rows.length)return fail(404);return dto(result.rows[0] as Row);},this.#expected(expectedOwner));
  }
  async availability(cookie:string|undefined,value:unknown,expectedOwner?:unknown){
    let id:string;try{id=decodeObjectId(value);}catch{return fail(404);}
    return this.#owner(cookie,async(tx,owner)=>{
      const result=await tx.query("SELECT id,status FROM posts WHERE id=$1 AND author_id=$2 AND status IN ('PENDING_REVIEW','REJECTED','PUBLISHED','HIDDEN')",[id,owner]);
      if(!result.rows.length)return fail(404);return decodeQuestionAvailability(result.rows[0]);
    },this.#expected(expectedOwner));
  }
  async list(cookie:string|undefined,query:Record<string,unknown>,expectedOwner?:unknown){
    if(Object.keys(query).some(key=>key!=='cursor'))return fail(400);
    return this.#owner(cookie,async(tx,owner)=>{
      let after:string|null=null;
      if(query.cursor!==undefined){
        if(typeof query.cursor!=='string'||query.cursor.length!==101)return fail(400);
        const [id,signature]=query.cursor.split('.');try{after=decodeObjectId(id);}catch{return fail(400);}
        if(!/^[a-f0-9]{64}$/.test(signature??'')||!timingSafeEqual(Buffer.from(signature,'hex'),Buffer.from(this.#sign(owner,after),'hex')))return fail(400);
      }
      const rows=await tx.query(`SELECT p.id,p.type,r.template_data,${taxonomyColumns},CASE WHEN p.status='PUBLISHED' AND c.state IN ('PENDING_REVIEW','REJECTED') THEN c.state ELSE p.status END AS status,p.created_at,
        CASE WHEN p.status='HIDDEN' THEN '已隐藏的提问' ELSE r.title END AS title,
        CASE WHEN p.status='HIDDEN' THEN '暂不可查看' ELSE r.version_label END AS version_label,
        CASE WHEN p.status='HIDDEN' THEN NULL ELSE c.state END AS review_state,
        CASE WHEN p.status='HIDDEN' THEN NULL ELSE c.last_reason END AS last_reason,c.updated_at AS review_updated_at
        FROM posts p JOIN post_revisions r ON r.post_id=p.id AND r.revision_no=p.revision
        LEFT JOIN post_review_cases c ON c.post_id=p.id AND c.revision_no=r.revision_no
        WHERE p.author_id=$1 AND p.status IN ('PENDING_REVIEW','REJECTED','PUBLISHED','HIDDEN')
        AND ($2::uuid IS NULL OR p.id>$2::uuid) ORDER BY p.id LIMIT 21`,[owner,after]);
      const items=(rows.rows as Row[]).slice(0,20).map(row=>({type:row.type,...row.template_data,...taxonomyFields(row),id:row.id,title:row.title,version:row.version_label,status:row.status,createdAt:new Date(row.created_at).toISOString(),...review(row)}));
      const hasMore=rows.rows.length>20,last=items.at(-1);
      return decodeQuestionPage({items,hasMore,nextCursor:hasMore&&last?last.id+'.'+this.#sign(owner,last.id):null});
    },this.#expected(expectedOwner));
  }
}
