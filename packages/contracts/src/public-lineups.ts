import type {LineupAttribution, LineupDraftWrite} from './lineup-drafts.ts';

export interface PublicLineupSummary {
  id: string;
  revisionId: string;
  revision: number;
  title: string;
  gameplayId: string;
  gameVersion: string | null;
  publishedAt: string;
}

export interface PublicLineupSlot {
  key: string;
  label: string;
  character: {entryId: string; publicationId: string; name: string} | null;
  unavailable: boolean;
  build: {label: string; value: string | number}[];
  notes: string;
}

export interface PublicLineupDetail extends PublicLineupSummary {
  currentRevisionId: string;
  rulesetVersion: number;
  conditions: Pick<LineupDraftWrite, 'season' | 'stage' | 'investment' | 'investmentNotes' | 'limitations' | 'testingNotes'>;
  strategy: string;
  sequence: string;
  slots: PublicLineupSlot[];
  alternatives: PublicLineupSlot[];
  relatedPost: {id: string; title: string} | null;
  relatedPostUnavailable: boolean;
  attribution?: LineupAttribution;
}

export interface PublicLineupPage {
  items: PublicLineupSummary[];
  nextCursor: string | null;
}
