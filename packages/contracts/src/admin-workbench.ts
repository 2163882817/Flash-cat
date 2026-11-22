import {ContractValidationError,decodeUtcTimestamp} from './core.ts';

export const ADMIN_WORKBENCH_QUEUES=[
  'postReviews','commentReviews','profileReviews','lineupReviews','recruitmentMessageReviews',
  'postReports','commentReports','commentAppeals','catalogReviews','catalogCorrections','endedEvents',
  'publicationFailures','interactionNotificationFailures','recruitmentNotificationFailures','searchFailures',
] as const;

export type AdminWorkbenchQueue=typeof ADMIN_WORKBENCH_QUEUES[number];
export interface AdminWorkbench {
  capturedAt:string;
  counts:Partial<Record<AdminWorkbenchQueue,number>>;
}

export function decodeAdminWorkbench(value:unknown):AdminWorkbench {
  const invalid=():never=>{throw new ContractValidationError('admin.workbench');};
  if (!value || typeof value!=='object' || Array.isArray(value)) return invalid();
  const {capturedAt,counts}=value as Record<string,unknown>;
  if (!counts || typeof counts!=='object' || Array.isArray(counts)) return invalid();
  for (const [key,count] of Object.entries(counts)) {
    if (!ADMIN_WORKBENCH_QUEUES.includes(key as AdminWorkbenchQueue) ||
        typeof count!=='number' || !Number.isSafeInteger(count) || count<0) return invalid();
  }
  return {capturedAt:decodeUtcTimestamp(capturedAt),counts:counts as AdminWorkbench['counts']};
}
