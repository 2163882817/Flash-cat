import { ContractValidationError, decodeObjectId, decodeUtcTimestamp } from '@lumi/contracts';
import type { ObjectId, UtcTimestamp } from '@lumi/contracts';
import type { DatabaseSqlClient } from './sql-client.ts';

export interface StoredSession {
  readonly id: ObjectId;
  readonly userId: ObjectId;
  readonly deviceId: ObjectId;
  readonly familyId: ObjectId;
  readonly createdAt: UtcTimestamp;
  readonly expiresAt: UtcTimestamp;
  readonly revokedAt: UtcTimestamp | null;
}
export type SessionRotationResult = Readonly<{ status: 'ROTATED'; session: StoredSession }> |
  Readonly<{ status: 'REJECTED' | 'REPLAY_DETECTED'; session: null }>;
export type SessionStorageErrorCode = 'SESSION_USER_UNAVAILABLE' | 'SESSION_ISOLATION_UNSUPPORTED' | 'SESSION_IMMUTABLE' | 'SESSION_INVALID_WRITE';
export class SessionStorageError extends Error {
  readonly name = 'SessionStorageError';
  readonly code: SessionStorageErrorCode;
  constructor(code: SessionStorageErrorCode) { super('会话数据操作无法完成'); this.code = code; }
}
const invalid = (path: string): never => { throw new ContractValidationError(path); };
function input(value: unknown, allowed: readonly string[]): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).some(key => !allowed.includes(key))) return invalid('sessionInput');
  return value as Record<string, unknown>;
}
function id(value: unknown): ObjectId {
  if (typeof value !== 'string' || value.length !== 36) return invalid('sessionId');
  return decodeObjectId(value);
}
const timestamp = (value: unknown) => decodeUtcTimestamp(value instanceof Date ? value.toISOString() : value);
function decode(value: unknown): StoredSession {
  if (!value || typeof value !== 'object') return invalid('sessionResult');
  const row = value as Record<string, unknown>;
  const result = Object.freeze({ id: id(row.id), userId: id(row.userId), deviceId: id(row.deviceId), familyId: id(row.familyId),
    createdAt: timestamp(row.createdAt), expiresAt: timestamp(row.expiresAt), revokedAt: row.revokedAt === null ? null : timestamp(row.revokedAt) });
  const duration = Date.parse(result.expiresAt) - Date.parse(result.createdAt);
  if (duration <= 0 || duration > 2_592_000_000 || (result.revokedAt !== null && Date.parse(result.revokedAt) < Date.parse(result.createdAt))) return invalid('sessionResult');
  return result;
}
async function query(client: DatabaseSqlClient, sql: string, values: unknown[]) {
  try { return await client.query(sql, values); }
  catch (error) {
    if (error && typeof error === 'object' && 'code' in error && error.code === 'P0001' && 'message' in error &&
      ['SESSION_USER_UNAVAILABLE', 'SESSION_ISOLATION_UNSUPPORTED', 'SESSION_IMMUTABLE', 'SESSION_INVALID_WRITE'].includes(String(error.message))) {
      throw new SessionStorageError(error.message as SessionStorageErrorCode);
    }
    throw error;
  }
}
const columns = `s.id, s.user_id AS "userId", s.device_id AS "deviceId", s.family_id AS "familyId",
  s.created_at AS "createdAt", s.expires_at AS "expiresAt", s.revoked_at AS "revokedAt"`;
function digest(value: unknown, path: string): string {
  if (typeof value !== 'string' || value.length !== 64 || /[^0-9a-f]/.test(value)) return invalid(path);
  return value;
}

// Trusted service/transaction only. A userId/deviceId is not an authentication credential.
export async function createStoredSession(client: DatabaseSqlClient, value: unknown): Promise<StoredSession> {
  const data = input(value, ['userId', 'deviceId', 'refreshHash', 'lifetimeSeconds']);
  const userId = id(data.userId), deviceId = id(data.deviceId);
  const refreshHash = digest(data.refreshHash, 'refreshHash'), { lifetimeSeconds } = data;
  if (typeof lifetimeSeconds !== 'number' || !Number.isInteger(lifetimeSeconds) || lifetimeSeconds < 1 || lifetimeSeconds > 2_592_000) return invalid('lifetimeSeconds');
  const result = await query(client, `INSERT INTO sessions AS s (user_id, device_id, refresh_hash, created_at, expires_at)
    VALUES ($1, $2, $3, statement_timestamp(), statement_timestamp() + $4::integer * interval '1 second')
    RETURNING ${columns}`, [userId, deviceId, refreshHash, lifetimeSeconds]);
  if (result.rows.length !== 1) return invalid('sessionResult');
  const session = decode(result.rows[0]);
  if (session.userId !== userId || session.deviceId !== deviceId || session.revokedAt !== null ||
    Date.parse(session.expiresAt) - Date.parse(session.createdAt) !== lifetimeSeconds * 1000) return invalid('sessionResult');
  return session;
}

