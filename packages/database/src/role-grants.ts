import { ContractValidationError, decodeObjectId, decodeRevision, decodeUtcTimestamp } from '@lumi/contracts';
import type { ObjectId, UtcTimestamp } from '@lumi/contracts';
import type { DatabaseSqlClient } from './sql-client.ts';

export type RoleCode = 'BOARD_MODERATOR' | 'DATA_EDITOR' | 'OPERATOR' | 'SUPER_ADMIN';
export type RoleScope = 'GLOBAL' | 'BOARD';
export interface StoredRoleGrant {
  readonly id: ObjectId;
  readonly userId: ObjectId;
  readonly roleCode: RoleCode;
  readonly scope: RoleScope;
  readonly boardId: ObjectId | null;
  readonly grantedById: ObjectId;
  readonly grantReason: string;
  readonly grantedAt: UtcTimestamp;
  readonly revokedById: ObjectId | null;
  readonly revokeReason: string | null;
  readonly revokedAt: UtcTimestamp | null;
  readonly revision: number;
}
const invalid = (path: string): never => { throw new ContractValidationError(path); };
function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return invalid('roleGrant');
  return value as Record<string, unknown>;
}
function code(value: unknown): RoleCode {
  if (value !== 'BOARD_MODERATOR' && value !== 'DATA_EDITOR' && value !== 'OPERATOR' && value !== 'SUPER_ADMIN') return invalid('roleCode');
  return value;
}
function scopeFields(input: Record<string, unknown>) {
  if (input.scope === 'BOARD') return { scope: 'BOARD' as const, boardId: decodeObjectId(input.boardId) };
  if (input.scope !== 'GLOBAL' || (input.boardId !== undefined && input.boardId !== null)) return invalid('scope');
  return { scope: 'GLOBAL' as const, boardId: null };
}
function reason(value: unknown, path: string): string {
  if (typeof value !== 'string' || !value.trim() || [...value].length > 500 || /[\u0000\uD800-\uDFFF]/u.test(value)) return invalid(path);
  return value;
}
const timestamp = (value: unknown) => decodeUtcTimestamp(value instanceof Date ? value.toISOString() : value);
function decodeGrant(value: unknown): StoredRoleGrant {
  const row = object(value);
  const roleCode = code(row.roleCode);
  const scope = scopeFields(row);
  if ((roleCode === 'BOARD_MODERATOR') !== (scope.scope === 'BOARD')) return invalid('scope');
  const revokedAt = row.revokedAt === null ? null : timestamp(row.revokedAt);
  if (revokedAt === null && (row.revokedById !== null || row.revokeReason !== null)) return invalid('revocation');
  return Object.freeze({
    id: decodeObjectId(row.id), userId: decodeObjectId(row.userId), roleCode, ...scope,
    grantedById: decodeObjectId(row.grantedById), grantReason: reason(row.grantReason, 'grantReason'), grantedAt: timestamp(row.grantedAt),
    revokedById: revokedAt === null ? null : decodeObjectId(row.revokedById),
    revokeReason: revokedAt === null ? null : reason(row.revokeReason, 'revokeReason'), revokedAt,
    revision: decodeRevision(row.revision),
  });
}
const columns = `g.id, g.user_id AS "userId", r.code AS "roleCode", g.scope, g.board_id AS "boardId",
  g.granted_by_id AS "grantedById", g.grant_reason AS "grantReason", g.granted_at AS "grantedAt",
  g.revoked_by_id AS "revokedById", g.revoke_reason AS "revokeReason", g.revoked_at AS "revokedAt", g.revision`;

// Trusted data-layer entry only. The caller must authorize actor, MFA and scope.
export async function recordRoleGrant(client: DatabaseSqlClient, value: unknown): Promise<StoredRoleGrant> {
  const input = object(value);
  const userId = decodeObjectId(input.userId);
  const grantedById = decodeObjectId(input.grantedById);
  const roleCode = code(input.roleCode);
  const scope = scopeFields(input);
  if ((roleCode === 'BOARD_MODERATOR') !== (scope.scope === 'BOARD')) return invalid('scope');
  const grantReason = reason(input.grantReason, 'grantReason');
  const result = await client.query(`WITH inserted AS (
    INSERT INTO user_roles (user_id, role_id, scope, board_id, granted_by_id, grant_reason)
    SELECT $1, r.id, $3::"RoleScope", $4::uuid, $5, $6 FROM roles r WHERE r.code = $2
    RETURNING *
  ) SELECT ${columns} FROM inserted g JOIN roles r ON r.id = g.role_id`,
  [userId, roleCode, scope.scope, scope.boardId, grantedById, grantReason]);
  if (result.rows.length !== 1) return invalid('roleGrantResult');
  const grant = decodeGrant(result.rows[0]);
  if (grant.userId !== userId || grant.roleCode !== roleCode || grant.scope !== scope.scope || grant.boardId !== scope.boardId || grant.grantedById !== grantedById || grant.grantReason !== grantReason || grant.revokedAt !== null || grant.revision !== 1) return invalid('roleGrantResult');
  return grant;
}

// null means no mutation: absent, already revoked, or revision conflict.
export async function recordRoleRevocation(client: DatabaseSqlClient, value: unknown): Promise<StoredRoleGrant | null> {
  const input = object(value);
  const id = decodeObjectId(input.id);
  const expectedRevision = decodeRevision(input.expectedRevision);
  if (expectedRevision >= 2147483647) return invalid('expectedRevision');
  const revokedById = decodeObjectId(input.revokedById);
  const revokeReason = reason(input.revokeReason, 'revokeReason');
  const result = await client.query(`WITH changed AS (
    UPDATE user_roles SET revoked_by_id = $3, revoke_reason = $4, revoked_at = clock_timestamp(),
      updated_at = clock_timestamp(), revision = revision + 1
    WHERE id = $1 AND revision = $2 AND revoked_at IS NULL RETURNING *
  ) SELECT ${columns} FROM changed g JOIN roles r ON r.id = g.role_id`, [id, expectedRevision, revokedById, revokeReason]);
  if (!result.rows.length) return null;
  if (result.rows.length !== 1) return invalid('roleGrantResult');
  const grant = decodeGrant(result.rows[0]);
  if (grant.id !== id || grant.revokedById !== revokedById || grant.revokeReason !== revokeReason || grant.revokedAt === null || grant.revision !== expectedRevision + 1) return invalid('roleGrantResult');
  return grant;
}

// Exact scope lookup, not an action-permission evaluator. No cross-request cache.
export async function readActiveRoleGrants(client: DatabaseSqlClient, value: unknown): Promise<readonly StoredRoleGrant[]> {
  const input = object(value);
  const userId = decodeObjectId(input.userId);
  const scope = scopeFields(input);
  const result = await client.query(`SELECT ${columns} FROM user_roles g
    JOIN roles r ON r.id = g.role_id JOIN users u ON u.id = g.user_id
    WHERE g.user_id = $1 AND g.scope = $2::"RoleScope" AND g.board_id IS NOT DISTINCT FROM $3::uuid
      AND g.revoked_at IS NULL AND u.status = 'ACTIVE' AND u.deleted_at IS NULL
    ORDER BY g.granted_at, g.id`, [userId, scope.scope, scope.boardId]);
  const grants = result.rows.map(decodeGrant);
  for (const grant of grants) if (grant.userId !== userId || grant.scope !== scope.scope || grant.boardId !== scope.boardId || grant.revokedAt !== null) return invalid('roleGrantResult');
  return Object.freeze(grants);
}
