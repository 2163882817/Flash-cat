import {HttpException} from '@nestjs/common';
import {createHash,randomBytes,randomUUID,timingSafeEqual} from 'node:crypto';
import {decodeObjectId,decodeQuestionImage,decodeQuestionImageInput,MAX_UPLOAD_BYTES} from '@lumi/contracts';
import type {DatabaseSqlClient} from '@lumi/database';
import type {AuthDatabase} from '../identity/auth-types.js';
import type {EmailAuthService} from '../identity/email-auth.js';
import {decodeImage} from './image-decoder.js';
import type {ImageDecoder} from './image-decoder.js';

const fail=(status:number):never=>{throw new HttpException('图片请求未完成',status);};
const hash=(value:Buffer|string)=>createHash('sha256').update(value).digest('hex');
type ImageRow={id:string;status:string;width:number|null;height:number|null;declared_bytes:number;declared_type:string;source_bytes:Uint8Array|null;display_bytes:Uint8Array|null;thumbnail_bytes:Uint8Array|null;token_hash:string;expires_at:Date;post_id:string|null};
const dto=(row:ImageRow)=>decodeQuestionImage({mediaId:row.id,status:row.status,technicalChecked:row.width!==null,width:row.width,height:row.height});
export class QuestionMediaService{
  #busy=false;
  #cleanupTimer:ReturnType<typeof setInterval>|undefined;
  #cleaning:Promise<void>|undefined;
  constructor(private readonly db:AuthDatabase,private readonly auth:EmailAuthService,private readonly decoder:ImageDecoder=decodeImage){}
  onModuleInit(){this.#cleanupTimer=setInterval(()=>{void this.cleanup().catch(()=>{console.error('私有图片过期清理暂未完成，将稍后重试。');});},60_000);this.#cleanupTimer.unref();}
  async onModuleDestroy(){clearInterval(this.#cleanupTimer);await this.#cleaning;}
  cleanup(){return this.#cleaning??=(async()=>{await this.db.query(`DELETE FROM question_images WHERE post_id IS NULL AND cleanup_at<=clock_timestamp() AND NOT EXISTS(SELECT 1 FROM post_draft_images di WHERE di.media_id=question_images.id) AND id IN
    (SELECT id FROM question_images WHERE post_id IS NULL AND cleanup_at<=clock_timestamp() AND NOT EXISTS(SELECT 1 FROM post_draft_images di WHERE di.media_id=question_images.id) LIMIT 100)`,[]);})().finally(()=>{this.#cleaning=undefined;});}
  guard(origin:unknown,csrf:unknown,cookie:string|undefined){this.auth.authorize(origin,csrf,cookie);}
  async #owner<T>(cookie:string|undefined,expected:unknown,run:(tx:DatabaseSqlClient,owner:string)=>Promise<T>){
    let owner:string;try{owner=decodeObjectId(expected);}catch{return fail(400);}
    const raw=this.auth.readCookie(cookie,'lumi_session'),initial=await this.auth.session(raw);
    if(!initial)return fail(401);if(initial.id!==owner)return fail(412);
    return this.db.transaction(async tx=>{
      await tx.query('SELECT id FROM users WHERE id=$1 FOR UPDATE',[owner]);
      const current=await this.auth.session(raw,tx,true);if(!current)return fail(401);if(current.id!==owner)return fail(412);
      return run(tx,owner);
    });
  }
  async #row(tx:DatabaseSqlClient,owner:string,value:unknown){
    let id:string;try{id=decodeObjectId(value);}catch{return fail(404);}
    const result=await tx.query(`SELECT m.* FROM question_images m WHERE m.id=$1 AND m.owner_id=$2
      AND ((m.post_id IS NULL AND (m.cleanup_at>clock_timestamp() OR EXISTS(SELECT 1 FROM post_draft_images di JOIN post_drafts d ON d.id=di.draft_id WHERE di.media_id=m.id AND d.owner_id=m.owner_id AND d.status='ACTIVE' AND d.expires_at>clock_timestamp()))) OR EXISTS(SELECT 1 FROM posts p WHERE p.id=m.post_id AND p.author_id=$2 AND p.status IN ('PENDING_REVIEW','REJECTED','PUBLISHED'))) FOR UPDATE`,[id,owner]);
    if(!result.rows.length)return fail(404);return result.rows[0] as ImageRow;
  }
  async grant(cookie:string|undefined,expected:unknown,body:unknown){
    let input:ReturnType<typeof decodeQuestionImageInput>;try{input=decodeQuestionImageInput(body);}catch{return fail(400);}
    return this.#owner(cookie,expected,async(tx,owner)=>{
      await tx.query(`DELETE FROM question_images WHERE owner_id=$1 AND post_id IS NULL AND cleanup_at<=clock_timestamp() AND NOT EXISTS(SELECT 1 FROM post_draft_images di WHERE di.media_id=question_images.id)`,[owner]);
      const quota=await tx.query(`SELECT count(*) FILTER(WHERE created_at>clock_timestamp()-interval '1 hour') AS recent,
        count(*) FILTER(WHERE post_id IS NULL) AS outstanding FROM question_images WHERE owner_id=$1`,[owner]);
      const q=quota.rows[0] as {recent:string;outstanding:string};if(Number(q.recent)>=30||Number(q.outstanding)>=20)return fail(429);
      const id=randomUUID(),token=randomBytes(32).toString('hex');
      const saved=await tx.query(`INSERT INTO question_images(id,owner_id,purpose,declared_type,declared_bytes,token_hash)
        VALUES($1,$2,$3,$4,$5,$6) RETURNING expires_at`,[id,owner,input.purpose,input.contentType,input.sizeBytes,hash(token)]);
      return {mediaId:id,uploadToken:token,expiresAt:new Date((saved.rows[0] as {expires_at:Date}).expires_at).toISOString()};
    });
  }
  async upload(cookie:string|undefined,expected:unknown,id:unknown,token:unknown,source:unknown){
    if(typeof token!=='string'||! /^[a-f0-9]{64}$/.test(token)||!Buffer.isBuffer(source)||!source.length||source.length>MAX_UPLOAD_BYTES)return fail(400);
    return this.#owner(cookie,expected,async(tx,owner)=>{
      const row=await this.#row(tx,owner,id);
      if(!timingSafeEqual(Buffer.from(hash(token),'hex'),Buffer.from(row.token_hash,'hex')))return fail(403);
      if(row.post_id||row.status!=='PENDING_UPLOAD'||new Date(row.expires_at).getTime()<=Date.now())return fail(409);
      if(source.length!==row.declared_bytes)return fail(422);
      if(row.source_bytes){if(hash(Buffer.from(row.source_bytes))!==hash(source))return fail(409);return dto(row);}
      await tx.query('UPDATE question_images SET source_bytes=$2 WHERE id=$1',[row.id,source]);
      return dto(row);
    });
  }
  async complete(cookie:string|undefined,expected:unknown,id:unknown){
    if(this.#busy)return fail(429);
    this.#busy=true;
    try{
      const row=await this.#owner(cookie,expected,async(tx,owner)=>{
        const row=await this.#row(tx,owner,id);
        if(row.width!==null)return row;
        if(row.post_id||row.status==='REJECTED'||!row.source_bytes)return fail(409);
        await tx.query("UPDATE question_images SET status='PROCESSING' WHERE id=$1",[row.id]);return row;
      });
      if(row.width!==null)return dto(row);
      let decoded:Awaited<ReturnType<ImageDecoder>>,unavailable=false;
      try{decoded=await this.decoder(Buffer.from(row.source_bytes!));}catch{decoded=null;unavailable=true;}
      return this.#owner(cookie,expected,async(tx,owner)=>{
        const current=await this.#row(tx,owner,id);
        if(current.width!==null)return dto(current);
        if(!decoded||decoded.contentType!==row.declared_type){
          await tx.query('UPDATE question_images SET status=$2,source_bytes=$3 WHERE id=$1',[row.id,unavailable?'FAILED':'REJECTED',unavailable?row.source_bytes:null]);
        }else{
          await tx.query(`UPDATE question_images SET status='PROCESSING',source_bytes=NULL,display_bytes=$2,thumbnail_bytes=$3,width=$4,height=$5,actual_type=$6 WHERE id=$1`,[row.id,decoded.display,decoded.thumbnail,decoded.width,decoded.height,decoded.contentType]);
        }
        return dto(await this.#row(tx,owner,id));
      });
    }finally{this.#busy=false;}
  }
  read(cookie:string|undefined,expected:unknown,id:unknown){return this.#owner(cookie,expected,async(tx,owner)=>dto(await this.#row(tx,owner,id)));}
  preview(cookie:string|undefined,expected:unknown,id:unknown){return this.#owner(cookie,expected,async(tx,owner)=>{const row=await this.#row(tx,owner,id);if(row.width===null||!row.display_bytes)return fail(404);return Buffer.from(row.display_bytes);});}
}
