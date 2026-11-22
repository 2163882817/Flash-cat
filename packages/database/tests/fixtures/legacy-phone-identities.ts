import { ContractValidationError, decodeObjectId, decodeUtcTimestamp } from '@lumi/contracts';
import type { ObjectId, UtcTimestamp } from '@lumi/contracts';
import type { DatabaseSqlClient } from '../../src/sql-client.ts';

export interface StoredPhoneIdentity {
  readonly id: ObjectId;
  readonly userId: ObjectId;
  readonly provider: 'sms_cn';
  readonly createdAt: UtcTimestamp;
}
export class PhoneIdentityStorageError extends Error {
  readonly name = 'PhoneIdentityStorageError';
  readonly code: 'PHONE_IDENTITY_IMMUTABLE' | 'PHONE_IDENTITY_USER_UNAVAILABLE' | 'PHONE_IDENTITY_ISOLATION_UNSUPPORTED';
  constructor(code: PhoneIdentityStorageError['code']) { super('手机号身份数据操作无法完成'); this.code = code; }
}
const invalid = (path: string): never => { throw new ContractValidationError(path); };
function object(value: unknown, allowed?: readonly string[]): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value) || (allowed && Object.keys(value).some(key => !allowed.includes(key)))) return invalid('phoneIdentity');
  return value as Record<string, unknown>;
}
function id(value: unknown): ObjectId {
  if (typeof value !== 'string' || value.length !== 36) return invalid('phoneIdentityId');
  return decodeObjectId(value);
}
function lookupIndex(value: unknown): string {
  if (typeof value !== 'string' || value.length > 95 || /[^a-z0-9._-]/.test(value) ||
    !/^p1\.(local|staging|production)\.[a-z0-9][a-z0-9_-]{0,15}\.[0-9a-f]{64}$/.test(value)) return invalid('identifierHmac');
  return value;
}
function envelope(value: unknown, index: string): string {
  if (typeof value !== 'string' || value.length > 91 || /[^A-Za-z0-9._-]/.test(value) ||
    !/^lumi\.p1\.(local|staging|production)\.[a-z0-9][a-z0-9_-]{0,15}\.[A-Za-z0-9_-]{16}\.[A-Za-z0-9_-]{14}[AEIMQUYcgkosw048]\.[A-Za-z0-9_-]{21}[AQgw]$/.test(value) ||
    value.split('.')[2] !== index.split('.')[1]) return invalid('encryptedIdentifier');
  return value;
}
function decode(value: unknown): StoredPhoneIdentity {
  const row = object(value);
  if (row.provider !== 'sms_cn') return invalid('phoneIdentityResult');
  return Object.freeze({ id: id(row.id), userId: id(row.userId), provider: 'sms_cn' as const,
    createdAt: decodeUtcTimestamp(row.createdAt instanceof Date ? row.createdAt.toISOString() : row.createdAt) });
}
async function query(client: DatabaseSqlClient, sql: string, values: unknown[]) {
  try { return await client.query(sql, values); }
  catch (error) {
    if (error && typeof error === 'object' && 'code' in error && error.code === 'P0001' && 'message' in error &&
      ['PHONE_IDENTITY_IMMUTABLE','PHONE_IDENTITY_USER_UNAVAILABLE','PHONE_IDENTITY_ISOLATION_UNSUPPORTED'].includes(String(error.message))) {
      throw new PhoneIdentityStorageError(error.message as PhoneIdentityStorageError['code']);
    }
    throw error;
  }
}
const columns = 'id,user_id AS "userId",provider,created_at AS "createdAt"';

// Trusted service only. A ciphertext/index pair does not prove phone control or consent.
export async function storePhoneLoginIdentity(client: DatabaseSqlClient, value: unknown): Promise<StoredPhoneIdentity> {
  const data = object(value, ['userId','encryptedIdentifier','identifierHmac']);
  const userId = id(data.userId), index = lookupIndex(data.identifierHmac), cipher = envelope(data.encryptedIdentifier, index);
  const result = await query(client, `INSERT INTO login_identities(user_id,provider,encrypted_identifier,identifier_hmac)
    VALUES ($1,'sms_cn',$2,$3) RETURNING ${columns}`, [userId, cipher, index]);
  if (result.rows.length !== 1) return invalid('phoneIdentityResult');
  const stored = decode(result.rows[0]);
  if (stored.userId !== userId) return invalid('phoneIdentityResult');
  return stored;
}

// Not public registration lookup. Deliberately retains unavailable accounts for service policy checks.
export async function findPhoneLoginIdentity(client: DatabaseSqlClient, value: unknown): Promise<StoredPhoneIdentity | null> {
  const data = object(value, ['identifierHmac']), index = lookupIndex(data.identifierHmac);
  const result = await query(client, `SELECT ${columns},identifier_hmac AS "matchKey"
    FROM login_identities WHERE provider='sms_cn' AND identifier_hmac=$1`, [index]);
  if (!result.rows.length) return null;
  if (result.rows.length !== 1 || object(result.rows[0]).matchKey !== index) return invalid('phoneIdentityResult');
  return decode(result.rows[0]);
}
