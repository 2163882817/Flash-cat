import {HttpException} from '@nestjs/common';
import {
  decodeObjectId,
  decodeUserDataExportList,
  decodeUserDataExportSummary,
} from '@lumi/contracts';
import type {UserDataExportBundle} from '@lumi/contracts';
import type {DatabaseSqlClient} from '@lumi/database';
import type {AuthDatabase} from '../identity/auth-types.js';
import type {EmailAuthService} from '../identity/email-auth.js';

const fail = (status: number, message = '数据导出请求未完成'): never => {
  throw new HttpException(message, status);
};

type ExportRow = {
  id: string;
  created_at: Date;
  expires_at: Date;
  downloaded_at: Date | null;
  expired: boolean;
};

const toSummary = (row: ExportRow) => decodeUserDataExportSummary({
  id: row.id,
  status: row.expired ? 'EXPIRED' : 'READY',
  createdAt: new Date(row.created_at).toISOString(),
  expiresAt: new Date(row.expires_at).toISOString(),
  downloadedAt: row.downloaded_at ? new Date(row.downloaded_at).toISOString() : null,
});

export class DataExportService {
  constructor(
    private readonly db: AuthDatabase,
    private readonly auth: EmailAuthService,
  ) {}

  guard(origin: unknown, csrf: unknown, cookie: string | undefined) {
    this.auth.authorize(origin, csrf, cookie);
  }

