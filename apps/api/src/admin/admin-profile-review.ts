import {HttpException} from '@nestjs/common';
import {decodeObjectId,decodeProfileReviewPage} from '@lumi/contracts';
import {approveProfileRevision,listPendingProfileRevisions,ProfileRevisionError,rejectProfileRevision} from '@lumi/database';
import type {AuthDatabase} from '../identity/auth-types.js';
import {audit} from './admin-service.js';
import type {AdminAuthService} from './admin-service.js';

const fail=(status:number,message:string):never=>{throw new HttpException(message,status);};

// F08 资料审核：仅限具备 REVIEW_PROFILE 范围（全局资料管理员/运营/超管）的后台会话。
// 权限重验、业务操作与审计在同一事务；预校验不作为最终授权。
export class AdminProfileReviewService{
  constructor(private readonly db:AuthDatabase,private readonly auth:AdminAuthService){}
  guard(origin:unknown,csrf:unknown,cookie:string|undefined){this.auth.authorize(origin,csrf,cookie);}
  #cookie(cookie:string|undefined){return this.auth.readCookie(cookie);}
  async list(cookie:string|undefined,cursor:unknown){
    if(cursor!==undefined&&(typeof cursor!=='string'||cursor.length>110))fail(400,'后台请求参数无效');
    await this.auth.requirePermission(this.#cookie(cookie),'REVIEW_PROFILE');
    const after=cursor===undefined?null:this.auth.parseReviewCursor(cursor);
    if(cursor!==undefined&&!after)fail(400,'后台请求参数无效');
    const rows=await this.auth.withPermission(this.#cookie(cookie),'REVIEW_PROFILE',[],tx=>listPendingProfileRevisions(tx,{after}));
    const items=rows.map(row=>({
      id:row.id,userId:row.userId,misleading:row.misleading,createdAt:row.createdAt,
      submitted:{nickname:row.nickname,avatarMediaId:row.avatarMediaId,bio:row.bio,interestIds:[...row.interestIds]},
      currentPublic:row.currentPublic?{nickname:row.currentPublic.nickname,avatarMediaId:row.currentPublic.avatarMediaId,bio:row.currentPublic.bio,interestIds:[...row.currentPublic.interestIds]}:null,
    }));
    const hasMore=rows.length>20,page=items.slice(0,20),last=page.at(-1);
    return decodeProfileReviewPage({items:page,hasMore,nextCursor:hasMore&&last?this.auth.reviewCursor(last.id):null});
  }
  async avatar(cookie:string|undefined,rawId:unknown,variant:unknown){
    let id:string;try{id=decodeObjectId(rawId);}catch{return fail(404,'头像不可用');}
    if(!['submitted','public'].includes(String(variant)))return fail(404,'头像不可用');
    return this.auth.withPermission(this.#cookie(cookie),'REVIEW_PROFILE',[],async tx=>{
      const found=await tx.query(`SELECT m.display_bytes FROM profile_revisions r
        JOIN users u ON u.id=r.user_id JOIN profiles p ON p.user_id=r.user_id
        LEFT JOIN profile_publications publication ON publication.id=p.public_revision_id AND publication.user_id=r.user_id
        JOIN avatar_images m ON m.owner_id=r.user_id AND m.id=CASE WHEN $2='submitted' THEN r.avatar_media_id ELSE publication.avatar_media_id END
        WHERE r.id=$1 AND r.status='PENDING_REVIEW' AND u.status='ACTIVE' AND u.deleted_at IS NULL`,[id,variant]);
      const bytes=(found.rows[0] as {display_bytes:Uint8Array}|undefined)?.display_bytes;
      if(!bytes)return fail(404,'头像不可用');
      return Buffer.from(bytes);
    });
  }
  async decide(cookie:string|undefined,rawId:string,action:'approve'|'reject',body:unknown,requestId?:string){
    await this.auth.requirePermission(this.#cookie(cookie),'REVIEW_PROFILE',undefined,requestId);
    const revisionId=(()=>{try{return decodeObjectId(rawId);}catch{return fail(400,'后台请求参数无效');}})();
    if(action==='reject'){
      if(!body||typeof body!=='object'||Array.isArray(body)||Object.keys(body).some(key=>key!=='reason'))fail(400,'后台请求参数无效');
      const reason=typeof (body as {reason?:unknown}).reason==='string'?(body as {reason:string}).reason.trim():'';
      if(!reason||[...reason].length>500)fail(400,'请填写不超过500字的驳回理由');
    }else if(body!==undefined&&(!body||typeof body!=='object'||Array.isArray(body)||Object.keys(body).length))fail(400,'后台请求参数无效');
    const target=await this.db.query('SELECT user_id FROM profile_revisions WHERE id=$1',[revisionId]);
    const owner=(target.rows[0] as {user_id:string}|undefined)?.user_id;
    return this.auth.withPermission(this.#cookie(cookie),'REVIEW_PROFILE',owner?[owner]:[],async(tx,permit)=>{
      try{
        if(action==='approve'){
          const {revision}=await approveProfileRevision(tx,{revisionId,adminId:permit.adminId});
          await audit(tx,permit.adminId,permit.userId,'PROFILE_REVIEW_APPROVED','SUCCESS',`通过资料修订 ${revisionId}（玩家 ${revision.userId}）`,requestId,{pendingReview:true,publicProfileChanged:false},{pendingReview:false,publicProfileChanged:true});
          return {decided:'APPROVED' as const};
        }
        const reason=String((body as {reason:string}).reason).trim();
        await rejectProfileRevision(tx,{revisionId,adminId:permit.adminId,reason});
        // Keep the audit preview below its 500 UTF-16-unit DTO limit even for
        // emoji. The full reason remains on the immutable revision.
        await audit(tx,permit.adminId,permit.userId,'PROFILE_REVIEW_REJECTED','SUCCESS',`驳回资料修订 ${revisionId}：${[...reason].slice(0,200).join('')}`,requestId,{pendingReview:true,publicProfileChanged:false},{pendingReview:false,publicProfileChanged:false});
        return {decided:'REJECTED' as const};
      }catch(error){
        if(error instanceof ProfileRevisionError){
          if(error.code==='PROFILE_REVISION_NOT_PENDING')fail(409,'该条待审已被处理或撤回，请刷新队列');
          fail(404,'该玩家当前不可用，暂不能批准；可以先驳回该条待审');
        }
        throw error;
      }
    },requestId);
  }
}
