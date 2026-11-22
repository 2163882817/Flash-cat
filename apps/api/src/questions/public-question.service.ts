import {readPostTaxonomy} from './post-taxonomy.js';
import {taxonomyColumns,taxonomyFields} from './post-taxonomy.js';
import type {TaxonomyRow} from './post-taxonomy.js';
import {HttpException} from '@nestjs/common';
import {createHmac,timingSafeEqual} from 'node:crypto';
import {decodeObjectId,decodePublicQuestionDto,decodePublicQuestionPage,decodePostDocument,decodeFeedQuery,decodeUtcTimestamp} from '@lumi/contracts';
import type {FeedQuery} from '@lumi/contracts';
import type {AuthDatabase} from '../identity/auth-types.js';
import type {DatabaseSqlClient} from '@lumi/database';
import {readRecommendationConfig} from './recommendation-config.js';

const fail=(status:number):never=>{throw new HttpException('公开提问不可读取',status);};
// One shared predicate for list, content and image. Every request checks current DB facts.
import {publicCatalogFrom} from '@lumi/server-domain/public-visibility';
import {publicQuestionFrom} from '@lumi/server-domain/public-visibility';
export {publicQuestionFrom};
type Row=TaxonomyRow&{type:import('@lumi/contracts').CommunityPostType;template_data:Record<string,string>;id:string;revision:number;title:string;plain_text:string;version_label:string;published_at:Date;has_image:boolean;image_count:number;images:string[];body_json:unknown;doc_schema_version:number;sort_at:string;author_id?:string;public_nickname?:string|null};
const summary=(row:Row)=>({type:row.type,...row.template_data,...taxonomyFields(row),id:row.id,title:row.title,version:row.version_label,publishedAt:new Date(row.published_at).toISOString(),hasImage:row.has_image,...(row.image_count>1?{imageCount:row.image_count}:{}),...(row.author_id?{author:{userId:row.author_id,nickname:row.public_nickname??null},excerpt:[...row.plain_text].slice(0,160).join('')}:{})});
export class PublicQuestionService{
 taxonomy(){return readPostTaxonomy(this.db);}
 readonly #key:Buffer;
 constructor(private readonly db:AuthDatabase,key:Uint8Array,private readonly namespace:string){if(key.byteLength!==32)throw Error('公开提问游标配置无效');this.#key=Buffer.from(key);}
 #id(value:unknown){try{return decodeObjectId(value);}catch{return fail(404);}}
 #sign(payload:string,query:FeedQuery,owner?:string){return createHmac('sha256',this.#key).update(JSON.stringify(['public-feed-cursor-v2',this.namespace,query.sort,query.type??null,query.version??null,query.gameplay??null,payload,...(owner?[owner]:[]),...(query.board||query.tag?['classification',query.board??null,query.tag??null]:[]),...(query.q?['title-query',query.q]:[]),...(query.catalog?['catalog-entry',query.catalog]:[])])).digest('hex');}
 async read(value:unknown,client:Pick<DatabaseSqlClient,'query'>=this.db){
  const rows=await client.query(`SELECT p.id,p.type,r.template_data,${taxonomyColumns},p.published_revision AS revision,r.body_json,r.doc_schema_version,COALESCE((SELECT jsonb_agg(id ORDER BY position) FROM question_images WHERE post_id=p.id),'[]'::jsonb) AS images,r.title,r.plain_text,r.version_label,pub.published_at,(m.id IS NOT NULL) AS has_image,(SELECT count(*)::int FROM question_images WHERE post_id=p.id) AS image_count `+publicQuestionFrom+' AND p.id=$1',[this.#id(value)]);
  if(!rows.rows.length)return fail(404);const row=rows.rows[0] as Row;
  return decodePublicQuestionDto({...summary(row),body:row.plain_text,revision:row.revision,...(row.doc_schema_version===1?{document:decodePostDocument(row.body_json,row.images)}:{}),...(row.doc_schema_version===1||row.image_count>1?{images:row.images}:{})});
 }
 async list(query:Record<string,unknown>){
  let filters:FeedQuery;try{filters=decodeFeedQuery(query);}catch{return fail(400);}
  if(filters.sort==='following')return fail(400);
  if(filters.catalog){const found=await this.db.query('SELECT e.id '+publicCatalogFrom+' WHERE e.id=$1',[filters.catalog]);if(!found.rows.length)return fail(404);}
  if(filters.sort==='recommended')return this.db.transaction(tx=>this.#recommended(tx,filters));
  return this.#list(this.db,filters);
 }
 async listFollowing(tx:DatabaseSqlClient,owner:string,query:Record<string,unknown>){
  let filters:FeedQuery;try{filters=decodeFeedQuery({...query,sort:query.sort??'following'});}catch{return fail(400);}
  if(filters.sort==='recommended')return this.#recommended(tx,filters,decodeObjectId(owner));
  if(filters.sort!=='following')return fail(400);
  return this.#list(tx,filters,decodeObjectId(owner));
 }
 async #list(client:Pick<DatabaseSqlClient,'query'>,filters:FeedQuery,owner?:string){
  let afterId:string|null=null,afterTime:string|null=null;
  if(filters.cursor!==undefined){
   if(filters.cursor.length>512)return fail(400);
   const parts=filters.cursor.split('.'),[payload,signature]=parts;
   if(parts.length!==2||!/^[A-Za-z0-9_-]+$/.test(payload)||!/^[a-f0-9]{64}$/.test(signature??'')||!timingSafeEqual(Buffer.from(signature,'hex'),Buffer.from(this.#sign(payload,filters,owner),'hex')))return fail(400);
   try{const decoded=JSON.parse(Buffer.from(payload,'base64url').toString('utf8')) as {v:unknown;id:unknown;at:unknown};
    if(decoded.v!==2||Buffer.from(JSON.stringify(decoded)).toString('base64url')!==payload)return fail(400);
    afterId=decodeObjectId(decoded.id);afterTime=decodeUtcTimestamp(decoded.at);
   }catch{return fail(400);}
  }
  // Keep all six timestamp fraction digits in the keyset anchor. JS Date loses
  // microseconds and would skip posts sharing the last millisecond of a page.
  const rows=await client.query(`SELECT p.id,p.type,p.author_id,
   (SELECT pr.nickname FROM profiles profile JOIN profile_publications pr ON pr.id=profile.public_revision_id AND pr.user_id=profile.user_id WHERE profile.user_id=p.author_id) AS public_nickname,
   r.template_data,${taxonomyColumns},r.title,r.plain_text,r.version_label,pub.published_at,
   to_char(pub.published_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS sort_at,
   (m.id IS NOT NULL) AS has_image,(SELECT count(*)::int FROM question_images WHERE post_id=p.id) AS image_count `+publicQuestionFrom+`
   AND ($1::text IS NULL OR p.type=$1) AND ($2::text IS NULL OR r.version_label=$2)
   AND ($3::text IS NULL OR r.template_data->>'gameplay'=$3)
   AND ($4::timestamptz IS NULL OR (pub.published_at,p.id)<($4::timestamptz,$5::uuid))
   AND ($6::uuid IS NULL OR r.board_id=$6) AND ($7::uuid IS NULL OR EXISTS(SELECT 1 FROM post_revision_tags rt WHERE rt.post_id=r.post_id AND rt.revision_no=r.revision_no AND rt.tag_id=$7))
   AND ($8::text IS NULL OR r.title ILIKE $8 ESCAPE '\\')
   AND ($9::text IS NULL OR (r.template_data->>'catalogEntryId'=$9 AND EXISTS(SELECT 1 ${publicCatalogFrom} WHERE e.id=$9::uuid)))
   ${owner?`AND EXISTS(SELECT 1 FROM follows f WHERE f.follower_id=$10 AND f.followee_id=p.author_id)
    AND NOT EXISTS(SELECT 1 FROM blocks b WHERE (b.blocker_id=$10 AND b.blocked_id=p.author_id) OR (b.blocker_id=p.author_id AND b.blocked_id=$10))`:''}
   ORDER BY pub.published_at DESC,p.id DESC LIMIT 21`,[filters.type??null,filters.version??null,filters.gameplay??null,afterTime,afterId,filters.board??null,filters.tag??null,filters.q?'%'+filters.q.replace(/[\\%_]/g,'\\$&')+'%':null,filters.catalog??null,...(owner?[owner]:[])]);
  const visible=(rows.rows as Row[]).slice(0,20),items=visible.map(summary),hasMore=rows.rows.length>20,last=visible.at(-1);
  const payload=last?Buffer.from(JSON.stringify({v:2,at:last.sort_at,id:last.id})).toString('base64url'):'';
  return decodePublicQuestionPage({items,hasMore,nextCursor:hasMore&&last?payload+'.'+this.#sign(payload,filters,owner):null});
 }
 async #recommended(tx:DatabaseSqlClient,filters:FeedQuery,owner?:string){
  const config=await readRecommendationConfig(tx);
  let after:{id:string;time:string;score:string}|undefined,asOf:string;
  if(filters.cursor){
   if(filters.cursor.length>1024)return fail(400);const [payload,signature,...extra]=filters.cursor.split('.');
   if(extra.length||!/^[A-Za-z0-9_-]+$/.test(payload)||!/^[a-f0-9]{64}$/.test(signature??'')||!timingSafeEqual(Buffer.from(signature,'hex'),Buffer.from(this.#sign(payload,filters,owner),'hex')))return fail(400);
   try{const input=JSON.parse(Buffer.from(payload,'base64url').toString('utf8')) as Record<string,unknown>;
    if(input.v!==3||input.config!==config.revision||Buffer.from(JSON.stringify(input)).toString('base64url')!==payload||typeof input.score!=='string'||! /^-?\d{1,18}$/.test(input.score))return fail(400);
    asOf=decodeUtcTimestamp(input.asOf);after={id:decodeObjectId(input.id),time:decodeUtcTimestamp(input.time),score:input.score};
   }catch{return fail(400);}
   const valid=await tx.query("SELECT $1::timestamptz<=clock_timestamp() AND $1::timestamptz>clock_timestamp()-interval '30 minutes' AS valid",[asOf]);if(!(valid.rows[0] as {valid:boolean}).valid)return fail(400);
  }else{const now=await tx.query(`SELECT to_char(clock_timestamp() AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS now`,[]);asOf=(now.rows[0] as {now:string}).now;}
  const rows=await tx.query(`WITH ranked AS (
   SELECT p.id,p.type,p.author_id,p.published_revision,
    (SELECT pr.nickname FROM profiles profile JOIN profile_publications pr ON pr.id=profile.public_revision_id AND pr.user_id=profile.user_id WHERE profile.user_id=p.author_id) AS public_nickname,
    r.template_data,${taxonomyColumns},r.title,r.plain_text,r.version_label,pub.published_at,
    to_char(pub.published_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS sort_at,
    (m.id IS NOT NULL) AS has_image,(SELECT count(*)::int FROM question_images WHERE post_id=p.id) AS image_count,
    (100000::bigint * (
     ((CASE WHEN r.version_label<>'版本未说明' THEN 1 ELSE 0 END)+(CASE WHEN COALESCE(r.template_data->>'gameplay','')<>'' THEN 1 ELSE 0 END)+(CASE WHEN m.id IS NOT NULL THEN 1 ELSE 0 END))*$5::int
     +(CASE WHEN EXISTS(SELECT 1 FROM jsonb_array_elements($8::jsonb) f WHERE f->>'id'=p.id::text AND (f->>'revision')::int=p.published_revision) THEN $6::int ELSE 0 END))
     - floor(greatest(0,extract(epoch FROM ($4::timestamptz-pub.published_at)))*100000/86400)::bigint*$7::int)::bigint AS rank_score
   `+publicQuestionFrom+`
    AND ($1::text IS NULL OR p.type=$1) AND ($2::text IS NULL OR r.version_label=$2) AND ($3::text IS NULL OR r.template_data->>'gameplay'=$3)
    AND pub.published_at<=$4::timestamptz
    AND ($12::uuid IS NULL OR r.board_id=$12) AND ($13::uuid IS NULL OR EXISTS(SELECT 1 FROM post_revision_tags rt WHERE rt.post_id=r.post_id AND rt.revision_no=r.revision_no AND rt.tag_id=$13))
    AND ($14::text IS NULL OR r.title ILIKE $14 ESCAPE '\\')
    ${owner?'AND NOT EXISTS(SELECT 1 FROM blocks b WHERE (b.blocker_id=$15 AND b.blocked_id=p.author_id) OR (b.blocker_id=p.author_id AND b.blocked_id=$15))':''}
   ) SELECT *,rank_score::text AS score FROM ranked WHERE ($9::bigint IS NULL OR (rank_score,published_at,id)<($9::bigint,$10::timestamptz,$11::uuid))
   ORDER BY rank_score DESC,published_at DESC,id DESC LIMIT 21`,[filters.type??null,filters.version??null,filters.gameplay??null,asOf,config.weights.completeness,config.weights.featured,config.weights.decayPerDay,JSON.stringify(config.featured),after?.score??null,after?.time??null,after?.id??null,filters.board??null,filters.tag??null,filters.q?'%'+filters.q.replace(/[\\%_]/g,'\\$&')+'%':null,...(owner?[owner]:[])]);
  const visible=(rows.rows as (Row&{score:string})[]).slice(0,20),last=visible.at(-1),hasMore=rows.rows.length>20;
  const payload=last?Buffer.from(JSON.stringify({v:3,config:config.revision,asOf,id:last.id,time:last.sort_at,score:last.score})).toString('base64url'):'';
  return decodePublicQuestionPage({items:visible.map(summary),hasMore,nextCursor:hasMore&&last?payload+'.'+this.#sign(payload,filters,owner):null});
 }
 async image(value:unknown,position:unknown='0'){
  if(typeof position!=='string'||! /^[0-8]$/.test(position))return fail(404);
  const result=await this.db.query('SELECT (SELECT display_bytes FROM question_images WHERE post_id=p.id AND position=$2) AS display_bytes '+publicQuestionFrom+' AND p.id=$1',[this.#id(value),Number(position)]);
  const bytes=(result.rows[0] as {display_bytes:Uint8Array}|undefined)?.display_bytes;if(!bytes)return fail(404);return Buffer.from(bytes);
 }
}
