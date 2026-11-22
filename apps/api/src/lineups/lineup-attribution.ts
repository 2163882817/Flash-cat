import type {LineupAttribution, LineupSource} from '@lumi/contracts';
import type {DatabaseSqlClient} from '@lumi/database';
import {approvedLineupFrom, publicLineupRoots} from '@lumi/server-domain/public-visibility';

export interface LineupOriginRow {
  source_revision_id: string | null;
  original_revision_id: string | null;
}

export async function readLineupAttribution(db: DatabaseSqlClient, origin: LineupOriginRow, viewer?: string):
Promise<{attribution?: LineupAttribution}> {
  if (!origin.source_revision_id || !origin.original_revision_id) return {};
  const result = await db.query(`SELECT l.id AS "lineupId",origin.id AS "revisionId",l.author_id AS "authorId",
    (SELECT pr.nickname FROM profiles p JOIN profile_publications pr ON pr.id=p.public_revision_id AND pr.user_id=p.user_id
      WHERE p.user_id=l.author_id) AS nickname
    ${publicLineupRoots} JOIN LATERAL (SELECT r.id ${approvedLineupFrom}
     WHERE r.lineup_id=l.id AND r.id=ANY($1::uuid[])) origin ON true
    WHERE NOT EXISTS(SELECT 1 FROM blocks b WHERE (b.blocker_id=$2 AND b.blocked_id=l.author_id)
      OR (b.blocked_id=$2 AND b.blocker_id=l.author_id))`,
  [[origin.source_revision_id, origin.original_revision_id], viewer ?? null]);
  const sources = new Map((result.rows as LineupSource[]).map(item => [item.revisionId, item]));
  return {attribution: {source: sources.get(origin.source_revision_id) ?? null,
    original: sources.get(origin.original_revision_id) ?? null}};
}
