import {ContractValidationError, decodeCursorPage, decodeObjectId, decodeUtcTimestamp} from './core.ts';

export const USER_SANCTION_KINDS = ['MUTE', 'RESTRICT_INTERACTION', 'ACCOUNT_RESTRICT'] as const;
export type UserSanctionKind = typeof USER_SANCTION_KINDS[number];
export const USER_SANCTION_LABELS: Record<UserSanctionKind, string> = {
  MUTE: '禁言',
  RESTRICT_INTERACTION: '限制互动',
  ACCOUNT_RESTRICT: '账号限制',
};

export const ADMIN_USER_STATUSES = ['ACTIVE', 'RESTRICTED', 'DELETION_PENDING', 'DELETED'] as const;
export type AdminUserStatus = typeof ADMIN_USER_STATUSES[number];
export const ADMIN_USER_STATUS_LABELS: Record<AdminUserStatus, string> = {
  ACTIVE: '正常',
  RESTRICTED: '已限制',
  DELETION_PENDING: '注销待处理',
  DELETED: '已注销',
};

const fail = (): never => { throw new ContractValidationError('adminUsers'); };
const object = (value: unknown) => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return fail();
  return value as Record<string, unknown>;
};
const text = (value: unknown, min: number, max: number) => {
  if (typeof value !== 'string' || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\uD800-\uDFFF]/u.test(value)) return fail();
  const normalized = value.replace(/\r\n?/g, '\n').trim();
  if ([...normalized].length < min || [...normalized].length > max) return fail();
  return normalized;
};

export function decodeUserSanctionKind(value: unknown): UserSanctionKind {
  if (typeof value !== 'string' || !USER_SANCTION_KINDS.includes(value as UserSanctionKind)) return fail();
  return value as UserSanctionKind;
}

export function decodeAdminUserStatus(value: unknown): AdminUserStatus {
  if (typeof value !== 'string' || !ADMIN_USER_STATUSES.includes(value as AdminUserStatus)) return fail();
  return value as AdminUserStatus;
}

export function decodeApplyUserSanctionInput(value: unknown) {
  const data = object(value);
  if (Object.keys(data).some(key => !['kind', 'permanent', 'durationHours', 'reason'].includes(key))) return fail();
  if (typeof data.permanent !== 'boolean') return fail();
  const kind = decodeUserSanctionKind(data.kind);
  const reason = text(data.reason, 1, 500);
  if (data.permanent) {
    if (data.durationHours !== undefined && data.durationHours !== null) return fail();
    return {kind, permanent: true as const, durationHours: null, reason};
  }
  if (!Number.isSafeInteger(data.durationHours) || Number(data.durationHours) < 1 || Number(data.durationHours) > 8760) {
    return fail();
  }
  return {kind, permanent: false as const, durationHours: Number(data.durationHours), reason};
}

export function decodeLiftUserSanctionInput(value: unknown) {
  const data = object(value);
  if (Object.keys(data).some(key => key !== 'reason')) return fail();
  return {reason: text(data.reason, 1, 500)};
}

export interface AdminUserSanction {
  id: string;
  kind: UserSanctionKind;
  permanent: boolean;
  active: boolean;
  expiresAt: string | null;
  reason: string;
  createdAt: string;
  liftedAt: string | null;
  liftReason: string | null;
}

export function decodeAdminUserSanction(value: unknown): AdminUserSanction {
  const data = object(value);
  if (typeof data.permanent !== 'boolean' || typeof data.active !== 'boolean') return fail();
  return {
    id: decodeObjectId(data.id),
    kind: decodeUserSanctionKind(data.kind),
    permanent: data.permanent,
    active: data.active,
    expiresAt: data.expiresAt === null ? null : decodeUtcTimestamp(data.expiresAt),
    reason: text(data.reason, 1, 500),
    createdAt: decodeUtcTimestamp(data.createdAt),
    liftedAt: data.liftedAt === null ? null : decodeUtcTimestamp(data.liftedAt),
    liftReason: data.liftReason === null ? null : text(data.liftReason, 1, 500),
  };
}

export interface AdminUserSummary {
  id: string;
  nickname: string;
  status: AdminUserStatus;
  maskedEmail: string | null;
  createdAt: string;
  sanctions: AdminUserSanction[];
}

export function decodeAdminUserSummary(value: unknown): AdminUserSummary {
  const data = object(value);
  if (!Array.isArray(data.sanctions) || data.sanctions.length > 20) return fail();
  const maskedEmail = data.maskedEmail === null ? null : text(data.maskedEmail, 3, 120);
  return {
    id: decodeObjectId(data.id),
    nickname: text(data.nickname, 1, 20),
    status: decodeAdminUserStatus(data.status),
    maskedEmail,
    createdAt: decodeUtcTimestamp(data.createdAt),
    sanctions: data.sanctions.map(decodeAdminUserSanction),
  };
}

export const decodeAdminUserPage = (value: unknown) => decodeCursorPage(value, decodeAdminUserSummary);
