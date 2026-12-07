import {HttpException} from '@nestjs/common';
import {createHmac, timingSafeEqual} from 'node:crypto';
import {
  decodeAdminProfileReportCase,
  decodeAdminProfileReportPage,
  decodeObjectId,
  decodeProfileReportDecision,
  decodeReportState,
} from '@lumi/contracts';
import type {DatabaseSqlClient} from '@lumi/database';
import type {AuthDatabase} from '../identity/auth-types.js';
import {audit} from './admin-service.js';
import type {AdminAuthService} from './admin-service.js';

const fail = (status: number): never => { throw new HttpException('用户主页举报处理未完成', status); };

const select = `SELECT k.*,
  pub.nickname,
  pub.bio,
  EXISTS(SELECT 1 FROM profile_publication_hides h WHERE h.publication_id=k.publication_id) AS hidden,
  (SELECT count(*)::int FROM profile_reports WHERE case_id=k.id) AS count,
  COALESCE((SELECT jsonb_agg(jsonb_build_object('reason',s.reason,'details',s.details,'evidence',s.evidence))
    FROM (SELECT reason,details,evidence FROM profile_reports WHERE case_id=k.id ORDER BY created_at DESC,id LIMIT 20) s),'[]'::jsonb) AS submissions,
  COALESCE((SELECT jsonb_agg(jsonb_build_object('fromState',e.from_state,'toState',e.to_state,'result',e.result,'createdAt',e.created_at))
    FROM (SELECT from_state,to_state,result,created_at FROM profile_report_events WHERE case_id=k.id ORDER BY version DESC LIMIT 10) e),'[]'::jsonb) AS history
  FROM profile_report_cases k
  JOIN profile_publications pub ON pub.id=k.publication_id AND pub.user_id=k.target_user_id`;

type Row = {
  id: string;
  target_user_id: string;
  publication_id: string;
  version: number;
  status: string;
  result: string | null;
  created_at: Date;
  updated_at: Date;
  nickname: string;
  bio: string;
  hidden: boolean;
  count: number;
  submissions: unknown[];
  history: {fromState: string; toState: string; result: string; createdAt: string}[];
};

const dto = (row: Row) => decodeAdminProfileReportCase({
  id: row.id,
  targetUserId: row.target_user_id,
  publicationId: row.publication_id,
  version: row.version + row.count - 1,
  status: row.status,
  result: row.result,
  createdAt: new Date(row.created_at).toISOString(),
  updatedAt: new Date(row.updated_at).toISOString(),
  nickname: row.nickname,
  bio: row.bio,
  hidden: row.hidden,
  count: row.count,
  submissions: row.submissions,
  history: row.history.map(event => ({...event, createdAt: new Date(event.createdAt).toISOString()})),
});

export class AdminProfileReportService {
  readonly #key: Buffer;

  constructor(
    private readonly db: AuthDatabase,
    private readonly auth: AdminAuthService,
    key: Uint8Array,
    private readonly namespace: string,
  ) {
    if (key.byteLength !== 32) throw Error('用户主页举报后台游标配置无效');
    this.#key = Buffer.from(key);
  }

  guard(origin: unknown, csrf: unknown, cookie: string | undefined) {
    this.auth.authorize(origin, csrf, cookie);
  }