// Current database state only; the service must separately validate the presented credential.
export async function readUsableSession(client: DatabaseSqlClient, value: unknown): Promise<StoredSession | null> {
  const data = input(value, ['userId', 'sessionId']);
  const userId = id(data.userId), sessionId = id(data.sessionId);
  const result = await query(client, `SELECT ${columns} FROM lumi_read_usable_session($1::uuid, $2::uuid) s`, [userId, sessionId]);
  if (!result.rows.length) return null;
  if (result.rows.length !== 1) return invalid('sessionResult');
  const session = decode(result.rows[0]);
  if (session.userId !== userId || session.id !== sessionId || session.revokedAt !== null) return invalid('sessionResult');
  return session;
}

async function revoke(client: DatabaseSqlClient, value: unknown, scope: 'SESSION' | 'DEVICE' | 'FAMILY' | 'USER', targetKey?: string): Promise<number> {
  const data = input(value, targetKey ? ['userId', targetKey] : ['userId']);
  const userId = id(data.userId), target = targetKey ? id(data[targetKey]) : null;
  const result = await query(client, 'SELECT lumi_revoke_sessions($1::uuid, $2::text, $3::uuid) AS changed', [userId, scope, target]);
  const row = result.rows[0] as Record<string, unknown> | undefined;
  if (result.rows.length !== 1 || !row || typeof row.changed !== 'number' || !Number.isInteger(row.changed) || row.changed < 0 || row.changed > 2_147_483_647 || (scope === 'SESSION' && row.changed > 1)) return invalid('sessionResult');
  return row.changed;
}
export const revokeStoredSession = (client: DatabaseSqlClient, value: unknown) => revoke(client, value, 'SESSION', 'sessionId');
export const revokeDeviceSessions = (client: DatabaseSqlClient, value: unknown) => revoke(client, value, 'DEVICE', 'deviceId');
export const revokeSessionFamily = (client: DatabaseSqlClient, value: unknown) => revoke(client, value, 'FAMILY', 'familyId');
export const revokeAllUserSessions = (client: DatabaseSqlClient, value: unknown) => revoke(client, value, 'USER');

// REPLAY_DETECTED is a committed security mutation, not an exception to throw inside a transaction.
export async function rotateStoredSession(client: DatabaseSqlClient, value: unknown): Promise<SessionRotationResult> {
  const data = input(value, ['userId', 'sessionId', 'refreshHash', 'nextRefreshHash']);
  const userId = id(data.userId), sessionId = id(data.sessionId);
  const refreshHash = digest(data.refreshHash, 'refreshHash'), nextRefreshHash = digest(data.nextRefreshHash, 'nextRefreshHash');
  if (refreshHash === nextRefreshHash) return invalid('nextRefreshHash');
  const result = await query(client, `SELECT r.outcome, ${columns}
    FROM lumi_rotate_refresh_token($1::uuid,$2::uuid,$3::text,$4::text) r
    LEFT JOIN sessions s ON s.id=r.session_id`, [userId, sessionId, refreshHash, nextRefreshHash]);
  if (result.rows.length !== 1) return invalid('sessionRotationResult');
  const row = result.rows[0] as Record<string, unknown> | null;
  if (!row || typeof row.outcome !== 'string' || !['ROTATED', 'REJECTED', 'REPLAY_DETECTED'].includes(row.outcome)) return invalid('sessionRotationResult');
  if (row.outcome !== 'ROTATED') {
    if (['id','userId','deviceId','familyId','createdAt','expiresAt','revokedAt'].some(key => row[key] !== null)) return invalid('sessionRotationResult');
    return Object.freeze({ status: row.outcome as 'REJECTED' | 'REPLAY_DETECTED', session: null });
  }
  const session = decode(row);
  if (session.id !== sessionId || session.userId !== userId || session.revokedAt !== null) return invalid('sessionRotationResult');
  return Object.freeze({ status: 'ROTATED', session });
}
