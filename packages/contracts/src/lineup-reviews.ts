import {ContractValidationError} from './core.ts';
import type {LineupAttribution, LineupDraftWrite} from './lineup-drafts.ts';
import {decodePostReviewReason} from './post-reviews.ts';

export interface LineupSubmission {
  id: string;
  lineupId: string;
  revision: number;
  draftVersion: number;
  state: 'PENDING_REVIEW' | 'APPROVED' | 'REJECTED';
  reason: string | null;
  submittedAt: string;
}

export interface LineupReviewItem extends LineupSubmission {
  authorId: string;
  payload: LineupDraftWrite;
  catalogPublications: Record<string, string>;
  catalogNames?: Record<string, string>;
  attribution?: LineupAttribution;
}

export function decodeLineupReviewDecision(value: unknown): {action: 'approve' | 'reject'; reason: string} {
  const invalid = () => new ContractValidationError('lineup-review.decision');
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw invalid();
  const input = value as Record<string, unknown>;
  if (Object.keys(input).length !== 2 || (input.action !== 'approve' && input.action !== 'reject')) throw invalid();
  return {action: input.action, reason: decodePostReviewReason(input.reason)};
}
