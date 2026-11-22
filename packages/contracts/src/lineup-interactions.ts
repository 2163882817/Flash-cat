import {ContractValidationError} from './core.ts';
import type {PublicLineupSummary} from './public-lineups.ts';

export interface LineupBookmarkState {
  active: boolean;
  version: number;
}

export interface LineupHelpfulState {
  count: number;
  marked: boolean;
  canMark: boolean;
}

export interface LineupInteractionState {
  bookmark: LineupBookmarkState;
  helpful: LineupHelpfulState;
}

export interface LineupBookmarkPage {
  items: {id: string; version: number; lineup: PublicLineupSummary | null}[];
  nextCursor: string | null;
}

export function decodeLineupBookmarkInput(value: unknown) {
  const invalid = () => new ContractValidationError('lineup-bookmark');
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw invalid();
  const {active, expectedVersion} = value as Record<string, unknown>;
  if (Object.keys(value).length !== 2 || typeof active !== 'boolean' || typeof expectedVersion !== 'number' ||
    !Number.isSafeInteger(expectedVersion) || expectedVersion < 0 || expectedVersion > 2147483647) throw invalid();
  return {active, expectedVersion};
}
