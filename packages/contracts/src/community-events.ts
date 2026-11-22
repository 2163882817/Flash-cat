import {ContractValidationError, decodeObjectId, decodeUtcTimestamp} from './core.ts';

export interface CommunityEventInput {
  title: string;
  sourceUrl: string;
  sourceKind: 'OFFICIAL' | 'COMMUNITY';
  gameVersion: string;
  platform: string | null;
  server: string | null;
  sourceTimeZone: string;
  startsAt: string;
  endsAt: string | null;
  checkedAt: string;
  participation: string;
}

export const COMMUNITY_EVENT_STATES = {ONGOING:'进行中',UPCOMING:'即将开始',ENDED:'已结束',CANCELLED:'已取消'} as const;
export type CommunityEventState = keyof typeof COMMUNITY_EVENT_STATES;

export interface PublicCommunityEvent extends CommunityEventInput {
  id: string;
  version: number;
  state: CommunityEventState;
  cancellationReason?: string;
}

export interface PublicCommunityEventPage {
  items: PublicCommunityEvent[];
  nextCursor: string | null;
}

export interface AdminCommunityEvent {
  id: string;
  draft: CommunityEventInput;
  version: number;
  publishedVersion: number | null;
  publishedAt: string | null;
  cancelledAt?: string;
  cancellationReason?: string;
}

export const COMMUNITY_EVENT_REMINDERS = {BEFORE_START:'开始前提醒',BEFORE_END:'截止前提醒'} as const;
export type CommunityEventReminder = keyof typeof COMMUNITY_EVENT_REMINDERS;
export interface CommunityEventSubscription {
  reminder: CommunityEventReminder | null;
  version: number;
  canRemindBeforeStart: boolean;
  canRemindBeforeEnd: boolean;
  notificationsEnabled: boolean;
}

const fields = ['title','sourceUrl','sourceKind','gameVersion','platform','server','sourceTimeZone',
  'startsAt','endsAt','checkedAt','participation'];
const invalid = (field: string): never => {throw new ContractValidationError('event.'+field);};

function text(value: unknown, field: string, max: number) {
  if (typeof value!=='string' || /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(value)) return invalid(field);
  const result = value.trim();
  if (!result || [...result].length>max || (!['participation','cancellationReason'].includes(field) && /[\r\n\t]/.test(result))) return invalid(field);
  return result;
}

