import {ContractValidationError} from './core.ts';
export interface FollowStatus {readonly following:boolean}
export function decodeFollowStatus(value:unknown):FollowStatus {
 if(!value||typeof value!=='object'||Array.isArray(value)||typeof (value as Record<string,unknown>).following!=='boolean')throw new ContractValidationError('following');
 return {following:(value as FollowStatus).following};
}
