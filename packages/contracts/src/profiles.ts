import { ContractValidationError, decodeCursorPage, decodeObjectId, decodeUtcTimestamp } from './core.ts';
import type { ObjectId, UtcTimestamp } from './core.ts';

export const PROFILE_CONTRACT_VERSION = 1 as const;
export type ProfileVisibility = 'PRIVATE' | 'PUBLIC';

export interface CommunityProfileFields {
  readonly nickname: string;
  // null means the system default avatar, never an arbitrary image URL.
  readonly avatarMediaId: ObjectId | null;
  readonly bio: string;
  readonly interestIds: readonly ObjectId[];
}

export interface PrivateGameProfile {
  readonly platformId: ObjectId | null;
  readonly serverId: ObjectId | null;
  readonly roleName: string | null;
  readonly uid: string | null;
  readonly visibility: ProfileVisibility;
  readonly uidVisibility: ProfileVisibility;
}

interface PublicGameFields {
  readonly visibility: 'PUBLIC';
  readonly platformId: ObjectId | null;
  readonly serverId: ObjectId | null;
  readonly roleName: string | null;
  readonly verificationStatus: 'UNVERIFIED';
}
export type PublicGameProfile = PublicGameFields & (
  { readonly uidVisibility: 'PRIVATE'; readonly publicUid?: never } |
  { readonly uidVisibility: 'PUBLIC'; readonly publicUid: string }
);

// Read DTOs only. They are not profile-update requests or identity credentials.
export interface PrivateProfileDto {
  readonly userId: ObjectId;
  readonly publishedProfile: CommunityProfileFields | null;
  readonly pendingProfile: CommunityProfileFields | null;
  readonly gameProfile: PrivateGameProfile | null;
}

export interface PublicProfileDto extends CommunityProfileFields {
  readonly userId: ObjectId;
  readonly gameProfile: PublicGameProfile | null;
}

const fail = (path: string): never => { throw new ContractValidationError(path); };
const record = (value: unknown, path: string): Record<string, unknown> => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return fail(path);
  return value as Record<string, unknown>;
};
const validText = (value: unknown, path: string): string => {
  if (typeof value !== 'string' || /[\u0000\uD800-\uDFFF]/u.test(value)) return fail(path);
  return value;
};
const optionalId = (value: unknown): ObjectId | null => value === null || value === undefined ? null : decodeObjectId(value);
const visibility = (value: unknown, path: string): ProfileVisibility => {
  if (value === undefined) return 'PRIVATE';
  if (value !== 'PRIVATE' && value !== 'PUBLIC') return fail(path);
  return value;
};

export function decodeNickname(value: unknown): string {
  const nickname = validText(value, 'nickname').trim();
  if (/[\u0000-\u001f\u007f]/u.test(nickname)) return fail('nickname');
  const length = [...nickname].length;
  if (length < 2 || length > 20) return fail('nickname');
  return nickname;
}

export function decodeBio(value: unknown): string {
  const bio = value === undefined ? '' : validText(value, 'bio');
  if ([...bio].length > 200) return fail('bio');
  return bio;
}

export function decodeGameUid(value: unknown): string | null {
  if (value === undefined || value === null || value === '') return null;
  const uid = validText(value, 'uid');
  if (!uid.trim() || [...uid].length > 64) return fail('uid');
  return uid; // Preserve leading zeros and self-reported text exactly.
}

export function decodeCommunityProfileFields(value: unknown): CommunityProfileFields {
  const input = record(value, 'profile');
  let interestIds: ObjectId[] = [];
  if (input.interestIds !== undefined) {
    if (!Array.isArray(input.interestIds)) return fail('interestIds');
    interestIds = [...new Set(input.interestIds.map(item => decodeObjectId(item)))];
  }
  return Object.freeze({ nickname: decodeNickname(input.nickname), avatarMediaId: optionalId(input.avatarMediaId), bio: decodeBio(input.bio), interestIds: Object.freeze(interestIds) });
}

function gameFields(input: Record<string, unknown>) {
  const roleName = input.roleName === undefined || input.roleName === null || input.roleName === '' ? null : validText(input.roleName, 'roleName');
  return { platformId: optionalId(input.platformId), serverId: optionalId(input.serverId), roleName };
}

