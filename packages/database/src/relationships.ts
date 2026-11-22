import { ContractValidationError, decodeObjectId } from '@lumi/contracts';
import type { DatabaseSqlClient } from './sql-client.ts';

export type RelationshipErrorCode = 'RELATIONSHIP_BLOCKED' | 'RELATIONSHIP_USER_UNAVAILABLE' | 'RELATIONSHIP_ISOLATION_UNSUPPORTED';
export class RelationshipError extends Error {
  readonly name = 'RelationshipError';
  readonly code: RelationshipErrorCode;
  constructor(code: RelationshipErrorCode) { super('当前关系操作无法完成'); this.code = code; }
}
export interface RelationshipState {
  readonly following: boolean;
  readonly followedBy: boolean;
  readonly blocked: boolean;
  readonly usersAvailable: boolean;
}
function pair(value: unknown) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new ContractValidationError('relationship');
  const input = value as Record<string, unknown>;
  const actorId = decodeObjectId(input.actorId);
  const targetId = decodeObjectId(input.targetId);
  if (actorId === targetId) throw new ContractValidationError('targetId');
  return [actorId, targetId];
}

const statements = {
  follow: 'INSERT INTO follows (follower_id, followee_id) VALUES ($1, $2) ON CONFLICT (follower_id, followee_id) DO NOTHING RETURNING id',
  unfollow: 'DELETE FROM follows WHERE follower_id = $1 AND followee_id = $2 RETURNING id',
  block: 'INSERT INTO blocks (blocker_id, blocked_id) VALUES ($1, $2) ON CONFLICT (blocker_id, blocked_id) DO NOTHING RETURNING id',
  unblock: 'DELETE FROM blocks WHERE blocker_id = $1 AND blocked_id = $2 RETURNING id',
} as const;
async function change(client: DatabaseSqlClient, action: keyof typeof statements, value: unknown): Promise<boolean> {
  const ids = pair(value);
  try {
    const result = await client.query(statements[action], ids);
    if (result.rows.length > 1) throw new ContractValidationError('relationshipResult');
    if (!result.rows.length) return false;
    const row = result.rows[0] as Record<string, unknown> | null;
    decodeObjectId(row?.id);
    return true;
  } catch (error) {
    if (error && typeof error === 'object' && 'code' in error && error.code === 'P0001' && 'message' in error) {
      const code = error.message;
      if (code === 'RELATIONSHIP_BLOCKED' || code === 'RELATIONSHIP_USER_UNAVAILABLE' || code === 'RELATIONSHIP_ISOLATION_UNSUPPORTED') throw new RelationshipError(code);
    }
    throw error;
  }
}

// Internal data operations; actor identity must come from the authenticated service.
export const followUser = (client: DatabaseSqlClient, value: unknown) => change(client, 'follow', value);
export const unfollowUser = (client: DatabaseSqlClient, value: unknown) => change(client, 'unfollow', value);
export const blockUser = (client: DatabaseSqlClient, value: unknown) => change(client, 'block', value);
export const unblockUser = (client: DatabaseSqlClient, value: unknown) => change(client, 'unblock', value);

// Trusted internal state, not a public DTO or a complete interaction permission.
export async function readRelationshipState(client: DatabaseSqlClient, value: unknown): Promise<RelationshipState> {
  const ids = pair(value);
  const result = await client.query(`SELECT
    EXISTS (SELECT 1 FROM follows WHERE follower_id = $1 AND followee_id = $2) AS following,
    EXISTS (SELECT 1 FROM follows WHERE follower_id = $2 AND followee_id = $1) AS "followedBy",
    EXISTS (SELECT 1 FROM blocks WHERE (blocker_id = $1 AND blocked_id = $2) OR (blocker_id = $2 AND blocked_id = $1)) AS blocked,
    (SELECT count(*) = 2 FROM users WHERE id IN ($1, $2) AND status = 'ACTIVE' AND deleted_at IS NULL) AS "usersAvailable"`, ids);
  if (result.rows.length !== 1) throw new ContractValidationError('relationshipResult');
  const row = result.rows[0] as Record<string, unknown> | null;
  if (!row || ['following', 'followedBy', 'blocked', 'usersAvailable'].some(key => typeof row[key] !== 'boolean')) throw new ContractValidationError('relationshipResult');
  return Object.freeze({
    following: row.following === true && row.blocked === false && row.usersAvailable === true,
    followedBy: row.followedBy === true && row.blocked === false && row.usersAvailable === true,
    blocked: row.blocked === true, usersAvailable: row.usersAvailable === true,
  });
}
