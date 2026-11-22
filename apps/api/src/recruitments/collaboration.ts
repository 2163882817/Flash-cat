import {HttpException} from '@nestjs/common';
import {decodeIdempotencyKey, decodeObjectId} from '@lumi/contracts';
import type {RecruitmentMember, RecruitmentMessage, RecruitmentMessagePage} from '@lumi/contracts';
import type {DatabaseSqlClient} from '@lumi/database';
import type {AuthDatabase} from '../identity/auth-types.js';
import type {EmailAuthService} from '../identity/email-auth.js';

const fail = (status: number): never => {throw new HttpException('招募协作请求未完成',status);};
function blocked(viewer: string, peer: string) {
  return `EXISTS (SELECT 1 FROM blocks b WHERE (b.blocker_id=${viewer} AND b.blocked_id=${peer})
    OR (b.blocker_id=${peer} AND b.blocked_id=${viewer}))`;
}
export function recruitmentMessageCursor(value: unknown) {
  if (value === undefined) return null;
  if (typeof value !== 'string' || !/^[1-9]\d{0,18}$/.test(value) || BigInt(value)>9223372036854775807n) return fail(400);
  return value;
}

type MessageRow = {id:string; author_id:string; sequence:string; body:string; status:RecruitmentMessage['status'];
  nickname:string|null; decision_reason:string|null; created_at:Date};
const messageSelect = `SELECT m.*,m.sequence::text AS sequence,p.nickname
  FROM recruitment_messages m JOIN users u ON u.id=m.author_id AND u.status='ACTIVE' AND u.deleted_at IS NULL
  LEFT JOIN profiles pr ON pr.user_id=m.author_id
  LEFT JOIN profile_publications p ON p.id=pr.public_revision_id AND p.user_id=m.author_id`;

function message(row:MessageRow, viewer:string):RecruitmentMessage {
  const own = viewer===row.author_id;
  return {id:row.id,nickname:row.nickname??'营地玩家',own,body:row.body,status:row.status,
    decisionReason:own?row.decision_reason:null,createdAt:new Date(row.created_at).toISOString()};
}

export class RecruitmentCollaborationService {
  constructor(private readonly db:AuthDatabase,private readonly auth:EmailAuthService) {}

  private async withAccess<T>(value:string,cookie:string|undefined,expected:unknown,write:boolean,
    task:(tx:DatabaseSqlClient,id:string,viewer:string,host:string)=>Promise<T>) {
    const token=this.auth.readCookie(cookie,'lumi_session');
    const user=await this.auth.session(token);
    if (!user) return fail(401);
    if (user.id!==expected) return fail(412);
    let id:string;
    try {id=decodeObjectId(value);} catch {return fail(404);}
    const found=await this.db.query('SELECT author_id FROM recruitments WHERE id=$1',[id]);
    const host=(found.rows[0] as {author_id:string}|undefined)?.author_id;
    if (!host) return fail(404);
    return this.db.transaction(async tx=>{
      await tx.query(`SELECT id FROM users WHERE id IN ($1,$2) ORDER BY id FOR ${write?'UPDATE':'SHARE'}`,[user.id,host]);
      const current=await this.auth.session(token,tx,write);
      if (!current) return fail(401);
      if (current.id!==user.id) return fail(412);
      await tx.query(`SELECT id FROM recruitments WHERE id=$1 FOR ${write?'UPDATE':'SHARE'}`,[id]);
      const eligible=await tx.query(`SELECT r.id FROM recruitments r JOIN users h ON h.id=r.author_id
        WHERE r.id=$1 AND r.closed_at IS NULL AND h.status='ACTIVE' AND h.deleted_at IS NULL
        AND (r.author_id=$2 OR (NOT ${blocked('$2','r.author_id')} AND EXISTS (
          SELECT 1 FROM recruitment_applications a WHERE a.recruitment_id=r.id AND a.applicant_id=$2 AND a.status='APPROVED'
        )))`,[id,user.id]);
      if (!eligible.rows.length) return fail(404);
      return task(tx,id,user.id,host);
    });
  }

  members(id:string,cookie:string|undefined,expected:unknown) {
    return this.withAccess(id,cookie,expected,false,async(tx,recruitmentId,viewer,host)=>{
      const result=await tx.query(`SELECT COALESCE(p.nickname,'营地玩家') AS nickname,u.id=$3 AS host
        FROM (SELECT $3::uuid AS user_id UNION ALL
          SELECT applicant_id FROM recruitment_applications WHERE recruitment_id=$1 AND status='APPROVED') roster
        JOIN users u ON u.id=roster.user_id LEFT JOIN profiles pr ON pr.user_id=u.id
        LEFT JOIN profile_publications p ON p.id=pr.public_revision_id AND p.user_id=u.id
        WHERE u.status='ACTIVE' AND u.deleted_at IS NULL
        AND (u.id=$3 OR (NOT ${blocked('$3','u.id')} AND NOT ${blocked('$2','u.id')}))
        ORDER BY host DESC,u.id`,[recruitmentId,viewer,host]);
      return {items:result.rows as RecruitmentMember[]};
    });
  }

  messages(id:string,cookie:string|undefined,expected:unknown,after:unknown):Promise<RecruitmentMessagePage> {
    const cursor=recruitmentMessageCursor(after);
    return this.withAccess(id,cookie,expected,false,async(tx,recruitmentId,viewer,host)=>{
      const result=await tx.query(messageSelect+` WHERE m.recruitment_id=$1 AND ($3::bigint IS NULL OR m.sequence<$3)
        AND (m.author_id=$2 OR (m.status='PUBLISHED' AND NOT ${blocked('$2','m.author_id')} AND NOT ${blocked('$4','m.author_id')}))
        ORDER BY m.sequence DESC LIMIT 21`,[recruitmentId,viewer,cursor,host]);
      const rows=result.rows as MessageRow[];
      return {items:rows.slice(0,20).map(row=>message(row,viewer)),nextCursor:rows.length>20?rows[19].sequence:null};
    });
  }

  post(id:string,cookie:string|undefined,expected:unknown,value:unknown,key:unknown) {
    let requestKey:string;
    try {requestKey=decodeIdempotencyKey(key);} catch {return fail(400);}
    if (!value || typeof value!=='object' || Object.keys(value).length!==1 || !('body' in value) ||
      typeof value.body!=='string' || /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(value.body)) return fail(400);
    const body=value.body.trim();
    if (!body || [...body].length>500) return fail(400);
    return this.withAccess(id,cookie,expected,true,async(tx,recruitmentId,viewer)=>{
      const prior=await tx.query(messageSelect+' WHERE m.recruitment_id=$1 AND m.author_id=$2 AND m.request_key=$3',
        [recruitmentId,viewer,requestKey]);
      const original=prior.rows[0] as MessageRow|undefined;
      if (original) return original.body===body?message(original,viewer):fail(409);
      const inserted=await tx.query(`INSERT INTO recruitment_messages(recruitment_id,author_id,body,request_key)
        VALUES ($1,$2,$3,$4) RETURNING id`,[recruitmentId,viewer,body,requestKey]);
      const saved=await tx.query(messageSelect+' WHERE m.id=$1',[(inserted.rows[0] as {id:string}).id]);
      return message(saved.rows[0] as MessageRow,viewer);
    });
  }
}
