import {ContractValidationError, decodeObjectId} from './core.ts';
import type {GameplayRulesetDefinition, RulesetSlotSelection} from './gameplay-rulesets.ts';

export const LINEUP_INVESTMENT_LEVELS = ['LOW', 'MEDIUM', 'HIGH', 'UNSPECIFIED'] as const;

export interface LineupDraftWrite {
  gameplayId: string;
  rulesetId: string;
  gameVersion: string | null;
  title: string;
  strategy: string;
  season: string;
  stage: string;
  investment: typeof LINEUP_INVESTMENT_LEVELS[number];
  investmentNotes: string;
  sequence: string;
  limitations: string;
  testingNotes: string;
  slots: (RulesetSlotSelection & {notes: string})[];
  alternatives: (RulesetSlotSelection & {notes: string})[];
  relatedPostId: string | null;
}

export interface LineupEditorRule {
  id: string;
  version: number;
  gameplayId: string;
  gameVersion: string | null;
  buildFields: GameplayRulesetDefinition['buildFields'];
  slots: {
    key: string;
    label: string;
    required: boolean;
    characters: {entryId: string; name: string}[];
  }[];
}

export interface LineupDraftSummary {
  id: string;
  version: number;
  rulesetId: string;
  gameplayId: string;
  title: string;
  updatedAt: string;
}

export interface SavedLineupDraft {
  id: string;
  version: number;
  payload: LineupDraftWrite;
  catalogPublications: Record<string, string>;
  updatedAt: string;
  attribution?: LineupAttribution;
}

export interface LineupSource {
  lineupId: string;
  revisionId: string;
  authorId: string;
  nickname: string | null;
}

export interface LineupAttribution {
  source: LineupSource | null;
  original: LineupSource | null;
}

const bad = (key: string): never => { throw new ContractValidationError(`lineup-draft.${key}`); };

function object(value: unknown, keys: string[], required: string[]) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return bad('object');
  const input = value as Record<string, unknown>;
  if (Object.keys(input).some(key => !keys.includes(key)) || required.some(key => !Object.hasOwn(input, key))) return bad('fields');
  return input;
}

function text(value: unknown, key: string, max: number, required = false): string {
  if (typeof value !== 'string' || [...value].length > max || /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(value)) return bad(key);
  const result = value.trim();
  if (required && !result) return bad(key);
  return result;
}

export function decodeLineupDraftWrite(value: unknown): LineupDraftWrite {
  const required = ['gameplayId', 'rulesetId', 'gameVersion', 'title', 'strategy', 'slots'];
  const input = object(value, [...required, 'season', 'stage', 'investment', 'investmentNotes', 'sequence', 'limitations', 'testingNotes', 'alternatives', 'relatedPostId'], required);
  const gameplayId = text(input.gameplayId, 'gameplayId', 64, true);
  if (!/^[a-z][a-z0-9_-]*$/.test(gameplayId)) return bad('gameplayId');
  const investment = input.investment === undefined ? 'UNSPECIFIED' : input.investment;
  if (!LINEUP_INVESTMENT_LEVELS.some(level => level === investment)) return bad('investment');
  const selections = (value: unknown, key: string) => {
    if (!Array.isArray(value) || value.length > 64) return bad(key);
    return value.map(item => {
      const fields = ['slotKey', 'entryId', 'formId', 'build'];
      const slot = object(item, [...fields, 'notes'], fields);
      const slotKey = text(slot.slotKey, 'slotKey', 64, true);
      if (!/^[a-z][a-z0-9_-]*$/.test(slotKey)) return bad('slotKey');
      const raw = slot.build;
      if (!raw || typeof raw !== 'object' || Array.isArray(raw) || Object.keys(raw).length > 32) return bad('build');
      const build = Object.fromEntries(Object.entries(raw).map(([name, condition]) => {
        if (!/^[a-z][a-z0-9_-]{0,63}$/.test(name)) return bad('build');
        if (typeof condition === 'number' && Number.isSafeInteger(condition)) return [name, condition];
        return [name, text(condition, 'build', 200, true)];
      }));
      return {slotKey, entryId: decodeObjectId(slot.entryId), formId: slot.formId === null ? null : decodeObjectId(slot.formId),
        build, notes: text(slot.notes === undefined ? '' : slot.notes, 'notes', 500)};
    });
  };
  const optional = (key: string, max: number) => text(input[key] === undefined ? '' : input[key], key, max);
  return {
    gameplayId, rulesetId: decodeObjectId(input.rulesetId),
    gameVersion: input.gameVersion === null ? null : text(input.gameVersion, 'gameVersion', 200, true),
    title: text(input.title, 'title', 100, true), strategy: text(input.strategy, 'strategy', 4000, true),
    season: optional('season', 100), stage: optional('stage', 100), investment: investment as LineupDraftWrite['investment'],
    investmentNotes: optional('investmentNotes', 1000), sequence: optional('sequence', 2000),
    limitations: optional('limitations', 2000), testingNotes: optional('testingNotes', 2000),
    slots: selections(input.slots, 'slots'), alternatives: selections(input.alternatives === undefined ? [] : input.alternatives, 'alternatives'),
    relatedPostId: input.relatedPostId === undefined || input.relatedPostId === null ? null : decodeObjectId(input.relatedPostId),
  };
}
