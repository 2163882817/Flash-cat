import {HttpException} from '@nestjs/common';
import {createCipheriv, createDecipheriv, createHmac, randomBytes} from 'node:crypto';
import {decodeIdempotencyKey, decodeObjectId, IDEMPOTENCY_RESULT_TTL_MS} from '@lumi/contracts';
import type {ApplicationStatus, RecruitmentApplication, RecruitmentApplicationReceipt, RecruitmentApplications} from '@lumi/contracts';
import type {DatabaseSqlClient} from '@lumi/database';
import type {AuthDatabase} from '../identity/auth-types.js';
import type {EmailAuthService} from '../identity/email-auth.js';
import {recordMembershipChange} from './lifecycle.js';

const cooldownSeconds = 600;
const fail = (status: number, message = '报名操作未完成'): never => {throw new HttpException(message, status);};
const open = 'closed_at IS NULL AND expired_at IS NULL AND deadline_at>statement_timestamp()';
const blocked = `EXISTS (SELECT 1 FROM blocks WHERE (blocker_id=$1 AND blocked_id=$2)
  OR (blocker_id=$2 AND blocked_id=$1))`;
type Status = Exclude<ApplicationStatus, 'INVALID'>;
type Grant = {roleName: string | null; uid: string | null};
type Row = {id: string; applicant_id: string; status: Status; version: number; note: string;
  identity_grant: string | null; updated_at: Date; nickname?: string | null};
type Recruitment = {id: string; author_id: string; total_slots: number; open: boolean; closed: boolean; ended_at: Date;
  host_identity_grant:string|null; host_grant_version:number};
const transitions = {
  withdraw: ['PENDING', 'WITHDRAWN'], leave: ['APPROVED', 'LEFT'],
  approve: ['PENDING', 'APPROVED'], reject: ['PENDING', 'REJECTED'], remove: ['APPROVED','REMOVED'],
} as const;

function id(value: unknown) {
  try {return decodeObjectId(value);} catch {return fail(404);}
}

function text(value: unknown, limit: number) {
  if (typeof value !== 'string' || /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(value)) return fail(400);
  const trimmed = value.trim();
  if (!trimmed || [...trimmed].length > limit) return fail(400);
  return trimmed;
}

export class RecruitmentApplicationService {
  private readonly key?: Buffer;
  private readonly fingerprintKey?: Buffer;
  constructor(private readonly db: AuthDatabase, private readonly auth: EmailAuthService, seed?: Uint8Array) {
    if (seed) {
      this.key = createHmac('sha256', seed).update('lumi-recruitment-grant-v1').digest();
      this.fingerprintKey = createHmac('sha256', seed).update('lumi-recruitment-request-v1').digest();
    }
  }

  private async actor(cookie: string | undefined, expected: unknown) {
    const token = this.auth.readCookie(cookie, 'lumi_session');
    const user = await this.auth.session(token);
    if (!user) return fail(401);
    if (user.id !== expected) return fail(412);
    return {token, userId: user.id};
  }

  private async recruitment(tx: DatabaseSqlClient, recruitmentId: string) {
    const result = await tx.query(`SELECT r.id,r.author_id,r.total_slots,r.host_identity_grant,r.host_grant_version,(r.${open}) AS open,
      r.closed_at IS NOT NULL AS closed, COALESCE(r.closed_at,r.deadline_at) AS ended_at FROM recruitments r JOIN users u ON u.id=r.author_id
      WHERE r.id=$1 AND u.deleted_at IS NULL AND u.status='ACTIVE'`, [recruitmentId]);
    return (result.rows[0] as Recruitment | undefined) ?? fail(404);
  }