  #login(value: unknown) {
    if (typeof value !== 'string' || !/^[a-z0-9][a-z0-9_.-]{2,47}$/.test(value)) return fail(400);
    return value;
  }

  #sign(login: string, state: string, id: string) {
    return createHmac('sha256', this.#key)
      .update(JSON.stringify(['admin-profile-report-v1', this.namespace, login, state, id]))
      .digest('hex');
  }

  async #identity(tx: DatabaseSqlClient, id: string, login: string) {
    const found = await tx.query('SELECT login_name FROM admin_accounts WHERE id=$1', [id]);
    if ((found.rows[0] as {login_name: string} | undefined)?.login_name !== login) return fail(412);
  }

  async list(cookie: string | undefined, expected: unknown, query: Record<string, unknown>) {
    const raw = this.auth.readCookie(cookie);
    await this.auth.requirePermission(raw, 'REVIEW_POSTS');
    const login = this.#login(expected);
    if (Object.keys(query).some(key => !['state', 'cursor'].includes(key))) return fail(400);
    let state: string;
    try { state = decodeReportState(query.state ?? 'SUBMITTED'); } catch { return fail(400); }
    let after: string | null = null;
    if (query.cursor !== undefined) {
      if (typeof query.cursor !== 'string' || query.cursor.length !== 101) return fail(400);
      const [id, sig, ...extra] = query.cursor.split('.');
      try { after = decodeObjectId(id); } catch { return fail(400); }
      if (extra.length || !/^[a-f0-9]{64}$/.test(sig ?? '')
        || !timingSafeEqual(Buffer.from(sig, 'hex'), Buffer.from(this.#sign(login, state, after), 'hex'))) {
        return fail(400);
      }
    }
    return this.auth.withPermission(raw, 'REVIEW_POSTS', [], async (tx, permit) => {
      await this.#identity(tx, permit.adminId, login);
      const rows = await tx.query(
        select + ' WHERE k.status=$1 AND ($2::uuid IS NULL OR k.id>$2) ORDER BY k.id LIMIT 21',
        [state, after],
      );
      const items = (rows.rows as Row[]).slice(0, 20).map(dto);
      const last = items.at(-1);
      const hasMore = rows.rows.length > 20;
      return decodeAdminProfileReportPage({
        items,
        hasMore,
        nextCursor: hasMore && last ? last.id + '.' + this.#sign(login, state, last.id) : null,
      });
    });
  }

  async decide(cookie: string | undefined, expected: unknown, value: unknown, body: unknown, requestId?: string) {
    const raw = this.auth.readCookie(cookie);
    await this.auth.requirePermission(raw, 'REVIEW_POSTS', undefined, requestId);
    const login = this.#login(expected);
    let id: string, input: ReturnType<typeof decodeProfileReportDecision>;
    try {
      id = decodeObjectId(value);
      input = decodeProfileReportDecision(body);
    } catch { return fail(400); }
    const hints = await this.db.query('SELECT target_user_id FROM profile_report_cases WHERE id=$1', [id]);
    const targetUserId = (hints.rows[0] as {target_user_id: string} | undefined)?.target_user_id;
    return this.auth.withPermission(raw, 'REVIEW_POSTS', targetUserId ? [targetUserId] : [], async (tx, permit) => {
      await this.#identity(tx, permit.adminId, login);
      const target = await tx.query('SELECT target_user_id,publication_id FROM profile_report_cases WHERE id=$1', [id]);
      const relation = target.rows[0] as {target_user_id: string; publication_id: string} | undefined;
      if (!relation) return fail(404);
      // Lock profile before report case to stay consistent with submission and profile review.
      await tx.query('SELECT user_id FROM profiles WHERE user_id=$1 FOR UPDATE', [relation.target_user_id]);
      const found = await tx.query(select + ' WHERE k.id=$1 FOR UPDATE OF k', [id]);
      const row = found.rows[0] as Row;
      if (row.version + row.count - 1 !== input.expectedVersion
        || !['SUBMITTED', 'PROCESSING'].includes(row.status)
        || input.status === row.status) {
        return fail(409);
      }
      if (input.status === 'ACTIONED') {
        if (!row.hidden) {
          await tx.query(
            'INSERT INTO profile_publication_hides(publication_id,target_user_id,admin_id,reason,request_id) VALUES($1,$2,$3,$4,$5)',
            [relation.publication_id, relation.target_user_id, permit.adminId, input.result, requestId ?? null],
          );
          await audit(
            tx,
            permit.adminId,
            permit.userId,
            'PROFILE_PUBLICATION_HIDDEN',
            'SUCCESS',
            '举报处置下线公开主页快照 ' + relation.publication_id,
            requestId,
          );
        }
        await tx.query(
          'UPDATE profiles SET public_revision_id=NULL,updated_at=clock_timestamp() WHERE user_id=$1 AND public_revision_id=$2',
          [relation.target_user_id, relation.publication_id],
        );
      }
      await tx.query(
        'UPDATE profile_report_cases SET version=version+1,status=$2,result=$3,last_admin_id=$4,updated_at=clock_timestamp() WHERE id=$1',
        [id, input.status, input.result, permit.adminId],
      );
      await tx.query(
        'INSERT INTO profile_report_events(case_id,version,from_state,to_state,result,admin_id,request_id) VALUES($1,$2,$3,$4,$5,$6,$7)',
        [id, row.version + 1, row.status, input.status, input.result, permit.adminId, requestId ?? null],
      );
      await audit(
        tx,
        permit.adminId,
        permit.userId,
        'PROFILE_REPORT_UPDATED',
        'SUCCESS',
        '用户主页举报案件 ' + id + '：' + input.status,
        requestId,
      );
      return dto((await tx.query(select + ' WHERE k.id=$1', [id])).rows[0] as Row);
    }, requestId);
  }
}