function instant(value: unknown, field: string) {
  if (typeof value!=='string') return invalid(field);
  const match = /^(.+)(Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/.exec(value);
  if (!match) return invalid(field);
  try {decodeUtcTimestamp(match[1]+'Z');} catch {return invalid(field);}
  const milliseconds = Date.parse(value);
  if (!Number.isFinite(milliseconds)) return invalid(field);
  const normalized = new Date(milliseconds).toISOString();
  try {return decodeUtcTimestamp(normalized);} catch {return invalid(field);}
}

export function decodeCommunityEventInput(value: unknown): CommunityEventInput {
  if (!value || typeof value!=='object' || Array.isArray(value)) return invalid('input');
  const row = value as Record<string,unknown>;
  if (Object.keys(row).length!==fields.length || fields.some(field=>!Object.hasOwn(row,field))) return invalid('input');
  if (row.sourceKind!=='OFFICIAL' && row.sourceKind!=='COMMUNITY') return invalid('sourceKind');
  const sourceUrl = text(row.sourceUrl,'sourceUrl',2048);
  let url: URL;
  try {url=new URL(sourceUrl);} catch {return invalid('sourceUrl');}
  if (!sourceUrl.startsWith('https://') || /[\s\\]/.test(sourceUrl) || url.username || url.password || url.port) return invalid('sourceUrl');
  const sourceTimeZone = text(row.sourceTimeZone,'sourceTimeZone',64);
  if (!/^(?:UTC|[A-Za-z_]+(?:\/[A-Za-z0-9_+-]+)+)$/.test(sourceTimeZone)) return invalid('sourceTimeZone');
  try {new Intl.DateTimeFormat('en',{timeZone:sourceTimeZone});} catch {return invalid('sourceTimeZone');}
  const platform = row.platform===null ? null : text(row.platform,'platform',100);
  const server = row.server===null ? null : text(row.server,'server',100);
  if (server && !platform) return invalid('server');
  const startsAt=instant(row.startsAt,'startsAt');
  const endsAt=row.endsAt===null ? null : instant(row.endsAt,'endsAt');
  if (endsAt && endsAt<=startsAt) return invalid('endsAt');
  return {title:text(row.title,'title',120),sourceUrl,sourceKind:row.sourceKind,
    gameVersion:text(row.gameVersion,'gameVersion',100),platform,server,sourceTimeZone,startsAt,endsAt,
    checkedAt:instant(row.checkedAt,'checkedAt'),participation:text(row.participation,'participation',3000)};
}

export function decodeCommunityEventState(value: unknown): CommunityEventState {
  if (typeof value!=='string' || !Object.hasOwn(COMMUNITY_EVENT_STATES,value)) return invalid('state');
  return value as CommunityEventState;
}

export function decodePublicCommunityEvent(value: unknown): PublicCommunityEvent {
  if (!value || typeof value!=='object' || Array.isArray(value)) return invalid('item');
  const row=value as Record<string,unknown>;
  if (typeof row.version!=='number' || !Number.isSafeInteger(row.version) || row.version<1) return invalid('version');
  const input=decodeCommunityEventInput(Object.fromEntries(fields.map(field=>[field,row[field]])));
  const state=decodeCommunityEventState(row.state);
  return {...input,id:decodeObjectId(row.id),version:row.version,state,
    ...(state==='CANCELLED'?{cancellationReason:decodeCommunityEventCancellation(row.cancellationReason)}:{})};
}

export function decodePublicCommunityEventPage(value: unknown): PublicCommunityEventPage {
  if (!value || typeof value!=='object' || Array.isArray(value)) return invalid('page');
  const row=value as Record<string,unknown>;
  if (!Array.isArray(row.items) || row.items.length>20) return invalid('items');
  return {items:row.items.map(decodePublicCommunityEvent),
    nextCursor:row.nextCursor===null?null:decodeObjectId(row.nextCursor)};
}

export const decodeCommunityEventCancellation=(value:unknown)=>text(value,'cancellationReason',500);

function reminder(value:unknown):CommunityEventReminder|null {
  if (value===null) return null;
  if (typeof value!=='string' || !Object.hasOwn(COMMUNITY_EVENT_REMINDERS,value)) return invalid('reminder');
  return value as CommunityEventReminder;
}

function subscriptionVersion(value:unknown):number {
  if (typeof value!=='number' || !Number.isInteger(value) || value<0 || value>2147483647) return invalid('version');
  return value;
}

export function decodeCommunityEventSubscriptionInput(value:unknown) {
  if (!value || typeof value!=='object' || Array.isArray(value)) return invalid('subscription');
  const row=value as Record<string,unknown>;
  if (Object.keys(row).length!==2) return invalid('subscription');
  return {reminder:reminder(row.reminder),expectedVersion:subscriptionVersion(row.expectedVersion)};
}

export function decodeCommunityEventSubscription(value:unknown):CommunityEventSubscription {
  if (!value || typeof value!=='object' || Array.isArray(value)) return invalid('subscription');
  const row=value as Record<string,unknown>;
  if (typeof row.canRemindBeforeStart!=='boolean' || typeof row.canRemindBeforeEnd!=='boolean' ||
      typeof row.notificationsEnabled!=='boolean') return invalid('subscription');
  return {reminder:reminder(row.reminder),version:subscriptionVersion(row.version),
    canRemindBeforeStart:row.canRemindBeforeStart,canRemindBeforeEnd:row.canRemindBeforeEnd,notificationsEnabled:row.notificationsEnabled};
}
