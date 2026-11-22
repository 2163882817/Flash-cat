import {HttpException} from '@nestjs/common';
import {decodeCommunityProfileFields,decodeObjectId,decodePrivateProfile,decodeProfileReviewStatus,decodeProfileUpdateInput,toPublicProfile} from '@lumi/contracts';
import type {CommunityProfileFields} from '@lumi/contracts';
import {readLatestProfileRevision,readPendingProfileRevision,submitProfileRevision,withdrawPendingProfileRevision} from '@lumi/database';
import type {AuthDatabase} from '../identity/auth-types.js';
import type {EmailAuthService} from '../identity/email-auth.js';

const columns=`p.user_id,p.nickname,p.avatar_media_id,p.bio,p.interest_ids,
  r.id AS publication_id,r.nickname AS public_nickname,r.avatar_media_id AS public_avatar,
  r.bio AS public_bio,r.interest_ids AS public_interests`;
const from=`FROM profiles p JOIN users u ON u.id=p.user_id
  LEFT JOIN profile_publications r ON r.id=p.public_revision_id AND r.user_id=p.user_id
  WHERE p.user_id=$1 AND u.status='ACTIVE' AND u.deleted_at IS NULL`;
const fields=(row:{nickname:string;avatar_media_id:string|null;bio:string;interest_ids:string[]}):CommunityProfileFields=>
  decodeCommunityProfileFields({nickname:row.nickname,avatarMediaId:row.avatar_media_id,bio:row.bio,interestIds:row.interest_ids});
const pendingFields=(revision:{nickname:string;avatarMediaId:string|null;bio:string;interestIds:readonly string[]}):CommunityProfileFields=>
  decodeCommunityProfileFields({nickname:revision.nickname,avatarMediaId:revision.avatarMediaId,bio:revision.bio,interestIds:[...revision.interestIds]});
const same=(a:CommunityProfileFields,b:CommunityProfileFields|null)=>!!b&&a.nickname===b.nickname&&a.bio===b.bio&&a.avatarMediaId===b.avatarMediaId;

function privateModel(userId:string,published:CommunityProfileFields|null,pending:CommunityProfileFields|null){
  // 待审内容仅本人可见；公开投影永远不读取这里之外的待审数据（ADR-0004）。
  const visible=pending&&same(pending,published)?null:pending;
  return decodePrivateProfile({userId,publishedProfile:published,pendingProfile:visible,gameProfile:null});
}

// 规格 §2.2：昵称中“官方”“客服”等容易误导的表达进入人工审核。
// P0 阶段全部修改都进入人工待审队列，该标记供审核者重点辨别，不自动通过或拒绝。
const MISLEADING=['官方','客服','管理员','认证','官网','小编','运营','official','admin','moderator','staff','support','verified','customer service'];
export function flagMisleadingNickname(nickname:string){
  const value=nickname.toLowerCase();
  return MISLEADING.some(keyword=>value.includes(keyword));
}

