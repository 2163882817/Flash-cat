import { ContractValidationError, decodeObjectId, decodeUtcTimestamp } from './core.ts';
import type { ObjectId, UtcTimestamp } from './core.ts';

export const MEDIA_CONTRACT_VERSION = 1 as const;

// Spec limits: 10 MB per source image and 40 MP total decoded pixels.
export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;
export const MAX_DECODED_PIXELS = 40_000_000;
// Upload grants expire after 10 minutes; unreferenced uploads are cleaned after 24 hours.
export const UPLOAD_INTENT_TTL_MS = 10 * 60 * 1000;
export const UNREFERENCED_UPLOAD_TTL_MS = 24 * 60 * 60 * 1000;

export const ALLOWED_UPLOAD_MIME_TYPES = Object.freeze(['image/jpeg', 'image/png', 'image/webp'] as const);
export type AllowedUploadMimeType = typeof ALLOWED_UPLOAD_MIME_TYPES[number];

// Initial V1 purposes; post publishing later verifies purpose match per attachment.
export const MEDIA_PURPOSES = Object.freeze(['POST_IMAGE', 'COMMENT_IMAGE', 'AVATAR'] as const);
export type MediaPurpose = typeof MEDIA_PURPOSES[number];

export const MEDIA_STATUSES = Object.freeze(['PENDING_UPLOAD', 'PROCESSING', 'READY', 'REJECTED', 'FAILED'] as const);
export type MediaStatus = typeof MEDIA_STATUSES[number];

export const MEDIA_ACTIONS = Object.freeze(['COMPLETE', 'APPROVE', 'REJECT', 'FAIL', 'MANUAL_APPROVE', 'MANUAL_REJECT'] as const);
export type MediaAction = typeof MEDIA_ACTIONS[number];

export interface MediaUploadIntentDto {
  readonly mediaId: ObjectId;
  readonly purpose: MediaPurpose;
  // Limited key inside the private quarantine area; no bucket name or storage layout.
  readonly objectKey: string;
  // HTTPS grant the uploader uses once; the server re-checks actual bytes later.
  readonly uploadUrl: string;
  readonly contentType: AllowedUploadMimeType;
  readonly maxSizeBytes: number;
  readonly expiresAt: UtcTimestamp;
}

export interface MediaObjectDto {
  readonly mediaId: ObjectId;
  readonly ownerId: ObjectId;
  readonly purpose: MediaPurpose;
  readonly status: MediaStatus;
  // Actual detected type and decoded geometry; null until the worker produced them.
  readonly contentType: AllowedUploadMimeType | null;
  readonly sizeBytes: number | null;
  readonly width: number | null;
  readonly height: number | null;
}

const fail = (path: string): never => { throw new ContractValidationError(path); };
const record = (value: unknown, path: string): Record<string, unknown> => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return fail(path);
  return value as Record<string, unknown>;
};

const decodePurpose = (value: unknown): MediaPurpose => {
  if (typeof value !== 'string' || !MEDIA_PURPOSES.some(purpose => purpose === value)) return fail('purpose');
  return value as MediaPurpose;
};

const decodeUploadMime = (value: unknown, path: string): AllowedUploadMimeType => {
  if (typeof value !== 'string' || !ALLOWED_UPLOAD_MIME_TYPES.some(mime => mime === value)) return fail(path);
  return value as AllowedUploadMimeType;
};

const decodeUploadSize = (value: unknown, path: string): number => {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 1 || value > MAX_UPLOAD_BYTES) return fail(path);
  return value;
};

const decodeObjectKey = (value: unknown): string => {
  if (typeof value !== 'string' || !value || value.length > 256) return fail('objectKey');
  if (/[\s\u0000-\u001f\u007f]/.test(value) || value.includes('\\')) return fail('objectKey');
  if (value.startsWith('/') || value.endsWith('/')) return fail('objectKey');
  if (value.split('/').some(segment => segment === '' || segment === '.' || segment === '..')) return fail('objectKey');
  return value;
};

const decodeUploadUrl = (value: unknown): string => {
  if (typeof value !== 'string' || !value || value.length > 2048) return fail('uploadUrl');
  if (/[\s\u0000-\u001f\u007f]/.test(value) || value.includes('\\')) return fail('uploadUrl');
  let url: URL;
  try { url = new URL(value); } catch { return fail('uploadUrl'); }
  if (url.protocol !== 'https:' || !url.hostname || url.username || url.password || url.hash) return fail('uploadUrl');
  return value;
};

