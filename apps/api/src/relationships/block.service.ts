import {HttpException} from '@nestjs/common';
import {createHmac,timingSafeEqual} from 'node:crypto';
import {blockUser,unblockUser} from '@lumi/database';
import type {DatabaseSqlClient} from '@lumi/database';
import {decodeBlockPage,decodeObjectId} from '@lumi/contracts';
import type {AuthDatabase} from '../identity/auth-types.js';
import type {EmailAuthService} from '../identity/email-auth.js';

const reject=(status:number):never=>{throw new HttpException('关系操作暂不可用',status);};
export class BlockService{
  readonly #key:Buffer;
  constructor(private readonly db:AuthDatabase,private readonly auth:EmailAuthService,key:Uint8Array,private readonly namespace:string){if(key.byteLength!==32)throw Error('拉黑游标配置无效');this.#key=Buffer.from(key);}
  authorize(origin:unknown,csrf:unknown,cookie:string|undefined){this.auth.authorize(origin,csrf,cookie);}
  #signature(userId:string,id:string){return createHmac('sha256',this.#key).update(['lumi-block-cursor-v1',this.namespace,userId,id].join('\0')).digest('hex');}
  #target(value:unknown){try{return decodeObjectId(value);}catch{return reject(400);}}
  async #actor<T>(cookie:string|undefined,target:string|undefined,run:(tx:DatabaseSqlClient,userId:string)=>Promise<T>){
    const raw=this.auth.readCookie(cookie,'lumi_session'),initial=await this.auth.session(raw);if(!initial)return reject(401);
    if(target===initial.id)return reject(400);
    return this.db.transaction(async tx=>{
      // Match the existing relationship trigger's global user lock order, then
      // revalidate/lock the current credential before reading or mutating data.
      await tx.query('SELECT id FROM users WHERE id IN ($1,$2) ORDER BY id FOR UPDATE',[initial.id,target??initial.id]);
      const caller=await this.auth.session(raw,tx,true);if(!caller||caller.id!==initial.id)return reject(401);
      return run(tx,caller.id);
    });
  }
  async list(cookie:string|undefined,query:unknown){
    if(!query||typeof query!=='object'||Array.isArray(query)||Object.keys(query).some(key=>key!=='cursor'))return reject(400);
    const cursor=(query as {cursor?:unknown}).cursor;
    return this.#actor(cookie,undefined,async(tx,userId)=>{
      let after:string|null=null;
      if(cursor!==undefined){
        if(typeof cursor!=='string'||cursor.length!==101)return reject(400);
        const [id,signature]=cursor.split('.');after=this.#target(id);
        if(!signature||!/^[0-9a-f]{64}$/.test(signature)||!timingSafeEqual(Buffer.from(signature,'hex'),Buffer.from(this.#signature(userId,after),'hex')))return reject(400);
      }
      const rows=await tx.query(`SELECT b.blocked_id,b.created_at,
        CASE WHEN u.status='ACTIVE' AND u.deleted_at IS NULL THEN r.nickname ELSE NULL END AS nickname
        FROM blocks b JOIN users u ON u.id=b.blocked_id
        LEFT JOIN profiles p ON p.user_id=u.id
        LEFT JOIN profile_publications r ON r.id=p.public_revision_id AND r.user_id=p.user_id
        WHERE b.blocker_id=$1 AND ($2::uuid IS NULL OR b.blocked_id>$2::uuid)
        ORDER BY b.blocked_id LIMIT 21`,[userId,after]);
      const items=(rows.rows as {blocked_id:string;created_at:Date;nickname:string|null}[]).slice(0,20).map(row=>({userId:row.blocked_id,nickname:row.nickname,blockedAt:new Date(row.created_at).toISOString(),canViewProfile:row.nickname!==null}));
      const hasMore=rows.rows.length>20,last=items.at(-1);
      return decodeBlockPage({items,hasMore,nextCursor:hasMore&&last?last.userId+'.'+this.#signature(userId,last.userId):null});
    });
  }
  status(cookie:string|undefined,value:unknown){const id=this.#target(value);return this.#actor(cookie,id,async(tx,userId)=>({blocked:(await tx.query('SELECT id FROM blocks WHERE blocker_id=$1 AND blocked_id=$2',[userId,id])).rows.length===1}));}
  change(cookie:string|undefined,value:unknown,body:unknown,blocked:boolean){
    if(body!==undefined&&(!body||typeof body!=='object'||Array.isArray(body)||Object.keys(body).length))return reject(400);
    const id=this.#target(value);
    return this.#actor(cookie,id,async(tx,userId)=>{
      if(blocked){
        const target=await tx.query("SELECT id FROM users WHERE id=$1 AND status='ACTIVE' AND deleted_at IS NULL",[id]);if(target.rows.length!==1)return reject(404);
        await blockUser(tx,{actorId:userId,targetId:id});
      }else await unblockUser(tx,{actorId:userId,targetId:id});
      return {blocked};
    });
  }
}
