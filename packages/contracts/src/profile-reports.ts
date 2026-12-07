import {ContractValidationError, decodeCursorPage, decodeObjectId, decodeUtcTimestamp} from './core.ts';
import {decodePostReportDecision, decodeReportState, decodeReportSubmission} from './post-reports.ts';
import type {ReportState} from './post-reports.ts';

const fail = (): never => { throw new ContractValidationError('profileReport'); };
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

export function decodeProfileReportInput(value: unknown) {
  const data = object(value);
  if (Object.keys(data).some(key => !['targetUserId', 'reason', 'details', 'evidence'].includes(key))) return fail();
  return {
    targetUserId: decodeObjectId(data.targetUserId),
    ...decodeReportSubmission(data),
  };
}

export interface ProfileReportReceipt extends ReturnType<typeof decodeReportSubmission> {
  id: string;
  targetUserId: string;
  status: ReportState;
  result: string | null;
  createdAt: string;
  updatedAt: string;
}

export function decodeProfileReportReceipt(value: unknown): ProfileReportReceipt {
  const data = object(value);
  return {
    id: decodeObjectId(data.id),
    targetUserId: decodeObjectId(data.targetUserId),
    ...decodeReportSubmission(data),
    status: decodeReportState(data.status),
    result: optionalResult(data.result),
    createdAt: decodeUtcTimestamp(data.createdAt),
    updatedAt: decodeUtcTimestamp(data.updatedAt),
  };
}

export const decodeProfileReportPage = (value: unknown) => decodeCursorPage(value, decodeProfileReportReceipt);

export function decodeProfileReportDecision(value: unknown) {
  const decision = decodePostReportDecision(value);
  return {...decision, expectedVersion: version(decision.expectedVersion)};
}

export interface AdminProfileReportCase {
  id: string;
  targetUserId: string;
  publicationId: string;
  version: number;
  status: ReportState;
  result: string | null;
  createdAt: string;
  updatedAt: string;
  nickname: string;
  bio: string;
  hidden: boolean;
  count: number;
  submissions: ReturnType<typeof decodeReportSubmission>[];
  history: {fromState: ReportState; toState: ReportState; result: string; createdAt: string}[];
}

export function decodeAdminProfileReportCase(value: unknown): AdminProfileReportCase {
  const data = object(value);
  if (typeof data.hidden !== 'boolean' || !Number.isSafeInteger(data.count) || Number(data.count) < 1
    || !Array.isArray(data.submissions) || data.submissions.length > 20
    || !Array.isArray(data.history) || data.history.length > 10) return fail();
  return {
    id: decodeObjectId(data.id),
    targetUserId: decodeObjectId(data.targetUserId),
    publicationId: decodeObjectId(data.publicationId),
    version: version(data.version),
    status: decodeReportState(data.status),
    result: optionalResult(data.result),
    createdAt: decodeUtcTimestamp(data.createdAt),
    updatedAt: decodeUtcTimestamp(data.updatedAt),
    nickname: text(data.nickname, 1, 20),
    bio: text(data.bio, 0, 200),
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

export const decodeAdminProfileReportPage = (value: unknown) => decodeCursorPage(value, decodeAdminProfileReportCase);
