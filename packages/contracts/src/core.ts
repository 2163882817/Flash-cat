export const COMMON_CONTRACT_VERSION = 1 as const;
export const DEFAULT_PAGE_SIZE = 20;
export const MAX_PAGE_SIZE = 50;

declare const contractBrand: unique symbol;
export type BrandedString<Name extends string> = string & { readonly [contractBrand]: Name };
export type ObjectId = BrandedString<'ObjectId'>;
export type UtcTimestamp = BrandedString<'UtcTimestamp'>;
export type RequestId = BrandedString<'RequestId'>;
export type PageCursor = BrandedString<'PageCursor'>;
export type ServiceErrorCode = BrandedString<'ServiceErrorCode'>;
export type Decoder<T> = (value: unknown) => T;

export class ContractValidationError extends Error {
  readonly name = 'ContractValidationError';
  readonly code = 'CONTRACT_VALIDATION_FAILED';
  readonly path: string;
  constructor(path: string) {
    super(`契约字段不符合约定：${path}`);
    this.path = path;
  }
}

const invalid = (path: string): never => { throw new ContractValidationError(path); };
const object = (value: unknown, path: string): Record<string, unknown> => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return invalid(path);
  return value as Record<string, unknown>;
};

// Syntax validation does not prove randomness, identity, ownership or access.
export function decodeObjectId(value: unknown): ObjectId {
  if (typeof value !== 'string' || !/^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/i.test(value)) return invalid('id');
  return value.toLowerCase() as ObjectId;
}

export function decodeUtcTimestamp(value: unknown): UtcTimestamp {
  if (typeof value !== 'string') return invalid('timestamp');
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,6}))?Z$/.exec(value);
  if (!match) return invalid('timestamp');
  const [year, month, day, hour, minute, second] = match.slice(1, 7).map(Number);
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  if (year < 1 || month < 1 || month > 12 || day < 1 || day > days[month - 1] || hour > 23 || minute > 59 || second > 59) return invalid('timestamp');
  return value as UtcTimestamp;
}

export function decodeRequestId(value: unknown): RequestId {
  if (typeof value !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(value)) return invalid('requestId');
  return value as RequestId;
}

export function decodePageCursor(value: unknown): PageCursor {
  if (typeof value !== 'string' || !value || value.length > 2048 || /[\s\u0000-\u001f\u007f]/.test(value)) return invalid('cursor');
  return value as PageCursor;
}

export interface PageRequest {
  limit: number;
  cursor?: PageCursor;
}

export function decodePageRequest(value: unknown): PageRequest {
  const input = object(value, 'pagination');
  const raw = input.limit === undefined ? DEFAULT_PAGE_SIZE : input.limit;
  const limit = typeof raw === 'string' && /^[1-9]\d*$/.test(raw) ? Number(raw) : raw;
  if (typeof limit !== 'number' || !Number.isSafeInteger(limit) || limit < 1 || limit > MAX_PAGE_SIZE) return invalid('limit');
  return input.cursor === undefined ? { limit } : { limit, cursor: decodePageCursor(input.cursor) };
}

export interface CursorPage<T> {
  items: T[];
  nextCursor: PageCursor | null;
  hasMore: boolean;
}

export function decodeCursorPage<T>(value: unknown, decodeItem: Decoder<T>): CursorPage<T> {
  const input = object(value, 'page');
  if (!Array.isArray(input.items) || input.items.length > MAX_PAGE_SIZE) return invalid('items');
  if (typeof input.hasMore !== 'boolean') return invalid('hasMore');
  const nextCursor = input.hasMore ? decodePageCursor(input.nextCursor) : null;
  if (!input.hasMore && input.nextCursor !== null) return invalid('nextCursor');
  return { items: input.items.map(item => decodeItem(item)), nextCursor, hasMore: input.hasMore };
}

export interface ApiSuccess<T> {
  data: T;
  requestId: RequestId;
}

export function decodeApiSuccess<T>(value: unknown, decodeData: Decoder<T>): ApiSuccess<T> {
  const input = object(value, 'response');
  if (!Object.hasOwn(input, 'data')) return invalid('data');
  const requestId = decodeRequestId(input.requestId);
  return { data: decodeData(input.data), requestId };
}

export const API_ERROR_STATUS = Object.freeze({
  INVALID_ARGUMENT: 400,
  UNAUTHENTICATED: 401,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  REVISION_CONFLICT: 409,
  VALIDATION_FAILED: 422,
  RATE_LIMITED: 429,
  DEPENDENCY_UNAVAILABLE: 503,
  INTERNAL_ERROR: 500,
} as const);
export type CommonErrorCode = keyof typeof API_ERROR_STATUS;