export class ProfileService{
  constructor(private readonly db:AuthDatabase,private readonly auth:EmailAuthService){}
  guard(origin:unknown,csrf:unknown,cookie:string|undefined){this.auth.authorize(origin,csrf,cookie);}
  async readOwn(cookie:string|undefined){
    const user=await this.auth.session(this.auth.readCookie(cookie,'lumi_session'));
    if(!user)throw new HttpException('请先登录',401);
    const result=await this.db.query(`SELECT ${columns} ${from}`,[user.id]);
    if(result.rows.length!==1)throw new HttpException('资料暂不可用',404);
    const row=result.rows[0] as {user_id:string;nickname:string;avatar_media_id:string|null;bio:string;interest_ids:string[];publication_id:string|null;public_nickname:string|null;public_avatar:string|null;public_bio:string|null;public_interests:string[]|null};
    const published=row.publication_id?fields({nickname:row.public_nickname!,avatar_media_id:row.public_avatar,bio:row.public_bio!,interest_ids:row.public_interests!}):null;
    // 待审来源优先取审核队列；无待审时保留 F04 的旧未公开值展示。
    const revision=await readPendingProfileRevision(this.db,{userId:user.id});
    const current=fields(row);
    const pending=revision?pendingFields(revision):(same(current,published)?null:current);
    return privateModel(user.id,published,pending);
  }
  async readReviewStatus(cookie:string|undefined){
    const user=await this.auth.session(this.auth.readCookie(cookie,'lumi_session'));
    if(!user)throw new HttpException('请先登录',401);
    const latest=await readLatestProfileRevision(this.db,{userId:user.id});
    return decodeProfileReviewStatus({
      pending:latest?.status==='PENDING_REVIEW'?{nickname:latest.nickname,avatarMediaId:latest.avatarMediaId,bio:latest.bio,interestIds:[...latest.interestIds]}:null,
      rejected:latest?.status==='REJECTED'&&latest.rejectReason&&latest.reviewedAt?{fields:{nickname:latest.nickname,avatarMediaId:latest.avatarMediaId,bio:latest.bio,interestIds:[...latest.interestIds]},reason:latest.rejectReason,reviewedAt:latest.reviewedAt}:null,
    });
  }
  async updateOwn(cookie:string|undefined,body:unknown,expected?:unknown){
    const keys=body&&typeof body==='object'&&!Array.isArray(body)?Object.keys(body):[];
    if(![2,3].includes(keys.length)||keys.some(key=>!['nickname','bio','avatarMediaId'].includes(key)))throw new HttpException('请求参数无效',400);
    let input:ReturnType<typeof decodeProfileUpdateInput>;
    try{input=decodeProfileUpdateInput(body);}catch{throw new HttpException('请求参数无效',400);}
    const raw=this.auth.readCookie(cookie,'lumi_session'),initial=await this.auth.session(raw);
    if(!initial)throw new HttpException('请先登录',401);
    if(expected!==undefined&&expected!==initial.id)throw new HttpException('账号已变化',412);
    return this.db.transaction(async tx=>{
      // 与拉黑一致：先按全局顺序锁定用户行，再在事务内重新验证当前凭据。
      await tx.query('SELECT id FROM users WHERE id=$1 FOR UPDATE',[initial.id]);
      const caller=await this.auth.session(raw,tx,true);
      if(!caller||caller.id!==initial.id)throw new HttpException('请先登录',401);
      const result=await tx.query(`SELECT ${columns} ${from}`,[caller.id]);
      if(result.rows.length!==1)throw new HttpException('资料暂不可用',404);
      const row=result.rows[0] as {nickname:string;avatar_media_id:string|null;bio:string;interest_ids:string[];publication_id:string|null;public_nickname:string|null;public_avatar:string|null;public_bio:string|null;public_interests:string[]|null};
      const published=row.publication_id?fields({nickname:row.public_nickname!,avatar_media_id:row.public_avatar,bio:row.public_bio!,interest_ids:row.public_interests!}):null;
      const pendingRow=await readPendingProfileRevision(tx,{userId:caller.id});
      const avatarId=input.avatarMediaId===undefined?(pendingRow?pendingRow.avatarMediaId:row.avatar_media_id):input.avatarMediaId;
      if(avatarId!==null){
        const media=await tx.query(`SELECT m.id FROM avatar_images m WHERE m.id=$1 AND m.owner_id=$2 AND m.width IS NOT NULL AND m.status='PROCESSING'
          AND (m.cleanup_at>clock_timestamp() OR EXISTS(SELECT 1 FROM profile_revisions r WHERE r.avatar_media_id=m.id AND r.user_id=$2)) FOR SHARE`,[avatarId,caller.id]);
        if(!media.rows.length)throw new HttpException('头像尚未校验、已过期或不属于当前账号',400);
      }
      if(pendingRow&&pendingRow.nickname===input.nickname&&pendingRow.bio===input.bio&&pendingRow.avatarMediaId===avatarId)return privateModel(caller.id,published,pendingFields(pendingRow));
      if(published&&published.nickname===input.nickname&&published.bio===input.bio&&published.avatarMediaId===avatarId){
        // 重新提交与公开版本相同的内容视为撤回待审；没有待审时明确提示没有变化。
        if(!pendingRow)throw new HttpException('资料没有变化',400);
        await withdrawPendingProfileRevision(tx,{userId:caller.id});
        return privateModel(caller.id,published,null);
      }
      const revision=await submitProfileRevision(tx,{userId:caller.id,nickname:input.nickname,bio:input.bio,avatarMediaId:avatarId,interestIds:row.interest_ids,misleading:flagMisleadingNickname(input.nickname)});
      return privateModel(caller.id,published,pendingFields(revision));
    });
  }
  async publicAvatar(userId:unknown,mediaId:unknown){
    let owner:string,id:string;
    try{owner=decodeObjectId(userId);id=decodeObjectId(mediaId);}catch{throw new HttpException('头像不可用',404);}
    const found=await this.db.query(`SELECT m.thumbnail_bytes FROM avatar_images m
      JOIN profiles p ON p.user_id=m.owner_id JOIN users u ON u.id=p.user_id
      JOIN profile_publications r ON r.id=p.public_revision_id AND r.user_id=p.user_id
      WHERE p.user_id=$1 AND m.id=$2 AND r.avatar_media_id=m.id AND u.status='ACTIVE' AND u.deleted_at IS NULL`,[owner,id]);
    const bytes=(found.rows[0] as {thumbnail_bytes:Uint8Array}|undefined)?.thumbnail_bytes;
    if(!bytes)throw new HttpException('头像不可用',404);
    return Buffer.from(bytes);
  }
  async readPublic(value:unknown){
    let id:string;try{id=decodeObjectId(value);}catch{throw new HttpException('资料暂不可用',404);}
    // The public path never selects current/pending fields or identity/game data.
    const result=await this.db.query(`SELECT p.user_id,r.nickname,r.avatar_media_id,r.bio,r.interest_ids
      FROM profiles p JOIN users u ON u.id=p.user_id
      JOIN profile_publications r ON r.id=p.public_revision_id AND r.user_id=p.user_id
      WHERE p.user_id=$1 AND u.status='ACTIVE' AND u.deleted_at IS NULL`,[id]);
    if(result.rows.length!==1)throw new HttpException('资料暂不可用',404);
    const row=result.rows[0] as {user_id:string;nickname:string;avatar_media_id:string|null;bio:string;interest_ids:string[]};
    return toPublicProfile({userId:row.user_id,publishedProfile:fields(row),gameProfile:null});
  }
}
