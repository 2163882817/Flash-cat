import {decodeNotificationPreferences,decodeNotificationReadAll,decodeNotification,decodeNotificationOpen,
 decodeNotificationPage,decodeNotificationSummary,decodeNotificationUpdates} from '@lumi/contracts';
import {authenticatedWrite,AuthError,withAuthLock} from '../auth/auth-client';
import type {decodeNotificationPreferencesInput,NotificationCategory} from '@lumi/contracts';
async function read<T>(path:string,owner:string,decode:(v:unknown)=>T,signal?:AbortSignal){return withAuthLock(async()=>{
 signal?.throwIfAborted();
 const timeout=AbortSignal.timeout(10_000);
 const r=await fetch('/api/v1/me/notifications'+path,{credentials:'include',cache:'no-store',headers:{'X-Expected-Account':owner},
  signal:signal?AbortSignal.any([signal,timeout]):timeout});
 if(!r.ok)throw new AuthError(r.status);
 return decode((await r.json()).data);
});}
export const readNotificationSummary=(owner:string,signal?:AbortSignal)=>read('/summary',owner,decodeNotificationSummary,signal);
export const readNotifications=(owner:string,unread:boolean,cursor?:string,signal?:AbortSignal,category?:NotificationCategory)=>
 read('?'+new URLSearchParams({unread:String(unread),...(cursor?{cursor}:{}),...(category?{category}:{})}),owner,decodeNotificationPage,signal);
export const readNotificationUpdates=(owner:string,unread:boolean,since:string,known:string[],signal:AbortSignal,category?:NotificationCategory)=>
 read('/updates?'+new URLSearchParams({unread:String(unread),since,...(known.length?{known:known.join(',')}:{}),
  ...(category?{category}:{})}),owner,decodeNotificationUpdates,signal);
export async function markNotification(id:string,owner:string){return decodeNotification(await authenticatedWrite('POST','me/notifications/'+id+'/read',{},undefined,owner));}
export async function openNotification(id:string,owner:string){return decodeNotificationOpen(await authenticatedWrite('POST','me/notifications/'+id+'/open',{},undefined,owner));}

export async function markAllNotifications(owner:string,readThrough:string,category:NotificationCategory='INTERACTION'){
 return decodeNotificationReadAll(await authenticatedWrite('POST','me/notifications/read-all',{category,readThrough},undefined,owner));
}

export const readNotificationPreferences = (owner: string, signal?: AbortSignal) =>
 read('/preferences', owner, decodeNotificationPreferences, signal);

export async function saveNotificationPreferences(owner:string,input:ReturnType<typeof decodeNotificationPreferencesInput>) {
 return decodeNotificationPreferences(await authenticatedWrite('PUT', 'me/notifications/preferences', input, undefined, owner));
}