  #id(value: unknown) {
    try { return decodeObjectId(value); } catch { return fail(400); }
  }

  async #actor<T>(
    cookie: string | undefined,
    expected: unknown,
    run: (tx: DatabaseSqlClient, owner: string) => Promise<T>,
  ) {
    const owner = this.#id(expected);
    const raw = this.auth.readCookie(cookie, 'lumi_session');
    const initial = await this.auth.session(raw);
    if (!initial) return fail(401);
    if (initial.id !== owner) return fail(412);
    return this.db.transaction(async tx => {
      await tx.query('SELECT id FROM users WHERE id=$1 FOR UPDATE', [owner]);
      const current = await this.auth.session(raw, tx, true);
      if (!current) return fail(401);
      if (current.id !== owner) return fail(412);
      return run(tx, owner);
    });
  }

  list(cookie: string | undefined, expected: unknown) {
    return this.#actor(cookie, expected, async (tx, owner) => {
      const rows = await tx.query(
        `SELECT id, created_at, expires_at, downloaded_at, (expires_at <= clock_timestamp()) AS expired
          FROM user_data_exports
          WHERE user_id=$1
          ORDER BY created_at DESC LIMIT 20`,
        [owner],
      );
      return decodeUserDataExportList({
        items: (rows.rows as ExportRow[]).map(toSummary),
      });
    });
  }

  create(cookie: string | undefined, expected: unknown) {
    return this.#actor(cookie, expected, async (tx, owner) => {
      const recent = await tx.query(
        "SELECT count(*)::int AS count FROM user_data_exports WHERE user_id=$1 AND created_at > clock_timestamp() - interval '24 hours'",
        [owner],
      );
      if (Number((recent.rows[0] as {count: number}).count) >= 3) return fail(429, '24小时内最多生成3份数据副本');

      const profileRow = (await tx.query('SELECT nickname, bio FROM profiles WHERE user_id=$1', [owner])).rows[0] as
        | {nickname: string; bio: string}
        | undefined;
      const posts = await tx.query(
        `SELECT p.id, p.type, p.status, COALESCE(r.title, '') AS title, p.created_at
          FROM posts p
          LEFT JOIN post_revisions r ON r.post_id=p.id AND r.revision_no=p.revision
          WHERE p.author_id=$1
          ORDER BY p.created_at DESC LIMIT 200`,
        [owner],
      );
      const comments = await tx.query(
        `SELECT c.id, c.post_id, c.status, COALESCE(r.body, '') AS body, c.created_at
          FROM comments c
          LEFT JOIN comment_revisions r ON r.comment_id=c.id AND r.revision_no=1
          WHERE c.author_id=$1
          ORDER BY c.created_at DESC LIMIT 200`,
        [owner],
      );
      const lineups = await tx.query(
        `SELECT l.id, r.revision_no, COALESCE(r.payload->>'title', '') AS title, r.submitted_at
          FROM lineups l
          JOIN lineup_revisions r ON r.lineup_id=l.id
          WHERE l.author_id=$1
          ORDER BY r.submitted_at DESC LIMIT 200`,
        [owner],
      );
      const subscriptions = await tx.query(
        'SELECT event_id, reminder FROM community_event_subscriptions WHERE user_id=$1 ORDER BY event_id LIMIT 200',
        [owner],
      );
      const reports = await tx.query(
        `SELECT kind, id, reason, created_at FROM (
          SELECT 'post' AS kind, id, reason, created_at FROM post_reports WHERE reporter_id=$1
          UNION ALL
          SELECT 'comment' AS kind, id, reason, created_at FROM comment_reports WHERE reporter_id=$1
          UNION ALL
          SELECT 'lineup' AS kind, id, reason, created_at FROM lineup_reports WHERE reporter_id=$1
          UNION ALL
          SELECT 'profile' AS kind, id, reason, created_at FROM profile_reports WHERE reporter_id=$1
        ) own_reports ORDER BY created_at DESC LIMIT 200`,
        [owner],
      );

      const bundle: UserDataExportBundle = {
        schemaVersion: 1,
        exportedAt: new Date().toISOString(),
        userId: owner,
        profile: {nickname: profileRow?.nickname ?? '', bio: profileRow?.bio ?? ''},
        posts: (posts.rows as {id: string; type: string; status: string; title: string; created_at: Date}[]).map(row => ({
          id: row.id,
          type: row.type,
          status: row.status,
          title: row.title,
          createdAt: new Date(row.created_at).toISOString(),
        })),
        comments: (comments.rows as {id: string; post_id: string; status: string; body: string; created_at: Date}[]).map(row => ({
          id: row.id,
          postId: row.post_id,
          status: row.status,
          body: row.body,
          createdAt: new Date(row.created_at).toISOString(),
        })),
        lineups: (lineups.rows as {id: string; revision_no: number; title: string; submitted_at: Date}[]).map(row => ({
          id: row.id,
          revisionNo: row.revision_no,
          title: row.title,
          submittedAt: new Date(row.submitted_at).toISOString(),
        })),
        eventSubscriptions: (subscriptions.rows as {event_id: string; reminder: string | null}[]).map(row => ({
          eventId: row.event_id,
          reminder: row.reminder,
        })),
        reports: (reports.rows as {kind: 'post' | 'comment' | 'lineup' | 'profile'; id: string; reason: string; created_at: Date}[]).map(row => ({
          kind: row.kind,
          id: row.id,
          reason: row.reason,
          createdAt: new Date(row.created_at).toISOString(),
        })),
      };

      const inserted = await tx.query(
        `INSERT INTO user_data_exports(user_id,payload_json,created_at,expires_at)
          SELECT $1,$2,t,t+interval '24 hours' FROM (SELECT clock_timestamp() AS t) clock
          RETURNING id, created_at, expires_at, downloaded_at, false AS expired`,
        [owner, JSON.stringify(bundle)],
      );
      return toSummary(inserted.rows[0] as ExportRow);
    });
  }

  download(cookie: string | undefined, expected: unknown, rawId: unknown) {
    const id = this.#id(rawId);
    return this.#actor(cookie, expected, async (tx, owner) => {
      const found = await tx.query(
        'SELECT payload_json, (expires_at <= clock_timestamp()) AS expired FROM user_data_exports WHERE id=$1 AND user_id=$2 FOR UPDATE',
        [id, owner],
      );
      const row = found.rows[0] as {payload_json: UserDataExportBundle; expired: boolean} | undefined;
      if (!row) return fail(404);
      if (row.expired) return fail(410, '该数据副本已超过24小时下载有效期，请重新申请');
      await tx.query('UPDATE user_data_exports SET downloaded_at=clock_timestamp() WHERE id=$1', [id]);
      return row.payload_json;
    });
  }
}