const decodeDimension = (value: unknown, path: string): number | null => {
  if (value === null || value === undefined) return null;
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 1) return fail(path);
  return value;
};

export function decodeMediaUploadIntent(value: unknown): MediaUploadIntentDto {
  const input = record(value, 'uploadIntent');
  return Object.freeze({
    mediaId: decodeObjectId(input.mediaId),
    purpose: decodePurpose(input.purpose),
    objectKey: decodeObjectKey(input.objectKey),
    uploadUrl: decodeUploadUrl(input.uploadUrl),
    contentType: decodeUploadMime(input.contentType, 'contentType'),
    maxSizeBytes: decodeUploadSize(input.maxSizeBytes, 'maxSizeBytes'),
    expiresAt: decodeUtcTimestamp(input.expiresAt),
  });
}

export function decodeMediaObject(value: unknown): MediaObjectDto {
  const input = record(value, 'mediaObject');
  const status = decodeMediaStatus(input.status);
  const contentType = input.contentType === null || input.contentType === undefined ? null : decodeUploadMime(input.contentType, 'contentType');
  const sizeBytes = input.sizeBytes === null || input.sizeBytes === undefined ? null : decodeUploadSize(input.sizeBytes, 'sizeBytes');
  const width = decodeDimension(input.width, 'width');
  const height = decodeDimension(input.height, 'height');
  // Geometry comes from one decode pass; half-known dimensions are never valid.
  if ((width === null) !== (height === null)) return fail('dimensions');
  if (width !== null && height !== null && width * height > MAX_DECODED_PIXELS) return fail('pixels');
  // READY means the worker finished checking: type, size and geometry must all exist.
  if (status === 'READY' && (contentType === null || sizeBytes === null || width === null || height === null)) return fail('ready');
  return Object.freeze({
    mediaId: decodeObjectId(input.mediaId),
    ownerId: decodeObjectId(input.ownerId),
    purpose: decodePurpose(input.purpose),
    status,
    contentType,
    sizeBytes,
    width,
    height,
  });
}

export function decodeMediaStatus(value: unknown): MediaStatus {
  if (typeof value !== 'string' || !MEDIA_STATUSES.some(status => status === value)) return fail('status');
  return value as MediaStatus;
}

export function decodeMediaAction(value: unknown): MediaAction {
  if (typeof value !== 'string' || !MEDIA_ACTIONS.some(action => action === value)) return fail('action');
  return value as MediaAction;
}

const mediaTransitions: Readonly<Record<MediaAction, readonly [MediaStatus, MediaStatus]>> = {
  COMPLETE: ['PENDING_UPLOAD', 'PROCESSING'],
  APPROVE: ['PROCESSING', 'READY'],
  REJECT: ['PROCESSING', 'REJECTED'],
  FAIL: ['PROCESSING', 'FAILED'],
  MANUAL_APPROVE: ['FAILED', 'READY'],
  MANUAL_REJECT: ['FAILED', 'REJECTED'],
};

export class MediaTransitionError extends Error {
  readonly name = 'MediaTransitionError';
  readonly code = 'MEDIA_STATE_CONFLICT';
  readonly status: MediaStatus;
  readonly action: MediaAction;
  constructor(status: MediaStatus, action: MediaAction) {
    super('当前媒体状态不允许执行该操作');
    this.status = status;
    this.action = action;
  }
}

// Graph check only: ownership, quota, purpose match and idempotent replay stay in the service.
export function canTransitionMedia(value: unknown, action: unknown): boolean {
  try {
    const status = decodeMediaStatus(value);
    const decodedAction = decodeMediaAction(action);
    return mediaTransitions[decodedAction][0] === status;
  } catch { return false; }
}

export function transitionMediaStatus(value: MediaStatus, action: MediaAction): MediaStatus {
  const status = decodeMediaStatus(value);
  const decodedAction = decodeMediaAction(action);
  const [from, to] = mediaTransitions[decodedAction];
  if (status !== from) throw new MediaTransitionError(status, decodedAction);
  return to;
}

// Publication requires READY; ownership and purpose checks happen in the same service transaction.
export function canReferenceMedia(status: unknown): boolean {
  try { return decodeMediaStatus(status) === 'READY'; } catch { return false; }
}
