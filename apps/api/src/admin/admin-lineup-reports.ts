import {HttpException} from '@nestjs/common';
import {createHmac, timingSafeEqual} from 'node:crypto';
import {
  decodeAdminLineupReportCase,
  decodeAdminLineupReportPage,
  decodeLineupReportDecision,
  decodeObjectId,
  decodeReportState,
} from '@lumi/contracts';
import type {DatabaseSqlClient} from '@lumi/database';
import type {AuthDatabase} from '../identity/auth-types.js';
import {audit} from './admin-service.js';
import type {AdminAuthService} from './admin-service.js';

const fail = (status: number): never => { throw new HttpException('阵容举报处理未完成', status); };

const select = `SELECT k.*,
  r.payload->>'title' AS title,
  r.payload->>'gameplayId' AS gameplay_id,
  r.payload->>'gameVersion' AS game_version,
  EXISTS(SELECT 1 FROM lineup_revision_hides h WHERE h.revision_id=k.revision_id) AS hidden,
  (SELECT count(*)::int FROM lineup_reports WHERE case_id=k.id) AS count,
  COALESCE((SELECT jsonb_agg(jsonb_build_object('reason',s.reason,'details',s.details,'evidence',s.evidence))
    FROM (SELECT reason,details,evidence FROM lineup_reports WHERE case_id=k.id ORDER BY created_at DESC,id LIMIT 20) s),'[]'::jsonb) AS submissions,
  COALESCE((SELECT jsonb_agg(jsonb_build_object('fromState',e.from_state,'toState',e.to_state,'result',e.result,'createdAt',e.created_at))
    FROM (SELECT from_state,to_state,result,created_at FROM lineup_report_events WHERE case_id=k.id ORDER BY version DESC LIMIT 10) e),'[]'::jsonb) AS history
  FROM lineup_report_cases k
  JOIN lineup_revisions r ON r.id=k.revision_id AND r.lineup_id=k.lineup_id`;

type Row = {
  id: string;
  lineup_id: string;
  revision_id: string;
  revision_no: number;
  version: number;
  status: string;
  result: string | null;
  created_at: Date;
  updated_at: Date;
  title: string;
  gameplay_id: string;
  game_version: string | null;
  hidden: boolean;
  count: number;
  submissions: unknown[];
  history: {fromState: string; toState: string; result: string; createdAt: string}[];
};

const dto = (row: Row) => decodeAdminLineupReportCase({
  id: row.id,
  lineupId: row.lineup_id,
  revisionId: row.revision_id,
  revision: row.revision_no,
  version: row.version + row.count - 1,
  status: row.status,
  result: row.result,
  createdAt: new Date(row.created_at).toISOString(),
  updatedAt: new Date(row.updated_at).toISOString(),
  title: row.title,
  gameplayId: row.gameplay_id,
  gameVersion: row.game_version,
  hidden: row.hidden,
  count: row.count,
  submissions: row.submissions,
  history: row.history.map(event => ({...event, createdAt: new Date(event.createdAt).toISOString()})),
});

export class AdminLineupReportService {
  readonly #key: Buffer;

  constructor(
    private readonly db: AuthDatabase,
    private readonly auth: AdminAuthService,
    key: Uint8Array,
    private readonly namespace: string,
  ) {
    if (key.byteLength !== 32) throw Error('阵容举报后台游标配置无效');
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
      .update(JSON.stringify(['admin-lineup-report-v1', this.namespace, login, state, id]))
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
      return decodeAdminLineupReportPage({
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
    let id: string, input: ReturnType<typeof decodeLineupReportDecision>;
    try {
      id = decodeObjectId(value);
      input = decodeLineupReportDecision(body);
    } catch { return fail(400); }
    const hints = await this.db.query(
      'SELECT l.author_id FROM lineup_report_cases k JOIN lineups l ON l.id=k.lineup_id WHERE k.id=$1',
      [id],
    );
    const author = (hints.rows[0] as {author_id: string} | undefined)?.author_id;
    return this.auth.withPermission(raw, 'REVIEW_POSTS', author ? [author] : [], async (tx, permit) => {
      await this.#identity(tx, permit.adminId, login);
      const target = await tx.query('SELECT lineup_id,revision_id FROM lineup_report_cases WHERE id=$1', [id]);
      const relation = target.rows[0] as {lineup_id: string; revision_id: string} | undefined;
      if (!relation) return fail(404);
      // Same order as submission: users, lineup, revision, then report case.
      await tx.query('SELECT id FROM lineups WHERE id=$1 FOR SHARE', [relation.lineup_id]);
      await tx.query('SELECT id FROM lineup_revisions WHERE id=$1 FOR UPDATE', [relation.revision_id]);
      const found = await tx.query(select + ' WHERE k.id=$1 FOR UPDATE OF k', [id]);
      const row = found.rows[0] as Row;
      if (row.version + row.count - 1 !== input.expectedVersion
        || !['SUBMITTED', 'PROCESSING'].includes(row.status)
        || input.status === row.status) {
        return fail(409);
      }
      if (input.status === 'ACTIONED' && !row.hidden) {
        await tx.query(
          'INSERT INTO lineup_revision_hides(revision_id,admin_id,reason,request_id) VALUES($1,$2,$3,$4)',
          [relation.revision_id, permit.adminId, input.result, requestId ?? null],
        );
        await audit(
          tx,
          permit.adminId,
          permit.userId,
          'LINEUP_REVISION_HIDDEN',
          'SUCCESS',
          '举报处置隐藏阵容修订 ' + relation.revision_id,
          requestId,
        );
      }
      await tx.query(
        'UPDATE lineup_report_cases SET version=version+1,status=$2,result=$3,last_admin_id=$4,updated_at=clock_timestamp() WHERE id=$1',
        [id, input.status, input.result, permit.adminId],
      );
      await tx.query(
        'INSERT INTO lineup_report_events(case_id,version,from_state,to_state,result,admin_id,request_id) VALUES($1,$2,$3,$4,$5,$6,$7)',
        [id, row.version + 1, row.status, input.status, input.result, permit.adminId, requestId ?? null],
      );
      await audit(
        tx,
        permit.adminId,
        permit.userId,
        'LINEUP_REPORT_UPDATED',
        'SUCCESS',
        '阵容举报案件 ' + id + '：' + input.status,
        requestId,
      );
      return dto((await tx.query(select + ' WHERE k.id=$1', [id])).rows[0] as Row);
    }, requestId);
  }
}
