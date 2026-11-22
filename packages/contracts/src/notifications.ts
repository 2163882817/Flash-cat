import {ContractValidationError,decodeObjectId,decodeUtcTimestamp} from './core.ts';
import {decodeCommunityEventCancellation} from './community-events.ts';
const fail=():never=>{throw new ContractValidationError('notification');};
const obj=(v:unknown)=>{if(!v||typeof v!=='object'||Array.isArray(v))return fail();return v as Record<string,unknown>;};
export const RECRUITMENT_NOTIFICATION_KINDS=['RECRUITMENT_APPROVED','RECRUITMENT_MEMBER_JOINED','RECRUITMENT_MEMBER_LEFT','RECRUITMENT_CLOSED'] as const;
export const EVENT_NOTIFICATION_KINDS=['EVENT_START_REMINDER','EVENT_END_REMINDER','EVENT_CANCELLED'] as const;
export const NOTIFICATION_CATEGORIES={INTERACTION:'互动',RECRUITMENT:'招募',SUBSCRIPTION:'订阅',SYSTEM:'系统'} as const;
export type NotificationCategory=keyof typeof NOTIFICATION_CATEGORIES;
export const decodeNotificationCategory=(value:unknown):NotificationCategory=>{
 if(typeof value!=='string'||!Object.hasOwn(NOTIFICATION_CATEGORIES,value))return fail();
 return value as NotificationCategory;
};
const notificationKinds=['REPLY','ACCEPTED','POST_LIKES',...RECRUITMENT_NOTIFICATION_KINDS,...EVENT_NOTIFICATION_KINDS,
 'SYSTEM_POST_APPROVED','SYSTEM_POST_REJECTED'] as const;
export type NotificationKind=typeof notificationKinds[number];
export function decodeNotification(v:unknown){
 const x=obj(v),kind=x.kind??'REPLY';
 if(!notificationKinds.includes(kind as NotificationKind))return fail();
 if(typeof x.unread!=='boolean'||typeof x.available!=='boolean'||!x.available&&x.unread)return fail();
 if(x.cancellationReason!==undefined && (kind!=='EVENT_CANCELLED'||!x.available))return fail();
 if(x.likeCount!==undefined && (kind!=='POST_LIKES'||!x.available||typeof x.likeCount!=='number'
   || !Number.isSafeInteger(x.likeCount)||x.likeCount<1))return fail();
 if(x.syncPosition!==undefined && (typeof x.syncPosition!=='string'||! /^[1-9][0-9]{0,18}$/.test(x.syncPosition)
   || BigInt(x.syncPosition)>9223372036854775807n))return fail();
 if(x.syncKey!==undefined && (typeof x.syncKey!=='string'||! /^[a-f0-9]{64}$/.test(x.syncKey)))return fail();
 return {kind:kind as NotificationKind,id:decodeObjectId(x.id),createdAt:decodeUtcTimestamp(x.createdAt),
  unread:x.unread,available:x.available,...(x.cancellationReason===undefined?{}:{
   cancellationReason:decodeCommunityEventCancellation(x.cancellationReason)}),
  ...(typeof x.likeCount==='number'?{likeCount:x.likeCount}:{}),
  ...(typeof x.syncPosition==='string'?{syncPosition:x.syncPosition}:{}),
  ...(typeof x.syncKey==='string'?{syncKey:x.syncKey}:{})};
}
export function decodeNotificationSummary(v:unknown){const x=obj(v);if(!Number.isSafeInteger(x.unreadCount)||Number(x.unreadCount)<0)return fail();return {unreadCount:Number(x.unreadCount)};}
const isSyncToken=(value:unknown):value is string=>typeof value==='string' && /^(0|[1-9][0-9]{0,18})\.[a-f0-9]{64}$/.test(value);
export function decodeNotificationPage(v:unknown){
 const x=obj(v);
 if(!Array.isArray(x.items)||x.items.length>20||typeof x.hasMore!=='boolean'||(x.nextCursor!==null&&(typeof x.nextCursor!=='string'||x.nextCursor.length>128))||x.hasMore!==(x.nextCursor!==null))return fail();
 if(!isSyncToken(x.readThrough)||(x.syncCursor!==undefined&&!isSyncToken(x.syncCursor)))return fail();
 if((x.interactionUnread!==undefined&&typeof x.interactionUnread!=='boolean') ||
    (x.categoryUnread!==undefined&&typeof x.categoryUnread!=='boolean'))return fail();
 return {items:x.items.map(decodeNotification),hasMore:x.hasMore,nextCursor:x.nextCursor as string|null,readThrough:x.readThrough,
  ...(typeof x.interactionUnread==='boolean'?{interactionUnread:x.interactionUnread}:{}),
  ...(typeof x.categoryUnread==='boolean'?{categoryUnread:x.categoryUnread}:{}),
  ...(typeof x.syncCursor==='string'?{syncCursor:x.syncCursor}:{})};
}

