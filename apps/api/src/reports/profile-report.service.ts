import {HttpException} from '@nestjs/common';
import {createHash, createHmac, timingSafeEqual} from 'node:crypto';
import {
  decodeIdempotencyKey,
  decodeObjectId,
  decodeProfileReportInput,
  decodeProfileReportPage,
  decodeProfileReportReceipt,
} from '@lumi/contracts';
import type {DatabaseSqlClient} from '@lumi/database';
import type {AuthDatabase} from '../identity/auth-types.js';
import type {EmailAuthService} from '../identity/email-auth.js';

const fail = (status: number): never => { throw new HttpException('用户主页举报未完成', status); };
const receiptSelect = `SELECT r.id,r.target_user_id,r.reason,r.details,r.evidence,r.created_at,
  c.status,c.result,c.updated_at
  FROM profile_reports r JOIN profile_report_cases c ON c.id=r.case_id
  WHERE r.reporter_id=$1`;

type ReceiptRow = {
  id: string;
  target_user_id: string;
  reason: string;
  details: string;
  evidence: string;
  status: string;
  result: string | null;
  created_at: Date;
  updated_at: Date;
};

const receipt = (row: ReceiptRow) => decodeProfileReportReceipt({
  id: row.id,
  targetUserId: row.target_user_id,
  reason: row.reason,
  details: row.details,
  evidence: row.evidence,
  status: row.status,
  result: row.result,
  createdAt: new Date(row.created_at).toISOString(),
  updatedAt: new Date(row.updated_at).toISOString(),
});

export class ProfileReportService {
  readonly #key: Buffer;

  constructor(
    private readonly db: AuthDatabase,
    private readonly auth: EmailAuthService,
    key: Uint8Array,
    private readonly namespace: string,
  ) {
    if (key.byteLength !== 32) throw Error('用户主页举报游标配置无效');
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
      .update(JSON.stringify(['profile-report-receipt-v1', this.namespace, owner, id]))
      .digest('hex');
  }

  async #actor<T>(
    cookie: string | undefined,
    expected: unknown,
    targetUserId: string | undefined,
    run: (tx: DatabaseSqlClient, owner: string) => Promise<T>,
  ) {
    const owner = this.#id(expected);
    const raw = this.auth.readCookie(cookie, 'lumi_session');
    const initial = await this.auth.session(raw);
    if (!initial) return fail(401);
    if (initial.id !== owner) return fail(412);
    return this.db.transaction(async tx => {
      const ids = [...new Set(targetUserId ? [owner, targetUserId] : [owner])].sort();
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
    let input: ReturnType<typeof decodeProfileReportInput>, key: string;
    try {
      input = decodeProfileReportInput(body);
      key = decodeIdempotencyKey(rawKey);
    } catch { return fail(400); }
    const hash = createHash('sha256')
      .update(JSON.stringify([input.targetUserId, input.reason, input.details, input.evidence]))
      .digest('hex');
    return this.#actor(cookie, expected, input.targetUserId, async (tx, owner) => {
      if (owner === input.targetUserId) return fail(400);
      await tx.query(
        'DELETE FROM profile_report_submission_keys WHERE reporter_id=$1 AND key=$2 AND expires_at<=clock_timestamp()',
        [owner, key],
      );
      const old = await tx.query(
        'SELECT report_id,request_hash FROM profile_report_submission_keys WHERE reporter_id=$1 AND key=$2',
        [owner, key],
      );
      if (old.rows.length) {
        const saved = old.rows[0] as {report_id: string; request_hash: string};
        if (saved.request_hash !== hash) return fail(409);
        return this.#receipt(tx, owner, saved.report_id);
      }
      const visible = await tx.query(
        `SELECT p.public_revision_id
          FROM profiles p
          JOIN users u ON u.id=p.user_id AND u.status='ACTIVE' AND u.deleted_at IS NULL
          JOIN profile_publications pub ON pub.id=p.public_revision_id AND pub.user_id=p.user_id
          WHERE p.user_id=$1
            AND NOT EXISTS(SELECT 1 FROM profile_publication_hides h WHERE h.publication_id=pub.id)
            AND NOT EXISTS(SELECT 1 FROM blocks b WHERE (b.blocker_id=$2 AND b.blocked_id=p.user_id)
              OR (b.blocked_id=$2 AND b.blocker_id=p.user_id))
          FOR SHARE OF p`,
        [input.targetUserId, owner],
      );
      const publicationId = (visible.rows[0] as {public_revision_id: string} | undefined)?.public_revision_id;
      if (!publicationId) return fail(404);
      const existing = await tx.query(
        'SELECT id,request_hash FROM profile_reports WHERE reporter_id=$1 AND publication_id=$2',
        [owner, publicationId],
      );
      let id: string;
      if (existing.rows.length) {
        const saved = existing.rows[0] as {id: string; request_hash: string};
        if (saved.request_hash !== hash) return fail(409);
        id = saved.id;
      } else {
        const rate = await tx.query(
          `SELECT ((SELECT count(*) FROM post_reports WHERE reporter_id=$1 AND created_at>clock_timestamp()-interval '1 hour')
            +(SELECT count(*) FROM comment_reports WHERE reporter_id=$1 AND created_at>clock_timestamp()-interval '1 hour')
            +(SELECT count(*) FROM lineup_reports WHERE reporter_id=$1 AND created_at>clock_timestamp()-interval '1 hour')
            +(SELECT count(*) FROM profile_reports WHERE reporter_id=$1 AND created_at>clock_timestamp()-interval '1 hour'))::int AS count`,
          [owner],
        );
        if (Number((rate.rows[0] as {count: number}).count) >= 10) return fail(429);
        let cases = await tx.query(
          "SELECT id FROM profile_report_cases WHERE publication_id=$1 AND status IN ('SUBMITTED','PROCESSING') FOR UPDATE",
          [publicationId],
        );
        if (!cases.rows.length) {
          cases = await tx.query(
            'INSERT INTO profile_report_cases(target_user_id,publication_id) VALUES($1,$2) RETURNING id',
            [input.targetUserId, publicationId],
          );
        }
        const inserted = await tx.query(
          `INSERT INTO profile_reports(case_id,target_user_id,publication_id,reporter_id,reason,details,evidence,request_hash)
            VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
          [
            (cases.rows[0] as {id: string}).id,
            input.targetUserId,
            publicationId,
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
        `INSERT INTO profile_report_submission_keys(reporter_id,key,request_hash,report_id,created_at,expires_at)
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
      return decodeProfileReportPage({
        items,
        hasMore,
        nextCursor: hasMore && last ? last.id + '.' + this.#sign(owner, last.id) : null,
      });
    });
  }
}
