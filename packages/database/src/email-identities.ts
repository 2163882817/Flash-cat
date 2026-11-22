import { ContractValidationError, decodeObjectId, decodeUtcTimestamp } from '@lumi/contracts';
import type { ObjectId, UtcTimestamp } from '@lumi/contracts';
import type { DatabaseSqlClient } from './sql-client.ts';

export interface StoredEmailIdentity {
  readonly id: ObjectId;
  readonly userId: ObjectId;
  readonly provider: 'email';
  readonly createdAt: UtcTimestamp;
}
export class EmailIdentityStorageError extends Error {
  readonly name = 'EmailIdentityStorageError';
  readonly code: 'EMAIL_IDENTITY_IMMUTABLE' | 'EMAIL_IDENTITY_USER_UNAVAILABLE' | 'EMAIL_IDENTITY_ISOLATION_UNSUPPORTED';
  constructor(code: EmailIdentityStorageError['code']) { super('邮箱身份数据操作无法完成'); this.code = code; }
}
const invalid = (path: string): never => { throw new ContractValidationError(path); };
function object(value: unknown, allowed?: readonly string[]): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value) || (allowed && Object.keys(value).some(key => !allowed.includes(key)))) return invalid('emailIdentity');
  return value as Record<string, unknown>;
}
function id(value: unknown): ObjectId {
  if (typeof value !== 'string' || value.length !== 36) return invalid('emailIdentityId');
  return decodeObjectId(value);
}
function lookupIndex(value: unknown): string {
  if (typeof value !== 'string' || value.length > 95 || /[^a-z0-9._-]/.test(value) ||
    !/^e1\.(local|staging|production)\.[a-z0-9][a-z0-9_-]{0,15}\.[0-9a-f]{64}$/.test(value)) return invalid('identifierHmac');
  return value;
}
function envelope(value: unknown, index: string): string {
  if (typeof value !== 'string' || value.length > 415 || /[^A-Za-z0-9._-]/.test(value) ||
    !/^lumi\.e1\.(local|staging|production)\.[a-z0-9][a-z0-9_-]{0,15}\.[A-Za-z0-9_-]{16}\.[A-Za-z0-9_-]{2,339}\.[A-Za-z0-9_-]{21}[AQgw]$/.test(value) ||
    value.split('.')[2] !== index.split('.')[1]) return invalid('encryptedIdentifier');
  return value;
}
function decode(value: unknown): StoredEmailIdentity {
  const row = object(value);
  if (row.provider !== 'email') return invalid('emailIdentityResult');
  return Object.freeze({ id: id(row.id), userId: id(row.userId), provider: 'email' as const,
    createdAt: decodeUtcTimestamp(row.createdAt instanceof Date ? row.createdAt.toISOString() : row.createdAt) });
}
async function query(client: DatabaseSqlClient, sql: string, values: unknown[]) {
  try { return await client.query(sql, values); }
  catch (error) {
    if (error && typeof error === 'object' && 'code' in error && error.code === 'P0001' && 'message' in error &&
      ['EMAIL_IDENTITY_IMMUTABLE','EMAIL_IDENTITY_USER_UNAVAILABLE','EMAIL_IDENTITY_ISOLATION_UNSUPPORTED'].includes(String(error.message))) {
      throw new EmailIdentityStorageError(error.message as EmailIdentityStorageError['code']);
    }
    throw error;
  }
}
const columns = 'id,user_id AS "userId",provider,created_at AS "createdAt"';

// Trusted service only. A ciphertext/index pair does not prove email control or consent.
export async function storeEmailLoginIdentity(client: DatabaseSqlClient, value: unknown): Promise<StoredEmailIdentity> {
  const data = object(value, ['userId','encryptedIdentifier','identifierHmac']);
  const userId = id(data.userId), index = lookupIndex(data.identifierHmac), cipher = envelope(data.encryptedIdentifier, index);
  const result = await query(client, `INSERT INTO login_identities(user_id,provider,encrypted_identifier,identifier_hmac)
    VALUES ($1,'email',$2,$3) RETURNING ${columns}`, [userId, cipher, index]);
  if (result.rows.length !== 1) return invalid('emailIdentityResult');
  const stored = decode(result.rows[0]);
  if (stored.userId !== userId) return invalid('emailIdentityResult');
  return stored;
}

// Not public registration lookup. Deliberately retains unavailable accounts for service policy checks.
export async function findEmailLoginIdentity(client: DatabaseSqlClient, value: unknown): Promise<StoredEmailIdentity | null> {
  const data = object(value, ['identifierHmac']), index = lookupIndex(data.identifierHmac);
  const result = await query(client, `SELECT ${columns},identifier_hmac AS "matchKey"
    FROM login_identities WHERE provider='email' AND identifier_hmac=$1`, [index]);
  if (!result.rows.length) return null;
  if (result.rows.length !== 1 || object(result.rows[0]).matchKey !== index) return invalid('emailIdentityResult');
  return decode(result.rows[0]);
}
