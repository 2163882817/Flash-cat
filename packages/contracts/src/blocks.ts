import {ContractValidationError,decodeCursorPage,decodeObjectId,decodeUtcTimestamp} from './core.ts';
import type {CursorPage,ObjectId,UtcTimestamp} from './core.ts';
import {decodeNickname} from './profiles.ts';
export interface BlockedPlayer{readonly userId:ObjectId;readonly nickname:string|null;readonly blockedAt:UtcTimestamp;readonly canViewProfile:boolean}
export interface BlockStatus{readonly blocked:boolean}
export function decodeBlockedPlayer(value:unknown):BlockedPlayer{
  if(!value||typeof value!=='object'||Array.isArray(value))throw new ContractValidationError('blockedPlayer');
  const input=value as Record<string,unknown>;
  if(typeof input.canViewProfile!=='boolean'||(input.nickname===null&&input.canViewProfile))throw new ContractValidationError('blockedPlayer');
  return {userId:decodeObjectId(input.userId),nickname:input.nickname===null?null:decodeNickname(input.nickname),blockedAt:decodeUtcTimestamp(input.blockedAt),canViewProfile:input.canViewProfile};
}
export const decodeBlockPage=(value:unknown):CursorPage<BlockedPlayer>=>decodeCursorPage(value,decodeBlockedPlayer);
export function decodeBlockStatus(value:unknown):BlockStatus{
  if(!value||typeof value!=='object'||Array.isArray(value)||typeof (value as Record<string,unknown>).blocked!=='boolean')throw new ContractValidationError('blocked');
  return {blocked:(value as {blocked:boolean}).blocked};
}
