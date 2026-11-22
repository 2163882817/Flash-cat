import { ContractValidationError, decodeUtcTimestamp } from './core.ts';
import type { BrandedString, UtcTimestamp } from './core.ts';

export const WRITE_CONTRACT_VERSION = 1 as const;
// Idempotency records keep the request hash and result for 24 hours (tech doc §9.4).
export const IDEMPOTENCY_RESULT_TTL_MS = 24 * 60 * 60 * 1000;

const fail = (path: string): never => { throw new ContractValidationError(path); };
const record = (value: unknown, path: string): Record<string, unknown> => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return fail(path);
  return value as Record<string, unknown>;
};

// Same visible charset as requestId; 16–128 chars keep keys from being trivially guessable.
const IDEMPOTENCY_KEY_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{15,127}$/;

export type IdempotencyKey = BrandedString<'IdempotencyKey'>;
export function decodeIdempotencyKey(value: unknown): IdempotencyKey {
  if (typeof value !== 'string' || !IDEMPOTENCY_KEY_PATTERN.test(value)) return fail('idempotencyKey');
  return value as IdempotencyKey;
}

// Canonical lowercase SHA-256 hex of the request body.
export type RequestBodyHash = BrandedString<'RequestBodyHash'>;
export function decodeRequestBodyHash(value: unknown): RequestBodyHash {
  if (typeof value !== 'string' || !/^[0-9a-f]{64}$/.test(value)) return fail('requestHash');
  return value as RequestBodyHash;
}

// Operation label such as `POST:/posts`; no whitespace, query or fragment text.
export type IdempotencyOperation = BrandedString<'IdempotencyOperation'>;
export function decodeIdempotencyOperation(value: unknown): IdempotencyOperation {
  if (typeof value !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$/.test(value)) return fail('operation');
  return value as IdempotencyOperation;
}

export interface IdempotencyRecord {
  readonly key: IdempotencyKey;
  readonly operation: IdempotencyOperation;
  readonly requestHash: RequestBodyHash;
  // Replayable outcome: 2xx success or a stable 4xx business result; never a 5xx.
  readonly resultStatus: number;
  readonly createdAt: UtcTimestamp;
  readonly expiresAt: UtcTimestamp;
}

const decodeResultStatus = (value: unknown): number => {
  const replayable = (typeof value === 'number' && Number.isSafeInteger(value))
    && ((value >= 200 && value <= 299) || (value >= 400 && value <= 499));
  if (!replayable) return fail('resultStatus');
  return value;
};

export function decodeIdempotencyRecord(value: unknown): IdempotencyRecord {
  const input = record(value, 'idempotencyRecord');
  const createdAt = decodeUtcTimestamp(input.createdAt);
  const expiresAt = decodeUtcTimestamp(input.expiresAt);
  if (Date.parse(expiresAt) <= Date.parse(createdAt)) return fail('expiresAt');
  return Object.freeze({
    key: decodeIdempotencyKey(input.key),
    operation: decodeIdempotencyOperation(input.operation),
    requestHash: decodeRequestBodyHash(input.requestHash),
    resultStatus: decodeResultStatus(input.resultStatus),
    createdAt,
    expiresAt,
  });
}

// Same key with the same body replays the stored result; a different body is a conflict (409).
// Expiry handling stays in the service; this classifier never treats records as fresh writes.
export function idempotencyReplay(value: unknown, requestHash: unknown): 'REPLAY' | 'BODY_CONFLICT' {
  const decoded = decodeIdempotencyRecord(value);
  const hash = decodeRequestBodyHash(requestHash);
  return decoded.requestHash === hash ? 'REPLAY' : 'BODY_CONFLICT';
}

// Domain error extension per ADR-0002, sharing the 409 HTTP classification.
export const DOMAIN_ERROR_STATUS = Object.freeze({ IDEMPOTENCY_BODY_CONFLICT: 409 } as const);

export function decodeRevision(value: unknown): number {
  if (typeof value === 'number') {
    if (Number.isSafeInteger(value) && value >= 1) return value;
    return fail('revision');
  }
  if (typeof value === 'string' && /^[1-9]\d*$/.test(value)) {
    const parsed = Number(value);
    if (Number.isSafeInteger(parsed)) return parsed;
  }
  return fail('revision');
}

// Strong ETag only: `"7"`. Weak validators and `*` never express an exact revision precondition.
export function formatIfMatch(revision: number): string {
  return `"${decodeRevision(revision)}"`;
}

export function decodeIfMatch(value: unknown): number {
  if (typeof value !== 'string') return fail('ifMatch');
  const match = /^"([1-9]\d*)"$/.exec(value);
  if (!match) return fail('ifMatch');
  const parsed = Number(match[1]);
  return Number.isSafeInteger(parsed) ? parsed : fail('ifMatch');
}

export class RevisionConflictError extends Error {
  readonly name = 'RevisionConflictError';
  readonly code = 'REVISION_CONFLICT';
  readonly expected: number;
  readonly current: number;
  constructor(expected: number, current: number) {
    super('对象已被其他修改更新，请刷新后获取最新版本');
    this.expected = expected;
    this.current = current;
  }
}

export function isRevisionCurrent(expected: unknown, current: unknown): boolean {
  return decodeRevision(expected) === decodeRevision(current);
}

// Detects the mismatch only; merging versions or deciding the next step stays in the service.
export function assertRevisionMatches(expected: unknown, current: unknown): void {
  if (!isRevisionCurrent(expected, current)) {
    throw new RevisionConflictError(decodeRevision(expected), decodeRevision(current));
  }
}
