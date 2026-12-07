import {HttpException} from '@nestjs/common';
import {createHash, createHmac, timingSafeEqual} from 'node:crypto';
import {
  decodeIdempotencyKey,
  decodeLineupReportInput,
  decodeLineupReportPage,
  decodeLineupReportReceipt,
  decodeObjectId,
} from '@lumi/contracts';
import type {DatabaseSqlClient} from '@lumi/database';
import type {AuthDatabase} from '../identity/auth-types.js';
import type {EmailAuthService} from '../identity/email-auth.js';

const fail = (status: number): never => { throw new HttpException('阵容举报未完成', status); };
const receiptSelect = `SELECT r.id,r.lineup_id,r.revision_id,r.revision_no,r.reason,r.details,r.evidence,r.created_at,
  c.status,c.result,c.updated_at
  FROM lineup_reports r JOIN lineup_report_cases c ON c.id=r.case_id
  WHERE r.reporter_id=$1`;

type ReceiptRow = {
  id: string;
  lineup_id: string;
  revision_id: string;
  revision_no: number;
  reason: string;
  details: string;
  evidence: string;
  status: string;
  result: string | null;
  created_at: Date;
  updated_at: Date;
};

const receipt = (row: ReceiptRow) => decodeLineupReportReceipt({
  id: row.id,
  lineupId: row.lineup_id,
  revisionId: row.revision_id,
  revision: row.revision_no,
  reason: row.reason,
  details: row.details,
  evidence: row.evidence,
  status: row.status,
  result: row.result,
  createdAt: new Date(row.created_at).toISOString(),
  updatedAt: new Date(row.updated_at).toISOString(),
});

export class LineupReportService {
  readonly #key: Buffer;

  constructor(
    private readonly db: AuthDatabase,
    private readonly auth: EmailAuthService,
    key: Uint8Array,
    private readonly namespace: string,
  ) {
    if (key.byteLength !== 32) throw Error('阵容举报游标配置无效');
    this.#key = Buffer.from(key);
  }

  guard(origin: unknown, csrf: unknown, cookie: string | undefined) {
    this.auth.authorize(origin, csrf, cookie);
  }