export function decodePrivateGameProfile(value: unknown): PrivateGameProfile {
  const input = record(value, 'gameProfile');
  return Object.freeze({ ...gameFields(input), uid: decodeGameUid(input.uid), visibility: visibility(input.visibility, 'visibility'), uidVisibility: visibility(input.uidVisibility, 'uidVisibility') });
}

export function decodePrivateProfile(value: unknown): PrivateProfileDto {
  const input = record(value, 'privateProfile');
  return Object.freeze({
    userId: decodeObjectId(input.userId),
    publishedProfile: input.publishedProfile === null ? null : decodeCommunityProfileFields(input.publishedProfile),
    pendingProfile: input.pendingProfile === undefined || input.pendingProfile === null ? null : decodeCommunityProfileFields(input.pendingProfile),
    gameProfile: input.gameProfile === undefined || input.gameProfile === null ? null : decodePrivateGameProfile(input.gameProfile),
  });
}

function decodePublicGameProfile(value: unknown): PublicGameProfile | null {
  if (value === undefined || value === null) return null;
  const input = record(value, 'gameProfile');
  if (visibility(input.visibility, 'visibility') === 'PRIVATE') return null;
  if (input.verificationStatus !== 'UNVERIFIED') return fail('verificationStatus');
  const fields: PublicGameFields = { ...gameFields(input), visibility: 'PUBLIC', verificationStatus: 'UNVERIFIED' };
  if (visibility(input.uidVisibility, 'uidVisibility') === 'PRIVATE') {
    return Object.freeze({ ...fields, uidVisibility: 'PRIVATE' });
  }
  const publicUid = decodeGameUid(input.publicUid);
  if (publicUid === null) return fail('publicUid');
  return Object.freeze({ ...fields, uidVisibility: 'PUBLIC', publicUid });
}

export function decodePublicProfile(value: unknown): PublicProfileDto {
  const input = record(value, 'publicProfile');
  return Object.freeze({ userId: decodeObjectId(input.userId), ...decodeCommunityProfileFields(input), gameProfile: decodePublicGameProfile(input.gameProfile) });
}

// Project an authoritative server read model, never a client consent claim.
// Unreviewed fields and undisclosed secrets are deliberately never accessed.
export function toPublicProfile(value: unknown): PublicProfileDto | null {
  const input = record(value, 'privateProfile');
  const userId = decodeObjectId(input.userId);
  if (input.publishedProfile === null) return null;
  const published = decodeCommunityProfileFields(input.publishedProfile);
  let gameProfile: PublicGameProfile | null = null;
  if (input.gameProfile !== undefined && input.gameProfile !== null) {
    const game = record(input.gameProfile, 'gameProfile');
    if (visibility(game.visibility, 'visibility') === 'PUBLIC') {
      const fields: PublicGameFields = { ...gameFields(game), visibility: 'PUBLIC', verificationStatus: 'UNVERIFIED' };
      const disclosure = visibility(game.uidVisibility, 'uidVisibility');
      const publicUid = disclosure === 'PUBLIC' ? decodeGameUid(game.uid) : null;
      gameProfile = publicUid === null ? Object.freeze({ ...fields, uidVisibility: 'PRIVATE' }) : Object.freeze({ ...fields, uidVisibility: 'PUBLIC', publicUid });
    }
  }
  return Object.freeze({ userId, ...published, gameProfile });
}

// 资料修改审核（F08，规格 §2.2）：昵称/简介先审后展示，旧合规资料在审核期间继续公开。
export const PROFILE_REVIEW_CONTRACT_VERSION = 1 as const;
export const PROFILE_REVISION_STATUSES = ['PENDING_REVIEW', 'APPROVED', 'REJECTED', 'WITHDRAWN'] as const;
export type ProfileRevisionStatus = typeof PROFILE_REVISION_STATUSES[number];

