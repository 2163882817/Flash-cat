import type {AuthDatabase} from '../../api/src/identity/auth-types.js';
export const recruitmentNotificationFrom:string;
export const recruitmentNotificationAvailable:string;
export function consumeRecruitmentNotification(db:AuthDatabase):Promise<boolean>;
export function expireRecruitments(db:AuthDatabase):Promise<number>;
export function inspectRecruitmentCounts(db:AuthDatabase,after?:string|null):Promise<{nextCursor:string|null;checked:number;repaired:number;invalid:number}>;
