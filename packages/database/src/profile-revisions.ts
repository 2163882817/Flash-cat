import { ContractValidationError, decodeCommunityProfileFields, decodeObjectId } from '@lumi/contracts';
import type { DatabaseSqlClient } from './sql-client.ts';

// F08 资料修改审核的数据入口（规格 §2.2：先审后展示，旧合规资料审核期间继续公开）。
// 调用方必须先在可信服务中确认操作者身份；这里不解释 Cookie、角色或请求体归属。

export type ProfileRevisionErrorCode = 'PROFILE_REVISION_NOT_PENDING' | 'PROFILE_REVISION_USER_UNAVAILABLE';
export class ProfileRevisionError extends Error {
  readonly name = 'ProfileRevisionError';
  readonly code: ProfileRevisionErrorCode;
  constructor(code: ProfileRevisionErrorCode) { super('资料审核状态已变化'); this.code = code; }
}

export interface StoredProfileRevision {
  readonly id: string;
  readonly userId: string;
  readonly nickname: string;
  readonly avatarMediaId: string | null;
  readonly bio: string;
  readonly interestIds: readonly string[];
  readonly status: 'PENDING_REVIEW';
  readonly misleading: boolean;
  readonly createdAt: string;
}
export type ProfileRevisionRowStatus = 'PENDING_REVIEW' | 'APPROVED' | 'REJECTED' | 'WITHDRAWN';
export interface LatestProfileRevision {
  readonly id: string;
  readonly userId: string;
  readonly nickname: string;
  readonly avatarMediaId: string | null;
  readonly bio: string;
  readonly interestIds: readonly string[];
  readonly status: ProfileRevisionRowStatus;
  readonly misleading: boolean;
  readonly createdAt: string;
  readonly rejectReason: string | null;
  readonly reviewedAt: string | null;
}

interface RevisionRow {
  id: string; user_id: string; nickname: string; avatar_media_id: string | null;
  bio: string; interest_ids: string[]; misleading: boolean; created_at: Date;
}
const stored = (row: RevisionRow): StoredProfileRevision => ({
  id: decodeObjectId(row.id), userId: decodeObjectId(row.user_id), nickname: row.nickname,
  avatarMediaId: row.avatar_media_id === null ? null : decodeObjectId(row.avatar_media_id),
  bio: row.bio, interestIds: Object.freeze(row.interest_ids.map(decodeObjectId)),
  status: 'PENDING_REVIEW', misleading: row.misleading === true, createdAt: new Date(row.created_at).toISOString(),
});
// 与资料契约共用字段校验：昵称 2–20 码点、简介 ≤200、头像只接受媒体对象 ID。
const fieldsOf = (value: { nickname: unknown; avatarMediaId: unknown; bio: unknown; interestIds: unknown }) => {
  const fields = decodeCommunityProfileFields(value);
  return { nickname: fields.nickname, avatarMediaId: fields.avatarMediaId, bio: fields.bio, interestIds: [...fields.interestIds] };
};
const rejectReason = (value: unknown): string => {
  if (typeof value !== 'string') throw new ContractValidationError('reason');
  const reason = value.trim();
  if (!reason || [...reason].length > 500) throw new ContractValidationError('reason');
  return reason;
};

// 每次修改产生独立修订；旧审核页面不能决定用户后来替换的内容。
export async function submitProfileRevision(client: DatabaseSqlClient, value: {
  userId: unknown; nickname: unknown; bio: unknown; avatarMediaId: unknown; interestIds: unknown; misleading: unknown;
}): Promise<StoredProfileRevision> {
  const userId = decodeObjectId(value.userId);
  const fields = fieldsOf({ nickname: value.nickname, avatarMediaId: value.avatarMediaId, bio: value.bio, interestIds: value.interestIds });
  if (typeof value.misleading !== 'boolean') throw new ContractValidationError('misleading');
  // 与其他会话串行化同一账号的提交，避免替换/插入竞态。
  await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', ['profile-revision:' + userId]);
  await withdrawPendingProfileRevision(client,{userId});
  const inserted = await client.query(
    `INSERT INTO profile_revisions(user_id,nickname,avatar_media_id,bio,interest_ids,misleading)
     VALUES($1,$2,$3,$4,$5::uuid[],$6)
     RETURNING id,user_id,nickname,avatar_media_id,bio,interest_ids,misleading,created_at`,
    [userId, fields.nickname, fields.avatarMediaId, fields.bio, fields.interestIds, value.misleading]);
  return stored(inserted.rows[0] as RevisionRow);
}