  private seal(grant: Grant, recruitmentId: string, applicantId: string) {
    if (!grant.roleName && !grant.uid) return null;
    if (!this.key) return fail(503);
    const nonce = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.key, nonce);
    cipher.setAAD(Buffer.from(recruitmentId + ':' + applicantId));
    const ciphertext = Buffer.concat([cipher.update(JSON.stringify(grant), 'utf8'), cipher.final()]);
    return Buffer.concat([nonce, cipher.getAuthTag(), ciphertext]).toString('base64url');
  }

  private unseal(value: string | null, recruitmentId: string, applicantId: string): Grant {
    if (!value || !this.key) return {roleName:null, uid:null};
    const data = Buffer.from(value, 'base64url');
    const decipher = createDecipheriv('aes-256-gcm', this.key, data.subarray(0, 12));
    decipher.setAAD(Buffer.from(recruitmentId + ':' + applicantId));
    decipher.setAuthTag(data.subarray(12, 28));
    return JSON.parse(Buffer.concat([decipher.update(data.subarray(28)), decipher.final()]).toString('utf8')) as Grant;
  }

  private async history(tx: DatabaseSqlClient, applicationId: string, version: number): Promise<RecruitmentApplication['history']> {
    const result = await tx.query(`SELECT version,to_status,created_at FROM application_events
      WHERE application_id=$1 AND version<=$2 ORDER BY version`, [applicationId,version]);
    return (result.rows as {version:number; to_status:Status; created_at:Date}[]).map(event =>
      ({version:event.version,status:event.to_status,createdAt:new Date(event.created_at).toISOString()}));
  }

  private async view(tx: DatabaseSqlClient, row: Row, recruitment: Recruitment, includeHistory: boolean): Promise<RecruitmentApplication> {
    const active = row.status === 'PENDING' || row.status === 'APPROVED';
    const invalid = active && (recruitment.closed || (!recruitment.open && row.status==='PENDING'));
    const status = invalid ? 'INVALID' : row.status;
    const grant = active && !invalid ? this.unseal(row.identity_grant, recruitment.id, row.applicant_id) : {roleName:null, uid:null};
    const history = includeHistory ? await this.history(tx,row.id,row.version) : [];
    if (includeHistory) {
      if (status === 'INVALID') history.push({version:row.version+1,status,createdAt:new Date(recruitment.ended_at).toISOString()});
    }
    const retryAt = row.status === 'WITHDRAWN' || row.status === 'LEFT'
      ? new Date(new Date(row.updated_at).getTime() + cooldownSeconds * 1000).toISOString() : null;
    return {id:row.id,version:row.version,status,note:row.note,...grant,nickname:row.nickname ?? null,retryAt,history};
  }

  async list(value: string, cookie: string | undefined, expected: unknown, cursor: unknown, filter?: unknown): Promise<RecruitmentApplications> {
    const {token,userId} = await this.actor(cookie, expected);
    const recruitmentId = id(value);
    const initial = await this.recruitment(this.db, recruitmentId);
    return this.db.transaction(async tx => {
      await tx.query('SELECT id FROM users WHERE id IN ($1,$2) ORDER BY id FOR SHARE', [userId,initial.author_id]);
      const current = await this.auth.session(token,tx);
      if (!current || current.id!==userId) return fail(401);
      await tx.query('SELECT id FROM recruitments WHERE id=$1 FOR SHARE', [recruitmentId]);
      return this.listFor(tx,await this.recruitment(tx,recruitmentId),userId,cursor,filter);
    });
  }

  private async listFor(tx:DatabaseSqlClient,recruitment:Recruitment,userId:string,cursor:unknown,filter:unknown) {
    const owner = userId === recruitment.author_id;
    if (filter !== undefined && (!owner || (filter !== 'PENDING' && filter !== 'APPROVED'))) return fail(400);
    const result = owner
      ? await tx.query(`SELECT a.*,p.nickname FROM recruitment_applications a
          JOIN users u ON u.id=a.applicant_id AND u.status='ACTIVE' AND u.deleted_at IS NULL
          LEFT JOIN profiles pr ON pr.user_id=a.applicant_id
          LEFT JOIN profile_publications p ON p.id=pr.public_revision_id AND p.user_id=a.applicant_id
          WHERE a.recruitment_id=$1 AND ($2::uuid IS NULL OR a.id>$2) AND ($4::text IS NULL OR a.status=$4)
          AND NOT EXISTS (SELECT 1 FROM blocks b WHERE (b.blocker_id=$3 AND b.blocked_id=a.applicant_id)
            OR (b.blocker_id=a.applicant_id AND b.blocked_id=$3)) ORDER BY a.id LIMIT 31`,
        [recruitment.id, cursor === undefined ? null : id(cursor), userId,filter??null])
      : await tx.query('SELECT * FROM recruitment_applications WHERE recruitment_id=$1 AND applicant_id=$2', [recruitment.id,userId]);
    const rows = result.rows as Row[];
    const items = [];
    for (const row of rows.slice(0, 30)) items.push(await this.view(tx, row, recruitment, !owner));
    const separated = !owner && (await tx.query('SELECT 1 WHERE ' + blocked, [userId,recruitment.author_id])).rows.length>0;
    const canApply = !owner && recruitment.open && !separated;
    const canReadHostGrant = !recruitment.closed && (owner || (!separated && rows[0]?.status==='APPROVED'));
    const hostGrant = canReadHostGrant ? {
      ...this.unseal(recruitment.host_identity_grant,recruitment.id,recruitment.author_id),
      version:recruitment.host_grant_version,
    } : undefined;
    return {owner,canApply,items,nextCursor:rows.length>30 ? rows[29].id : null,...(hostGrant && {hostGrant})};
  }

  async changeHostGrant(value:string,cookie:string|undefined,expected:unknown,body:unknown) {
    const {token,userId} = await this.actor(cookie,expected);
    const recruitmentId = id(value);
    if (!body || typeof body!=='object' || Array.isArray(body)) return fail(400);
    const input = body as Record<string,unknown>;
    const {version} = input;
    if (typeof version!=='number' || !Number.isSafeInteger(version) || version<0 ||
      Object.keys(input).some(key=>!['version','roleName','uid'].includes(key))) return fail(400);
    const grant:Grant = {
      roleName:input.roleName===undefined ? null : text(input.roleName,64),
      uid:input.uid===undefined ? null : text(input.uid,64),
    };
    return this.db.transaction(async tx=>{
      await tx.query('SELECT id FROM users WHERE id=$1 FOR UPDATE',[userId]);
      const current = await this.auth.session(token,tx,true);
      if (!current || current.id!==userId) return fail(401);
      const locked = await tx.query('SELECT id FROM recruitments WHERE id=$1 AND author_id=$2 FOR UPDATE',[recruitmentId,userId]);
      if (!locked.rows.length) return fail(404);
      const recruitment = await this.recruitment(tx,recruitmentId);
      if (recruitment.closed) return fail(409);
      const prior = this.unseal(recruitment.host_identity_grant,recruitmentId,userId);
      const same = prior.roleName===grant.roleName && prior.uid===grant.uid;
      if (same && recruitment.host_grant_version===version+1) return {version:version+1};
      if (recruitment.host_grant_version!==version) return fail(409);
      if (same) return {version};
      await tx.query('UPDATE recruitments SET host_identity_grant=$2,host_grant_version=host_grant_version+1 WHERE id=$1',
        [recruitmentId,this.seal(grant,recruitmentId,userId)]);
      return {version:version+1};
    });
  }

  async change(value: string, cookie: string | undefined, expected: unknown, body: unknown, key: unknown): Promise<RecruitmentApplicationReceipt> {
    const {token,userId} = await this.actor(cookie, expected);
    let requestKey: string;
    try {requestKey = decodeIdempotencyKey(key);} catch {return fail(400);}
    if (!body || typeof body !== 'object' || Array.isArray(body)) return fail(400);
    const request = body as Record<string, unknown>;
    const {action,version} = request;
    if (typeof action !== 'string' || (action !== 'apply' && action !== 'revokeGrant' && !Object.hasOwn(transitions, action)) ||
      typeof version !== 'number' || !Number.isSafeInteger(version) || version < 0) return fail(400);
    const applying = action === 'apply';
    const revokingGrant = action === 'revokeGrant';
    const availableAfterDeadline = action === 'leave' || action === 'remove' || revokingGrant;
    const moderation = action === 'approve' || action === 'reject' || action === 'remove';
    const fields = applying ? ['action','version','note','roleName','uid'] : moderation ? ['action','version','applicationId'] : ['action','version'];
    if (Object.keys(request).some(field => !fields.includes(field))) return fail(400);
    const recruitmentId = id(value);
    const initial = await this.recruitment(this.db, recruitmentId);
    if (moderation !== (initial.author_id === userId)) return fail(403);
    let applicantId = userId;
    const applicationId = moderation ? id(request.applicationId) : null;
    if (moderation) {
      const result = await this.db.query('SELECT applicant_id FROM recruitment_applications WHERE recruitment_id=$1 AND id=$2',
        [recruitmentId,applicationId]);
      applicantId = (result.rows[0] as {applicant_id:string} | undefined)?.applicant_id ?? fail(404);
    }
    const note = applying ? text(request.note, 300) : null;
    const identityGrant = applying ? {
      roleName:request.roleName === undefined ? null : text(request.roleName, 64),
      uid:request.uid === undefined ? null : text(request.uid, 64),
    } : null;
    if (!this.fingerprintKey) return fail(503);
    const fingerprint = createHmac('sha256',this.fingerprintKey)
      .update(JSON.stringify([recruitmentId,action,version,applicationId,note,identityGrant])).digest('hex');

    return this.db.transaction(async tx => {
      await tx.query('SELECT id FROM users WHERE id IN ($1,$2) ORDER BY id FOR UPDATE', [initial.author_id,applicantId]);
      const current = await this.auth.session(token, tx, true);
      if (!current) return fail(401);
      if (userId !== current.id) return fail(412);
      await tx.query('SELECT id FROM recruitments WHERE id=$1 FOR UPDATE', [recruitmentId]);
      const recruitment = await this.recruitment(tx, recruitmentId);
      const replay = await tx.query(`SELECT q.request_fingerprint,q.application_id,q.version,e.to_status
        FROM recruitment_application_requests q JOIN application_events e
          ON e.application_id=q.application_id AND e.version=q.version
        WHERE q.operator_id=$1 AND q.action=$2 AND q.request_key=$3 AND q.expires_at>statement_timestamp()`, [userId,action,requestKey]);
      const receipt = replay.rows[0] as {request_fingerprint:string;application_id:string;version:number;to_status:Status} | undefined;
      if (receipt) {
        if (receipt.request_fingerprint !== fingerprint) return fail(409);
        return {id:receipt.application_id,version:receipt.version,status:receipt.to_status,
          history:moderation ? [] : await this.history(tx,receipt.application_id,receipt.version)};
      }
      if (recruitment.closed || (!recruitment.open && !availableAfterDeadline)) return fail(409);
      if (applying || action === 'approve') {
        const inactive = await tx.query(`SELECT 1 FROM users WHERE id=$1 AND (status<>'ACTIVE' OR deleted_at IS NOT NULL)`, [applicantId]);
        if (inactive.rows.length || (await tx.query('SELECT 1 WHERE ' + blocked, [initial.author_id,applicantId])).rows.length) return fail(403);
      }
      const result = await tx.query(`SELECT *, updated_at+interval '1 second'*$3>statement_timestamp() AS cooling
        FROM recruitment_applications WHERE recruitment_id=$1 AND applicant_id=$2`, [recruitmentId,applicantId,cooldownSeconds]);
      const prior = result.rows[0] as (Row & {cooling:boolean}) | undefined;
      if ((prior?.version ?? 0) !== version) return fail(409);
      let status: Status;
      if (revokingGrant) {
        if (!prior || (prior.status!=='PENDING' && prior.status!=='APPROVED')) return fail(409);
        status = prior.status;
      } else if (applying) {
        if (prior && prior.status !== 'LEFT' && prior.status !== 'WITHDRAWN') return fail(409);
        if (prior?.cooling) return fail(429, '撤回或退出 10 分钟后可重新报名');
        status = 'PENDING';
      } else {
        const [from,to] = transitions[action as keyof typeof transitions];
        if (!prior || prior.status !== from) return fail(409);
        status = to;
      }
      if (action === 'approve') {
        const count = await tx.query(`SELECT count(*)::int AS count FROM recruitment_applications WHERE recruitment_id=$1 AND status='APPROVED'`, [recruitmentId]);
        if ((count.rows[0] as {count:number}).count >= recruitment.total_slots - 1) return fail(409, '名额已满');
      }
      const grant = identityGrant ? this.seal(identityGrant,recruitmentId,applicantId) : null;
      const available = `EXISTS (SELECT 1 FROM recruitments WHERE id=$1 AND ${availableAfterDeadline?'closed_at IS NULL':open})`;
      const written = revokingGrant
        ? await tx.query('UPDATE recruitment_applications SET identity_grant=NULL WHERE id=$1 RETURNING *',[prior?.id])
        : prior
        ? await tx.query(`UPDATE recruitment_applications SET status=$3,version=version+1,updated_at=statement_timestamp(),
            note=COALESCE($4,note),identity_grant=CASE WHEN $3='APPROVED' THEN identity_grant ELSE $5 END
            WHERE recruitment_id=$1 AND id=$2 AND ${available} RETURNING *`, [recruitmentId,prior.id,status,note,grant])
        : await tx.query(`INSERT INTO recruitment_applications(recruitment_id,applicant_id,status,note,identity_grant)
            SELECT $1,$2,$3,$4,$5 WHERE ${available} RETURNING *`, [recruitmentId,applicantId,status,note,grant]);
      const row = written.rows[0] as Row | undefined;
      if (!row) return fail(409);
      if (!revokingGrant) {
        await tx.query(`INSERT INTO application_events(application_id,version,from_status,to_status,operator_id)
          VALUES ($1,$2,$3,$4,$5)`, [row.id,row.version,prior?.status ?? null,status,userId]);
      }
      if ((!revokingGrant && status==='APPROVED') || status==='LEFT' || status==='REMOVED') {
        await recordMembershipChange(tx,recruitmentId,recruitment.author_id,applicantId,row.id,row.version,status);
      }
      await tx.query('DELETE FROM recruitment_application_requests WHERE operator_id=$1 AND expires_at<=statement_timestamp()', [userId]);
      await tx.query(`INSERT INTO recruitment_application_requests(operator_id,action,request_key,request_fingerprint,application_id,version,expires_at)
        VALUES ($1,$2,$3,$4,$5,$6,statement_timestamp()+interval '1 millisecond'*$7)`,
        [userId,action,requestKey,fingerprint,row.id,row.version,IDEMPOTENCY_RESULT_TTL_MS]);
      return {id:row.id,version:row.version,status:row.status,history:moderation ? [] : await this.history(tx,row.id,row.version)};
    });
  }
}