// 省略头像沿用当前版本，null表示恢复系统默认头像。
export interface ProfileUpdateInput { readonly nickname: string; readonly bio: string; readonly avatarMediaId?: ObjectId | null }
export function decodeProfileUpdateInput(value: unknown): ProfileUpdateInput {
  const input = record(value, 'profileUpdate');
  if (Object.keys(input).some(key => !['nickname','bio','avatarMediaId'].includes(key))) return fail('profileUpdate');
  return Object.freeze({ nickname: decodeNickname(input.nickname), bio: decodeBio(input.bio), ...(input.avatarMediaId === undefined ? {} : {avatarMediaId: optionalId(input.avatarMediaId)}) });
}

export interface ProfileRevisionDto {
  readonly id: ObjectId;
  readonly userId: ObjectId;
  readonly nickname: string;
  readonly avatarMediaId: ObjectId | null;
  readonly bio: string;
  readonly interestIds: readonly ObjectId[];
  readonly status: ProfileRevisionStatus;
  readonly misleading: boolean;
  readonly rejectReason: string | null;
  readonly createdAt: UtcTimestamp;
  readonly reviewedAt: UtcTimestamp | null;
}
export function decodeProfileRevision(value: unknown): ProfileRevisionDto {
  const input = record(value, 'profileRevision');
  if (!PROFILE_REVISION_STATUSES.includes(input.status as ProfileRevisionStatus)) return fail('status');
  if (typeof input.misleading !== 'boolean') return fail('misleading');
  const reason = input.rejectReason === null || input.rejectReason === undefined ? null : validText(input.rejectReason, 'rejectReason');
  if (reason !== null && [...reason].length > 500) return fail('rejectReason');
  return Object.freeze({
    ...decodeCommunityProfileFields({ nickname: input.nickname, avatarMediaId: input.avatarMediaId, bio: input.bio, interestIds: input.interestIds }),
    id: decodeObjectId(input.id), userId: decodeObjectId(input.userId),
    status: input.status as ProfileRevisionStatus, misleading: input.misleading, rejectReason: reason,
    createdAt: decodeUtcTimestamp(input.createdAt),
    reviewedAt: input.reviewedAt === null || input.reviewedAt === undefined ? null : decodeUtcTimestamp(input.reviewedAt),
  });
}

// 本人审核状态：待审内容仅自己可见；最近一次驳回带原因，便于修改后重新提交。
export interface ProfileReviewStatusDto {
  readonly pending: CommunityProfileFields | null;
  readonly rejected: { readonly fields: CommunityProfileFields; readonly reason: string; readonly reviewedAt: UtcTimestamp } | null;
}
export function decodeProfileReviewStatus(value: unknown): ProfileReviewStatusDto {
  const input = record(value, 'profileReviewStatus');
  const pending = input.pending === null || input.pending === undefined ? null : decodeCommunityProfileFields(input.pending);
  let rejected: ProfileReviewStatusDto['rejected'] = null;
  if (input.rejected !== null && input.rejected !== undefined) {
    const data = record(input.rejected, 'rejected');
    const reason = validText(data.reason, 'reason').trim();
    if (!reason || [...reason].length > 500) return fail('reason');
    rejected = Object.freeze({ fields: decodeCommunityProfileFields(data.fields), reason, reviewedAt: decodeUtcTimestamp(data.reviewedAt) });
  }
  return Object.freeze({ pending, rejected });
}

// 后台待审队列条目：附当前公开版本供比对；不含邮箱、设备等私人字段。
export interface ProfileReviewItem {
  readonly id: ObjectId;
  readonly userId: ObjectId;
  readonly submitted: CommunityProfileFields;
  readonly misleading: boolean;
  readonly currentPublic: CommunityProfileFields | null;
  readonly createdAt: UtcTimestamp;
}
function decodeProfileReviewItem(value: unknown): ProfileReviewItem {
  const input = record(value, 'profileReviewItem');
  if (typeof input.misleading !== 'boolean') return fail('misleading');
  const currentPublic = input.currentPublic === null || input.currentPublic === undefined ? null : decodeCommunityProfileFields(input.currentPublic);
  return Object.freeze({
    id: decodeObjectId(input.id), userId: decodeObjectId(input.userId),
    submitted: decodeCommunityProfileFields(input.submitted), misleading: input.misleading,
    currentPublic, createdAt: decodeUtcTimestamp(input.createdAt),
  });
}
export const decodeProfileReviewPage = (value: unknown) => decodeCursorPage(value, decodeProfileReviewItem);