// 用户重新提交与公开版本相同的内容视为撤回待审；无待审时不产生副作用。
export async function withdrawPendingProfileRevision(client: DatabaseSqlClient, value: { userId: unknown }): Promise<boolean> {
  const userId = decodeObjectId(value.userId);
  const result = await client.query(
    `UPDATE profile_revisions SET status='WITHDRAWN', reviewed_at=CURRENT_TIMESTAMP
     WHERE user_id=$1 AND status='PENDING_REVIEW' RETURNING id`, [userId]);
  return result.rows.length === 1;
}

// 批准：锁定用户与修订，生成新的不可变公开快照并切换公开指针，全部在同一事务内。
export async function approveProfileRevision(client: DatabaseSqlClient, value: {
  revisionId: unknown; adminId: unknown;
}): Promise<{ revision: StoredProfileRevision; publicationId: string }> {
  const revisionId = decodeObjectId(value.revisionId), adminId = decodeObjectId(value.adminId);
  await client.query('SELECT id FROM users WHERE id=(SELECT user_id FROM profile_revisions WHERE id=$1) FOR UPDATE', [revisionId]);
  const found = await client.query(
    `SELECT r.id,r.user_id,r.nickname,r.avatar_media_id,r.bio,r.interest_ids,r.misleading,r.created_at,r.status,
            u.status AS user_status, u.deleted_at
     FROM profile_revisions r JOIN users u ON u.id=r.user_id
     WHERE r.id=$1 FOR UPDATE OF r`, [revisionId]);
  const row = found.rows[0] as (RevisionRow & { status: string; user_status: string; deleted_at: Date | null }) | undefined;
  if (!row || row.status !== 'PENDING_REVIEW') throw new ProfileRevisionError('PROFILE_REVISION_NOT_PENDING');
  if (row.user_status !== 'ACTIVE' || row.deleted_at !== null) throw new ProfileRevisionError('PROFILE_REVISION_USER_UNAVAILABLE');
  const revision = stored(row);
  const publication = await client.query(
    'INSERT INTO profile_publications(user_id,nickname,avatar_media_id,bio,interest_ids) VALUES($1,$2,$3,$4,$5::uuid[]) RETURNING id',
    [revision.userId, revision.nickname, revision.avatarMediaId, revision.bio, [...revision.interestIds]]);
  const publicationId = decodeObjectId((publication.rows[0] as { id: string }).id);
  await client.query(
    `UPDATE profiles SET nickname=$2, avatar_media_id=$3, bio=$4, interest_ids=$5::uuid[],
            public_revision_id=$6, revision=revision+1, updated_at=CURRENT_TIMESTAMP WHERE user_id=$1`,
    [revision.userId, revision.nickname, revision.avatarMediaId, revision.bio, [...revision.interestIds], publicationId]);
  const decided = await client.query(
    `UPDATE profile_revisions SET status='APPROVED', reviewed_by_admin_id=$2, reviewed_at=CURRENT_TIMESTAMP
     WHERE id=$1 AND status='PENDING_REVIEW' RETURNING id`, [revisionId, adminId]);
  if (decided.rows.length !== 1) throw new ProfileRevisionError('PROFILE_REVISION_NOT_PENDING');
  return { revision, publicationId };
}

// 驳回：保留历史行与理由，公开版本保持不变；账号不可用时仍可清理队列。
export async function rejectProfileRevision(client: DatabaseSqlClient, value: {
  revisionId: unknown; adminId: unknown; reason: unknown;
}): Promise<StoredProfileRevision> {
  const revisionId = decodeObjectId(value.revisionId), adminId = decodeObjectId(value.adminId);
  const reason = rejectReason(value.reason);
  await client.query('SELECT id FROM users WHERE id=(SELECT user_id FROM profile_revisions WHERE id=$1) FOR UPDATE', [revisionId]);
  const found = await client.query(
    `SELECT r.id,r.user_id,r.nickname,r.avatar_media_id,r.bio,r.interest_ids,r.misleading,r.created_at,r.status
     FROM profile_revisions r WHERE r.id=$1 FOR UPDATE`, [revisionId]);
  const row = found.rows[0] as (RevisionRow & { status: string }) | undefined;
  if (!row || row.status !== 'PENDING_REVIEW') throw new ProfileRevisionError('PROFILE_REVISION_NOT_PENDING');
  const decided = await client.query(
    `UPDATE profile_revisions SET status='REJECTED', reject_reason=$2, reviewed_by_admin_id=$3, reviewed_at=CURRENT_TIMESTAMP
     WHERE id=$1 AND status='PENDING_REVIEW' RETURNING id`, [revisionId, reason, adminId]);
  if (decided.rows.length !== 1) throw new ProfileRevisionError('PROFILE_REVISION_NOT_PENDING');
  return stored(row);
}

