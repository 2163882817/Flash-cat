import {ContractValidationError, decodeObjectId, decodeUtcTimestamp} from './core.ts';

export const DATA_EXPORT_STATUSES = ['READY', 'EXPIRED'] as const;
export type DataExportStatus = typeof DATA_EXPORT_STATUSES[number];

const fail = (): never => { throw new ContractValidationError('dataExport'); };
const object = (value: unknown) => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return fail();
  return value as Record<string, unknown>;
};

export interface UserDataExportSummary {
  id: string;
  status: DataExportStatus;
  createdAt: string;
  expiresAt: string;
  downloadedAt: string | null;
}

export function decodeUserDataExportSummary(value: unknown): UserDataExportSummary {
  const data = object(value);
  if (typeof data.status !== 'string' || !DATA_EXPORT_STATUSES.includes(data.status as DataExportStatus)) return fail();
  return {
    id: decodeObjectId(data.id),
    status: data.status as DataExportStatus,
    createdAt: decodeUtcTimestamp(data.createdAt),
    expiresAt: decodeUtcTimestamp(data.expiresAt),
    downloadedAt: data.downloadedAt === null ? null : decodeUtcTimestamp(data.downloadedAt),
  };
}

export interface UserDataExportList {
  items: UserDataExportSummary[];
}

export function decodeUserDataExportList(value: unknown): UserDataExportList {
  const data = object(value);
  if (!Array.isArray(data.items) || data.items.length > 20) return fail();
  return {items: data.items.map(decodeUserDataExportSummary)};
}

export interface UserDataExportBundle {
  schemaVersion: 1;
  exportedAt: string;
  userId: string;
  profile: {nickname: string; bio: string};
  posts: {id: string; type: string; status: string; title: string; createdAt: string}[];
  comments: {id: string; postId: string; status: string; body: string; createdAt: string}[];
  lineups: {id: string; revisionNo: number; title: string; submittedAt: string}[];
  eventSubscriptions: {eventId: string; reminder: string | null}[];
  reports: {kind: 'post' | 'comment' | 'lineup' | 'profile'; id: string; reason: string; createdAt: string}[];
}
