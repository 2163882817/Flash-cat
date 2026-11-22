import {ContractValidationError, decodeObjectId, decodeUtcTimestamp} from './core.ts';

export const RECRUITMENT_TARGETS = {
  ACTIVITY: '活动协作', FRIENDS: '好友互动', HOME: '家园互访', GUILD: '公会招新', OTHER: '其他',
} as const;
export type RecruitmentTarget = keyof typeof RECRUITMENT_TARGETS;
export type RecruitmentScope = 'SERVER' | 'CROSS_SERVER' | 'UNKNOWN';

export interface RecruitmentInput {
  title: string;
  target: RecruitmentTarget;
  platformId: string;
  scope: RecruitmentScope;
  serverId: string | null;
  totalSlots: number;
  deadlineAt: string;
  startsAt: string | null;
  requirements: string;
}

export interface RecruitmentDictionary {
  targets: {code: RecruitmentTarget; label: string}[];
  platforms: {id: string; name: string}[];
  servers: {id: string; platformId: string; name: string}[];
  crossplay: {target: RecruitmentTarget; platformId: string}[];
}

export interface PublicRecruitment extends RecruitmentInput {
  id: string;
  platformName: string;
  serverName: string | null;
  nickname: string | null;
  open: boolean;
  closed: boolean;
  full: boolean;
}

export type ApplicationStatus = 'PENDING' | 'APPROVED' | 'REJECTED' | 'WITHDRAWN' | 'LEFT' | 'REMOVED' | 'INVALID';

export interface RecruitmentApplicationReceipt {
  id: string;
  version: number;
  status: ApplicationStatus;
  history: {version: number; status: ApplicationStatus; createdAt: string}[];
}

export interface RecruitmentApplication extends RecruitmentApplicationReceipt {
  note: string;
  roleName: string | null;
  uid: string | null;
  nickname: string | null;
  retryAt: string | null;
}

export interface RecruitmentApplications {
  owner: boolean;
  canApply: boolean;
  items: RecruitmentApplication[];
  nextCursor: string | null;
  hostGrant?: {roleName: string | null; uid: string | null; version: number};
}

export interface RecruitmentMember {
  nickname: string;
  host: boolean;
}

export type RecruitmentMessageStatus = 'PENDING_REVIEW' | 'PUBLISHED' | 'REJECTED' | 'HIDDEN';
export interface RecruitmentMessage {
  id: string;
  nickname: string;
  own: boolean;
  body: string;
  status: RecruitmentMessageStatus;
  decisionReason: string | null;
  createdAt: string;
}
export interface RecruitmentMessagePage {
  items: RecruitmentMessage[];
  nextCursor: string | null;
}
export interface RecruitmentMessageReview {
  id: string;
  recruitmentId: string;
  title: string;
  body: string;
  status: RecruitmentMessageStatus;
  version: number;
  createdAt: string;
}

export interface ManagedRecruitment extends PublicRecruitment {
  version: number;
  closeReason: string | null;
}

export interface PublicRecruitmentPage {
  items: PublicRecruitment[];
  nextCursor: string | null;
}

export function decodeRecruitmentTarget(value: unknown): RecruitmentTarget {
  if (typeof value !== 'string' || !Object.hasOwn(RECRUITMENT_TARGETS, value)) throw new ContractValidationError('recruitment.target');
  return value as RecruitmentTarget;
}

export function decodeRecruitmentInput(value: unknown): RecruitmentInput {
  const invalid = (field: string): never => { throw new ContractValidationError('recruitment.' + field); };
  if (!value || typeof value !== 'object' || Array.isArray(value)) return invalid('input');
  const input = value as Record<string, unknown>;
  const fields = ['title', 'target', 'platformId', 'scope', 'serverId', 'totalSlots', 'deadlineAt', 'startsAt', 'requirements'];
  if (Object.keys(input).some(key => !fields.includes(key))) return invalid('input');
  const text = (value: unknown, key: string, min: number, max: number) => {
    if (typeof value !== 'string' || /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(value)) return invalid(key);
    const normalized = value.trim();
    if ([...normalized].length < min || [...normalized].length > max) return invalid(key);
    return normalized;
  };
  const scope = input.scope;
  if (scope !== 'SERVER' && scope !== 'CROSS_SERVER' && scope !== 'UNKNOWN') return invalid('scope');
  const serverId = input.serverId === null ? null : decodeObjectId(input.serverId);
  if ((scope === 'SERVER') !== !!serverId) return invalid('serverId');
  const {totalSlots} = input;
  if (typeof totalSlots !== 'number' || !Number.isInteger(totalSlots) || totalSlots < 2 || totalSlots > 100) return invalid('totalSlots');
  const deadlineAt = new Date(decodeUtcTimestamp(input.deadlineAt)).toISOString();
  const startsAt = input.startsAt === null || input.startsAt === undefined ? null : new Date(decodeUtcTimestamp(input.startsAt)).toISOString();
  if (startsAt && Date.parse(startsAt) < Date.parse(deadlineAt)) return invalid('startsAt');
  return {title: text(input.title, 'title', 2, 60), target: decodeRecruitmentTarget(input.target),
    platformId: decodeObjectId(input.platformId), scope, serverId, totalSlots, deadlineAt, startsAt,
    requirements: text(input.requirements, 'requirements', 1, 2000)};
}