  #id(value: unknown) {
    try { return decodeObjectId(value); } catch { return fail(400); }
  }

  #sign(owner: string, id: string) {
    return createHmac('sha256', this.#key)
      .update(JSON.stringify(['lineup-report-receipt-v1', this.namespace, owner, id]))
      .digest('hex');
  }

  async #actor<T>(
    cookie: string | undefined,
    expected: unknown,
    lineupId: string | undefined,
    run: (tx: DatabaseSqlClient, owner: string) => Promise<T>,
  ) {
    const owner = this.#id(expected);
    const raw = this.auth.readCookie(cookie, 'lumi_session');
    const initial = await this.auth.session(raw);
    if (!initial) return fail(401);
    if (initial.id !== owner) return fail(412);
    const hint = lineupId
      ? await this.db.query('SELECT author_id FROM lineups WHERE id=$1', [lineupId])
      : {rows: []};
    const author = (hint.rows[0] as {author_id: string} | undefined)?.author_id;
    return this.db.transaction(async tx => {
      const ids = [...new Set(author ? [owner, author] : [owner])].sort();
      await tx.query('SELECT id FROM users WHERE id=ANY($1::uuid[]) ORDER BY id FOR UPDATE', [ids]);
      const current = await this.auth.session(raw, tx, true);
      if (!current) return fail(401);
      if (current.id !== owner) return fail(412);
      return run(tx, owner);
    });
  }

  async #receipt(tx: DatabaseSqlClient, owner: string, id: string) {
    const rows = await tx.query(receiptSelect + ' AND r.id=$2', [owner, id]);
    if (!rows.rows.length) return fail(404);
    return receipt(rows.rows[0] as ReceiptRow);
  }

  async submit(cookie: string | undefined, body: unknown, rawKey: unknown, expected: unknown) {
    let input: ReturnType<typeof decodeLineupReportInput>, key: string;
    try {
      input = decodeLineupReportInput(body);
      key = decodeIdempotencyKey(rawKey);
    } catch { return fail(400); }
    const hash = createHash('sha256')
      .update(JSON.stringify([input.lineupId, input.revisionId, input.reason, input.details, input.evidence]))
      .digest('hex');
    return this.#actor(cookie, expected, input.lineupId, async (tx, owner) => {
      await tx.query(
        'DELETE FROM lineup_report_submission_keys WHERE reporter_id=$1 AND key=$2 AND expires_at<=clock_timestamp()',
        [owner, key],
      );
      const old = await tx.query(
        'SELECT report_id,request_hash FROM lineup_report_submission_keys WHERE reporter_id=$1 AND key=$2',
        [owner, key],
      );
      if (old.rows.length) {
        const saved = old.rows[0] as {report_id: string; request_hash: string};
        if (saved.request_hash !== hash) return fail(409);
        return this.#receipt(tx, owner, saved.report_id);
      }
      const existing = await tx.query(
        'SELECT id,request_hash FROM lineup_reports WHERE reporter_id=$1 AND revision_id=$2',
        [owner, input.revisionId],
      );
      let id: string;
      if (existing.rows.length) {
        const saved = existing.rows[0] as {id: string; request_hash: string};
        if (saved.request_hash !== hash) return fail(409);
        id = saved.id;
      } else {
        await tx.query('SELECT id FROM lineups WHERE id=$1 FOR SHARE', [input.lineupId]);
        const visible = await tx.query(
          `SELECT r.id,r.revision_no,l.author_id
            FROM lineups l
            JOIN users u ON u.id=l.author_id AND u.status='ACTIVE' AND u.deleted_at IS NULL
            JOIN lineup_revisions r ON r.lineup_id=l.id AND r.id=$2
            JOIN lineup_review_decisions d ON d.revision_id=r.id AND d.state='APPROVED'
            WHERE l.id=$1
              AND NOT EXISTS(SELECT 1 FROM lineup_revision_hides h WHERE h.revision_id=r.id)
              AND NOT EXISTS(SELECT 1 FROM blocks b WHERE (b.blocker_id=$3 AND b.blocked_id=l.author_id)
                OR (b.blocked_id=$3 AND b.blocker_id=l.author_id))
            FOR SHARE OF r`,
          [input.lineupId, input.revisionId, owner],
        );
        const target = visible.rows[0] as {id: string; revision_no: number; author_id: string} | undefined;
        if (!target) return fail(404);
        const rate = await tx.query(
          `SELECT ((SELECT count(*) FROM post_reports WHERE reporter_id=$1 AND created_at>clock_timestamp()-interval '1 hour')
            +(SELECT count(*) FROM comment_reports WHERE reporter_id=$1 AND created_at>clock_timestamp()-interval '1 hour')
            +(SELECT count(*) FROM lineup_reports WHERE reporter_id=$1 AND created_at>clock_timestamp()-interval '1 hour')
            +(SELECT count(*) FROM profile_reports WHERE reporter_id=$1 AND created_at>clock_timestamp()-interval '1 hour'))::int AS count`,
          [owner],
        );
        if (Number((rate.rows[0] as {count: number}).count) >= 10) return fail(429);
        let cases = await tx.query(
          "SELECT id FROM lineup_report_cases WHERE revision_id=$1 AND status IN ('SUBMITTED','PROCESSING') FOR UPDATE",
          [input.revisionId],
        );
        if (!cases.rows.length) {
          cases = await tx.query(
            'INSERT INTO lineup_report_cases(lineup_id,revision_id,revision_no) VALUES($1,$2,$3) RETURNING id',
            [input.lineupId, input.revisionId, target.revision_no],
          );
        }
        const inserted = await tx.query(
          `INSERT INTO lineup_reports(case_id,lineup_id,revision_id,revision_no,reporter_id,reason,details,evidence,request_hash)
            VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`,
          [
            (cases.rows[0] as {id: string}).id,
            input.lineupId,
            input.revisionId,
            target.revision_no,
            owner,
            input.reason,
            input.details,
            input.evidence,
            hash,
          ],
        );
        id = (inserted.rows[0] as {id: string}).id;
      }
      await tx.query(
        `INSERT INTO lineup_report_submission_keys(reporter_id,key,request_hash,report_id,created_at,expires_at)
          SELECT $1,$2,$3,$4,t,t+interval '24 hours' FROM (SELECT clock_timestamp() AS t) clock`,
        [owner, key, hash, id],
      );
      return this.#receipt(tx, owner, id);
    });
  }

  list(cookie: string | undefined, query: Record<string, unknown>, expected: unknown) {
    if (Object.keys(query).some(key => key !== 'cursor')) return fail(400);
    return this.#actor(cookie, expected, undefined, async (tx, owner) => {
      let after: string | null = null;
      if (query.cursor !== undefined) {
        if (typeof query.cursor !== 'string' || query.cursor.length !== 101) return fail(400);
        const [id, sig, ...extra] = query.cursor.split('.');
        after = this.#id(id);
        if (extra.length || !/^[a-f0-9]{64}$/.test(sig ?? '')
          || !timingSafeEqual(Buffer.from(sig, 'hex'), Buffer.from(this.#sign(owner, after), 'hex'))) {
          return fail(400);
        }
      }
      const rows = await tx.query(
        receiptSelect + ' AND ($2::uuid IS NULL OR r.id>$2) ORDER BY r.id LIMIT 21',
        [owner, after],
      );
      const items = (rows.rows as ReceiptRow[]).slice(0, 20).map(receipt);
      const last = items.at(-1);
      const hasMore = rows.rows.length > 20;
      return decodeLineupReportPage({
        items,
        hasMore,
        nextCursor: hasMore && last ? last.id + '.' + this.#sign(owner, last.id) : null,
      });
    });
  }
}
