import type {DatabaseSqlClient} from '@lumi/database';
import type {AuthDatabase} from '../identity/auth-types.js';

export interface AccountErasureSummary {
  revokedSessions: number;
  withdrawnPosts: number;
  clearedDrafts: number;
  clearedEventSubscriptions: number;
  clearedExports: number;
}

async function applyUserErasure(tx: DatabaseSqlClient, userId: string): Promise<AccountErasureSummary> {
  const sessions = await tx.query(
    'UPDATE sessions SET revoked_at=clock_timestamp() WHERE user_id=$1 AND revoked_at IS NULL RETURNING id',
    [userId],
  );
  const posts = await tx.query(
    "UPDATE posts SET status='DELETED',published_revision=NULL,updated_at=clock_timestamp() WHERE author_id=$1 AND status<>'DELETED' RETURNING id",
    [userId],
  );
  const postDrafts = await tx.query('DELETE FROM post_drafts WHERE owner_id=$1 RETURNING id', [userId]);
  const lineupDrafts = await tx.query('DELETE FROM lineup_drafts WHERE owner_id=$1 RETURNING id', [userId]);
  const subscriptions = await tx.query(
    'DELETE FROM community_event_subscriptions WHERE user_id=$1 RETURNING event_id',
    [userId],
  );
  const exportsRemoved = await tx.query('DELETE FROM user_data_exports WHERE user_id=$1 RETURNING id', [userId]);

  await tx.query(
    "UPDATE profiles SET public_revision_id=NULL,nickname='已注销用户',bio='',avatar_media_id=NULL,updated_at=clock_timestamp() WHERE user_id=$1",
    [userId],
  );
  await tx.query(
    "UPDATE users SET status='DELETED',deleted_at=COALESCE(deleted_at,clock_timestamp()),notifications_suspended=true,revision=revision+1,updated_at=clock_timestamp() WHERE id=$1",
    [userId],
  );

  return {
    revokedSessions: sessions.rows.length,
    withdrawnPosts: posts.rows.length,
    clearedDrafts: postDrafts.rows.length + lineupDrafts.rows.length,
    clearedEventSubscriptions: subscriptions.rows.length,
    clearedExports: exportsRemoved.rows.length,
  };
}

/** Finalizes all pending account deletion requests whose 7-day withdraw window has elapsed. */
export async function finalizeDueAccountDeletions(
  db: AuthDatabase,
  asOf?: Date,
): Promise<{finalized: {userId: string; requestId: string; summary: AccountErasureSummary}[]}> {
  const due = await db.query(
    `SELECT id, user_id FROM account_deletion_requests
      WHERE status='PENDING' AND withdraw_until <= COALESCE($1::timestamptz, clock_timestamp())
      ORDER BY withdraw_until ASC LIMIT 50`,
    [asOf ? asOf.toISOString() : null],
  );
  const finalized: {userId: string; requestId: string; summary: AccountErasureSummary}[] = [];
  for (const row of due.rows as {id: string; user_id: string}[]) {
    const outcome = await db.transaction(async tx => {
      await tx.query('SELECT id FROM users WHERE id=$1 FOR UPDATE', [row.user_id]);
      const req = await tx.query(
        `SELECT id FROM account_deletion_requests
          WHERE id=$1 AND status='PENDING' AND withdraw_until <= COALESCE($2::timestamptz, clock_timestamp())
          FOR UPDATE`,
        [row.id, asOf ? asOf.toISOString() : null],
      );
      if (!req.rows.length) return null;
      const summary = await applyUserErasure(tx, row.user_id);
      await tx.query(
        `UPDATE account_deletion_requests
          SET status='COMPLETED', completed_at=GREATEST(withdraw_until, COALESCE($2::timestamptz, clock_timestamp()))
          WHERE id=$1`,
        [row.id, asOf ? asOf.toISOString() : null],
      );
      await tx.query(
        `INSERT INTO account_deletion_ledger(user_id,request_id,summary)
          VALUES($1,$2,$3)
          ON CONFLICT(user_id) DO UPDATE SET replayed_at=clock_timestamp(),summary=EXCLUDED.summary`,
        [row.user_id, row.id, JSON.stringify(summary)],
      );
      return {userId: row.user_id, requestId: row.id, summary};
    });
    if (outcome) finalized.push(outcome);
  }
  return {finalized};
}

/** Replays the immutable deletion ledger after a database backup restore. */
export async function replayDeletionLedger(db: AuthDatabase): Promise<{replayed: number}> {
  const entries = await db.query('SELECT user_id FROM account_deletion_ledger ORDER BY finalized_at ASC', []);
  let replayed = 0;
  for (const row of entries.rows as {user_id: string}[]) {
    await db.transaction(async tx => {
      await tx.query('SELECT id FROM users WHERE id=$1 FOR UPDATE', [row.user_id]);
      const summary = await applyUserErasure(tx, row.user_id);
      await tx.query(
        'UPDATE account_deletion_ledger SET replayed_at=clock_timestamp(),summary=$2 WHERE user_id=$1',
        [row.user_id, JSON.stringify(summary)],
      );
    });
    replayed++;
  }
  return {replayed};
}
