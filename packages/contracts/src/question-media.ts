import {ContractValidationError,decodeObjectId,decodeUtcTimestamp} from './core.ts';
import {ALLOWED_UPLOAD_MIME_TYPES,MAX_UPLOAD_BYTES} from './media.ts';
import type {AllowedUploadMimeType} from './media.ts';

const fail=():never=>{throw new ContractValidationError('questionImage');};
function record(value:unknown){if(!value||typeof value!=='object'||Array.isArray(value))return fail();return value as Record<string,unknown>;}
export function decodeQuestionImageInput(value:unknown){
  const input=record(value);
  if(Object.keys(input).some(key=>!['purpose','contentType','sizeBytes'].includes(key))||input.purpose!=='POST_IMAGE'||!ALLOWED_UPLOAD_MIME_TYPES.includes(input.contentType as AllowedUploadMimeType)||!Number.isSafeInteger(input.sizeBytes)||Number(input.sizeBytes)<1||Number(input.sizeBytes)>MAX_UPLOAD_BYTES)return fail();
  return {purpose:'POST_IMAGE' as const,contentType:input.contentType as AllowedUploadMimeType,sizeBytes:Number(input.sizeBytes)};
}
// Same-origin authenticated development transport; distinct from the HTTPS object-storage grant.
export function decodeQuestionImageGrant(value:unknown){
  const input=record(value),mediaId=decodeObjectId(input.mediaId);
  if(typeof input.uploadToken!=='string'||! /^[a-f0-9]{64}$/.test(input.uploadToken))return fail();
  return {mediaId,uploadToken:input.uploadToken,expiresAt:decodeUtcTimestamp(input.expiresAt)};
}
export interface QuestionImage {mediaId:string;status:'PENDING_UPLOAD'|'PROCESSING'|'REJECTED'|'FAILED'|'READY';technicalChecked:boolean;width:number|null;height:number|null}
export function decodeQuestionImage(value:unknown):QuestionImage{
  const input=record(value);
  if(!['PENDING_UPLOAD','PROCESSING','REJECTED','FAILED','READY'].includes(String(input.status))||typeof input.technicalChecked!=='boolean')return fail();
  const dimension=(v:unknown)=>v===null?null:typeof v==='number'&&Number.isSafeInteger(v)&&v>0?v:fail();
  const width=dimension(input.width),height=dimension(input.height);
  if(input.status==='READY'&&!input.technicalChecked)return fail();
  if((width===null)!==(height===null)||(width!==null&&height!==null&&width*height>40_000_000)||input.technicalChecked!==(width!==null))return fail();
  if(input.technicalChecked&&!['PROCESSING','READY'].includes(String(input.status)))return fail();
  return {mediaId:decodeObjectId(input.mediaId),status:input.status as QuestionImage['status'],technicalChecked:input.technicalChecked,width,height};
}
