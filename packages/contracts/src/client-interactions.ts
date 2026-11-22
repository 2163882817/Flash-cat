import {ContractValidationError,decodeObjectId} from './core.ts';
export type ClientInteractionInput={eventId:string;kind:'FEED_VIEWED'}|{eventId:string;kind:'POST_VIEWED';postId:string};
export interface ClientInteractionReceipt {eventId:string;accepted:true}
const fail=():never=>{throw new ContractValidationError('client-interaction');};
const object=(v:unknown)=>{if(!v||typeof v!=='object'||Array.isArray(v))return fail();return v as Record<string,unknown>;};
export function decodeClientInteractionInput(v:unknown):ClientInteractionInput {
 const x=object(v),eventId=decodeObjectId(x.eventId);
 if(x.kind==='FEED_VIEWED'&&Object.keys(x).length===2&&Object.keys(x).every(k=>['eventId','kind'].includes(k)))return {eventId,kind:'FEED_VIEWED'};
 if(x.kind==='POST_VIEWED'&&Object.keys(x).length===3&&Object.keys(x).every(k=>['eventId','kind','postId'].includes(k)))return {eventId,kind:'POST_VIEWED',postId:decodeObjectId(x.postId)};
 return fail();
}
export function decodeClientInteractionReceipt(v:unknown):ClientInteractionReceipt {const x=object(v);if(Object.keys(x).length!==2||Object.keys(x).some(k=>!['eventId','accepted'].includes(k))||x.accepted!==true)return fail();return {eventId:decodeObjectId(x.eventId),accepted:true};}