export interface ApiErrorEnvelope {
  code: ServiceErrorCode;
  message: string;
  requestId: RequestId;
  details?: unknown;
}

export function decodeApiError(value: unknown): ApiErrorEnvelope {
  const input = object(value, 'error');
  if (typeof input.code !== 'string' || !/^[A-Z][A-Z0-9_]{0,63}$/.test(input.code)) return invalid('code');
  if (typeof input.message !== 'string' || !input.message.trim()) return invalid('message');
  const result: ApiErrorEnvelope = { code: input.code as ServiceErrorCode, message: input.message, requestId: decodeRequestId(input.requestId) };
  if (Object.hasOwn(input, 'details')) result.details = input.details;
  return result;
}

// Content publication and version applicability are separate dimensions.
export const CONTENT_STATE_CONTRACT_VERSION = 1 as const;
export const CONTENT_STATUSES = Object.freeze(['DRAFT', 'PENDING_REVIEW', 'REJECTED', 'PUBLISHED', 'HIDDEN', 'DELETED'] as const);
export type ContentStatus = typeof CONTENT_STATUSES[number];
export const VERSION_APPLICABILITIES = Object.freeze(['VERIFIED', 'NEEDS_REVIEW', 'HISTORICAL'] as const);
export type VersionApplicability = typeof VERSION_APPLICABILITIES[number];
export const CONTENT_ACTIONS = Object.freeze(['SUBMIT', 'APPROVE', 'REJECT', 'REVISE', 'HIDE', 'RESTORE', 'WITHDRAW', 'DELETE'] as const);
export type ContentAction = typeof CONTENT_ACTIONS[number];

export interface ContentState {
  readonly status: ContentStatus;
  readonly versionApplicability: VersionApplicability;
}

export function decodeContentStatus(value: unknown): ContentStatus {
  if (typeof value !== 'string' || !CONTENT_STATUSES.some(status => status === value)) return invalid('status');
  return value as ContentStatus;
}

export function decodeVersionApplicability(value: unknown): VersionApplicability {
  if (typeof value !== 'string' || !VERSION_APPLICABILITIES.some(status => status === value)) return invalid('versionApplicability');
  return value as VersionApplicability;
}

export function decodeContentAction(value: unknown): ContentAction {
  if (typeof value !== 'string' || !CONTENT_ACTIONS.some(action => action === value)) return invalid('action');
  return value as ContentAction;
}

export function decodeContentState(value: unknown): ContentState {
  const input = object(value, 'contentState');
  return Object.freeze({ status: decodeContentStatus(input.status), versionApplicability: decodeVersionApplicability(input.versionApplicability) });
}

const contentTransitions: Readonly<Record<ContentAction, readonly [ContentStatus, ContentStatus]>> = {
  SUBMIT: ['DRAFT', 'PENDING_REVIEW'],
  APPROVE: ['PENDING_REVIEW', 'PUBLISHED'],
  REJECT: ['PENDING_REVIEW', 'REJECTED'],
  REVISE: ['REJECTED', 'DRAFT'],
  HIDE: ['PUBLISHED', 'HIDDEN'],
  RESTORE: ['HIDDEN', 'PUBLISHED'],
  WITHDRAW: ['PUBLISHED', 'DELETED'],
  DELETE: ['HIDDEN', 'DELETED'],
};

export class ContentTransitionError extends Error {
  readonly name = 'ContentTransitionError';
  readonly code = 'CONTENT_STATE_CONFLICT';
  readonly status: ContentStatus;
  readonly action: ContentAction;
  constructor(status: ContentStatus, action: ContentAction) {
    super('当前内容状态不允许执行该流转');
    this.status = status;
    this.action = action;
  }
}

// This predicate checks the state graph only, never actor permissions.
export function canTransitionContent(value: unknown, action: unknown): boolean {
  try {
    const state = decodeContentState(value);
    const decodedAction = decodeContentAction(action);
    return contentTransitions[decodedAction][0] === state.status;
  } catch { return false; }
}

export function transitionContentState(value: ContentState, action: ContentAction): ContentState {
  const state = decodeContentState(value);
  const decodedAction = decodeContentAction(action);
  const [from, to] = contentTransitions[decodedAction];
  if (state.status !== from) throw new ContentTransitionError(state.status, decodedAction);
  return Object.freeze({ status: to, versionApplicability: state.versionApplicability });
}

// Evidence review and authority belong to the service, not this pure helper.
export function changeVersionApplicability(value: ContentState, next: VersionApplicability): ContentState {
  const state = decodeContentState(value);
  return Object.freeze({ status: state.status, versionApplicability: decodeVersionApplicability(next) });
}