export async function readPendingProfileRevision(client: DatabaseSqlClient, value: {
  userId: unknown;
}): Promise<StoredProfileRevision | null> {
  const userId = decodeObjectId(value.userId);
  const result = await client.query(
    `SELECT id,user_id,nickname,avatar_media_id,bio,interest_ids,misleading,created_at
     FROM profile_revisions WHERE user_id=$1 AND status='PENDING_REVIEW'
     ORDER BY created_at DESC, id DESC LIMIT 1`, [userId]);
  return result.rows.length === 1 ? stored(result.rows[0] as RevisionRow) : null;
}

export async function readLatestProfileRevision(client: DatabaseSqlClient, value: {
  userId: unknown;
}): Promise<LatestProfileRevision | null> {
  const userId = decodeObjectId(value.userId);
  const result = await client.query(
    `SELECT id,user_id,nickname,avatar_media_id,bio,interest_ids,misleading,created_at,status,reject_reason,reviewed_at
     FROM profile_revisions WHERE user_id=$1 ORDER BY created_at DESC, id DESC LIMIT 1`, [userId]);
  if (!result.rows.length) return null;
  const row = result.rows[0] as RevisionRow & { status: ProfileRevisionRowStatus; reject_reason: string | null; reviewed_at: Date | null };
  return {
    ...stored(row),
    status: row.status,
    rejectReason: row.reject_reason,
    reviewedAt: row.reviewed_at === null ? null : new Date(row.reviewed_at).toISOString(),
  };
}

// 后台待审队列：附当前公开版本供比对；按 id 稳定分页，与拉黑名单游标风格一致。
export interface PendingReviewRow extends StoredProfileRevision {
  readonly currentPublic: { nickname: string; avatarMediaId: string | null; bio: string; interestIds: readonly string[] } | null;
}
export async function listPendingProfileRevisions(client: DatabaseSqlClient, value: {
  after?: unknown; limit?: unknown;
}): Promise<PendingReviewRow[]> {
  const after = value.after === undefined || value.after === null ? null : decodeObjectId(value.after);
  if (value.limit !== undefined && value.limit !== 21) throw new ContractValidationError('limit');
  // 游标与首页分成两条语句，避免空参数的类型推断歧义。
  const result = after === null ? await client.query(
    `SELECT r.id,r.user_id,r.nickname,r.avatar_media_id,r.bio,r.interest_ids,r.misleading,r.created_at,
            pub.nickname AS pub_nickname, pub.avatar_media_id AS pub_avatar, pub.bio AS pub_bio, pub.interest_ids AS pub_interests
     FROM profile_revisions r
     JOIN profiles p ON p.user_id = r.user_id
     LEFT JOIN profile_publications pub ON pub.id = p.public_revision_id AND pub.user_id = p.user_id
     WHERE r.status='PENDING_REVIEW'
     ORDER BY r.id LIMIT 21`, []) : await client.query(
    `SELECT r.id,r.user_id,r.nickname,r.avatar_media_id,r.bio,r.interest_ids,r.misleading,r.created_at,
            pub.nickname AS pub_nickname, pub.avatar_media_id AS pub_avatar, pub.bio AS pub_bio, pub.interest_ids AS pub_interests
     FROM profile_revisions r
     JOIN profiles p ON p.user_id = r.user_id
     LEFT JOIN profile_publications pub ON pub.id = p.public_revision_id AND pub.user_id = p.user_id
     WHERE r.status='PENDING_REVIEW' AND r.id > $1
     ORDER BY r.id LIMIT 21`, [after]);
  return result.rows.map(row => {
    const revision = row as RevisionRow & { pub_nickname: string | null; pub_avatar: string | null; pub_bio: string | null; pub_interests: string[] | null };
    return {
      ...stored(revision),
      currentPublic: revision.pub_nickname === null ? null : {
        nickname: revision.pub_nickname,
        avatarMediaId: revision.pub_avatar === null ? null : decodeObjectId(revision.pub_avatar),
        bio: revision.pub_bio ?? '',
        interestIds: Object.freeze((revision.pub_interests ?? []).map(decodeObjectId)),
      },
    };
  });
}
