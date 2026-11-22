import type {LineupDraftWrite, LineupReviewItem, LineupSubmission} from '@lumi/contracts';
import type {LineupOriginRow} from './lineup-attribution.js';

export type LineupReviewRow = LineupOriginRow & {
  id: string;
  lineup_id: string;
  author_id: string;
  revision_no: number;
  draft_version: number;
  submitted_at: Date | string;
  payload: LineupDraftWrite;
  catalog_publications: Record<string, string>;
  state: 'APPROVED' | 'REJECTED' | null;
  reason: string | null;
  admin_id: string | null;
};

export const lineupReviewFrom = `FROM lineup_revisions r JOIN lineups l ON l.id=r.lineup_id
  LEFT JOIN lineup_review_decisions d ON d.revision_id=r.id`;

export const lineupReviewSelect = `SELECT r.*, l.author_id, d.state, d.reason, d.admin_id ${lineupReviewFrom}`;

export function lineupSubmission(row: LineupReviewRow): LineupSubmission {
  return {id: row.id, lineupId: row.lineup_id, revision: row.revision_no, draftVersion: row.draft_version,
    state: row.state ?? 'PENDING_REVIEW', reason: row.reason, submittedAt: new Date(row.submitted_at).toISOString()};
}

export function lineupReviewItem(row: LineupReviewRow): LineupReviewItem {
  return {...lineupSubmission(row), authorId: row.author_id, payload: row.payload,
    catalogPublications: row.catalog_publications};
}