export function decodeNotificationUpdates(v:unknown) {
 const x=obj(v);
 if(!Array.isArray(x.items)||x.items.length>20||!Array.isArray(x.refreshed)||x.refreshed.length>200||
   !isSyncToken(x.syncCursor)||!isSyncToken(x.readThrough)||typeof x.hasMore!=='boolean'||typeof x.categoryUnread!=='boolean')return fail();
 return {items:x.items.map(decodeNotification),refreshed:x.refreshed.map(decodeNotification),syncCursor:x.syncCursor,
  readThrough:x.readThrough,hasMore:x.hasMore,categoryUnread:x.categoryUnread};
}
export function decodeNotificationOpen(v:unknown){
 const x=obj(v);
 if(typeof x.available!=='boolean')return fail();
 if(!x.available){
  if(x.postId!==undefined||x.commentId!==undefined||x.recruitmentId!==undefined||x.eventId!==undefined||x.ownPostId!==undefined||x.likedPostId!==undefined)return fail();
  return {available:false as const};
 }
 if(x.recruitmentId!==undefined){
  if(x.postId!==undefined||x.commentId!==undefined||x.eventId!==undefined||x.ownPostId!==undefined||x.likedPostId!==undefined)return fail();
  return {available:true as const,recruitmentId:decodeObjectId(x.recruitmentId)};
 }
 if(x.eventId!==undefined){
  if(x.postId!==undefined||x.commentId!==undefined||x.ownPostId!==undefined||x.likedPostId!==undefined)return fail();
  return {available:true as const,eventId:decodeObjectId(x.eventId)};
 }
 if(x.ownPostId!==undefined){
  if(x.postId!==undefined||x.commentId!==undefined||x.likedPostId!==undefined)return fail();
  return {available:true as const,ownPostId:decodeObjectId(x.ownPostId)};
 }
 if(x.likedPostId!==undefined){
  if(x.postId!==undefined||x.commentId!==undefined)return fail();
  return {available:true as const,likedPostId:decodeObjectId(x.likedPostId)};
 }
 return {available:true as const,postId:decodeObjectId(x.postId),commentId:decodeObjectId(x.commentId)};
}

export function decodeNotificationReadAll(value: unknown) {
 const result = obj(value);
 if (!Number.isSafeInteger(result.markedCount) || Number(result.markedCount) < 0) return fail();
 return {markedCount: Number(result.markedCount)};
}

export const DEFAULT_NOTIFICATION_QUIET_HOURS = {enabled:true,start:'22:00',end:'08:00',timeZone:'Asia/Shanghai'};
export type NotificationQuietHours=typeof DEFAULT_NOTIFICATION_QUIET_HOURS;

function decodeQuietHours(value:unknown):NotificationQuietHours {
 const input=obj(value),{enabled,start,end,timeZone}=input;
 const time=/^(?:[01]\d|2[0-3]):[0-5]\d$/;
 if(Object.keys(input).length!==4 || typeof enabled!=='boolean'||typeof start!=='string'||typeof end!=='string'||
    !time.test(start)||!time.test(end)||start===end||typeof timeZone!=='string'||timeZone.length>64||
    !/^(?:UTC|[A-Za-z_]+(?:\/[A-Za-z0-9_+-]+)+)$/.test(timeZone))return fail();
 try {new Intl.DateTimeFormat('en',{timeZone});} catch {return fail();}
 return {enabled,start,end,timeZone};
}

export function decodeNotificationPreferences(value: unknown) {
 const input = obj(value);
 if (typeof input.replyEnabled !== 'boolean' || typeof input.acceptedEnabled !== 'boolean'
  || ['eventEnabled','likeEnabled','recruitmentEnabled','systemEnabled'].some(key=>input[key]!==undefined && typeof input[key]!=='boolean')
  || !Number.isInteger(input.version) || Number(input.version) < 0 || Number(input.version) > 2147483647) return fail();
 return {replyEnabled: input.replyEnabled, acceptedEnabled: input.acceptedEnabled, version: Number(input.version),
  ...(typeof input.eventEnabled==='boolean'?{eventEnabled:input.eventEnabled}:{}),
  ...(typeof input.likeEnabled==='boolean'?{likeEnabled:input.likeEnabled}:{}),
  ...(typeof input.recruitmentEnabled==='boolean'?{recruitmentEnabled:input.recruitmentEnabled}:{}),
  ...(typeof input.systemEnabled==='boolean'?{systemEnabled:input.systemEnabled}:{}),
  ...(input.quietHours===undefined?{}:{quietHours:decodeQuietHours(input.quietHours)})};
}

export function decodeNotificationPreferencesInput(value: unknown) {
 const input = obj(value);
 if (Object.keys(input).some(key=>!['replyEnabled','acceptedEnabled','eventEnabled','likeEnabled','recruitmentEnabled','systemEnabled',
  'quietHours','expectedVersion'].includes(key))) return fail();
 const {version,...preferences} = decodeNotificationPreferences({...input,version:input.expectedVersion});
 return {...preferences,expectedVersion:version};
}
