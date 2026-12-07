import {ContractValidationError, decodeCursorPage, decodeObjectId, decodeUtcTimestamp} from './core.ts';
import {decodePostReportDecision, decodeReportState, decodeReportSubmission} from './post-reports.ts';
import type {ReportState} from './post-reports.ts';

const fail = (): never => { throw new ContractValidationError('lineupReport'); };
const object = (value: unknown) => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return fail();
  return value as Record<string, unknown>;
};
const version = (value: unknown) => {
  if (!Number.isSafeInteger(value) || Number(value) < 1 || Number(value) > 2147483646) return fail();
  return Number(value);
};
const text = (value: unknown, min: number, max: number) => {
  if (typeof value !== 'string' || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\uD800-\uDFFF]/u.test(value)) return fail();
  const normalized = value.replace(/\r\n?/g, '\n').trim();
  if ([...normalized].length < min || [...normalized].length > max) return fail();
  return normalized;
};
const optionalResult = (value: unknown): string | null => value === null ? null : text(value, 1, 500);

export function decodeLineupReportInput(value: unknown) {
  const data = object(value);
  if (Object.keys(data).some(key => !['lineupId', 'revisionId', 'reason', 'details', 'evidence'].includes(key))) return fail();
  return {
    lineupId: decodeObjectId(data.lineupId),
    revisionId: decodeObjectId(data.revisionId),
    ...decodeReportSubmission(data),
  };
}

export interface LineupReportReceipt extends ReturnType<typeof decodeReportSubmission> {
  id: string;
  lineupId: string;
  revisionId: string;
  revision: number;
  status: ReportState;
  result: string | null;
  createdAt: string;
  updatedAt: string;
}

export function decodeLineupReportReceipt(value: unknown): LineupReportReceipt {
  const data = object(value);
  return {
    id: decodeObjectId(data.id),
    lineupId: decodeObjectId(data.lineupId),
    revisionId: decodeObjectId(data.revisionId),
    revision: version(data.revision),
    ...decodeReportSubmission(data),
    status: decodeReportState(data.status),
    result: optionalResult(data.result),
    createdAt: decodeUtcTimestamp(data.createdAt),
    updatedAt: decodeUtcTimestamp(data.updatedAt),
  };
}

export const decodeLineupReportPage = (value: unknown) => decodeCursorPage(value, decodeLineupReportReceipt);

export function decodeLineupReportDecision(value: unknown) {
  const decision = decodePostReportDecision(value);
  return {...decision, expectedVersion: version(decision.expectedVersion)};
}

export interface AdminLineupReportCase {
  id: string;
  lineupId: string;
  revisionId: string;
  revision: number;
  version: number;
  status: ReportState;
  result: string | null;
  createdAt: string;
  updatedAt: string;
  title: string;
  gameplayId: string;
  gameVersion: string | null;
  hidden: boolean;
  count: number;
  submissions: ReturnType<typeof decodeReportSubmission>[];
  history: {fromState: ReportState; toState: ReportState; result: string; createdAt: string}[];
}

export function decodeAdminLineupReportCase(value: unknown): AdminLineupReportCase {
  const data = object(value);
  if (typeof data.hidden !== 'boolean' || !Number.isSafeInteger(data.count) || Number(data.count) < 1
    || !Array.isArray(data.submissions) || data.submissions.length > 20
    || !Array.isArray(data.history) || data.history.length > 10) return fail();
  const gameVersion = data.gameVersion === null ? null : text(data.gameVersion, 1, 40);
  return {
    id: decodeObjectId(data.id),
    lineupId: decodeObjectId(data.lineupId),
    revisionId: decodeObjectId(data.revisionId),
    revision: version(data.revision),
    version: version(data.version),
    status: decodeReportState(data.status),
    result: optionalResult(data.result),
    createdAt: decodeUtcTimestamp(data.createdAt),
    updatedAt: decodeUtcTimestamp(data.updatedAt),
    title: text(data.title, 1, 80),
    gameplayId: text(data.gameplayId, 1, 64),
    gameVersion,
    hidden: data.hidden,
    count: Number(data.count),
    submissions: data.submissions.map(decodeReportSubmission),
    history: data.history.map(item => {
      const entry = object(item);
      return {
        fromState: decodeReportState(entry.fromState),
        toState: decodeReportState(entry.toState),
        result: text(entry.result, 1, 500),
        createdAt: decodeUtcTimestamp(entry.createdAt),
      };
    }),
  };
}

export const decodeAdminLineupReportPage = (value: unknown) => decodeCursorPage(value, decodeAdminLineupReportCase);
