import {ContractValidationError,decodeObjectId,decodeUtcTimestamp} from './core.ts';
import {decodeCatalogCorrectionReceipt} from './catalog-corrections.ts';
import type {CatalogCorrectionReceipt} from './catalog-corrections.ts';
export interface CatalogCorrectionSupplementInput {expectedVersion:2;explanation:string;evidenceUrl:string}
export interface CatalogCorrectionSupplement extends CatalogCorrectionSupplementInput {id:string;correctionId:string;createdAt:string}
export interface CatalogCorrectionFollowup {receipt:CatalogCorrectionReceipt;supplement:CatalogCorrectionSupplement|null}
const bad=():never=>{throw new ContractValidationError('catalog-correction-supplement');};
function object(value:unknown,keys:string[]){if(!value||typeof value!=='object'||Array.isArray(value))return bad();const row=value as Record<string,unknown>;if(Object.keys(row).length!==keys.length||Object.keys(row).some(key=>!keys.includes(key)))bad();return row;}
export function decodeCatalogCorrectionSupplementInput(value:unknown):CatalogCorrectionSupplementInput {
 const row=object(value,['expectedVersion','explanation','evidenceUrl']);
 if(row.expectedVersion!==2||typeof row.explanation!=='string'||!row.explanation.trim()||[...row.explanation].length>2000||/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(row.explanation))return bad();
 if(typeof row.evidenceUrl!=='string'||row.evidenceUrl.length>2048||/[\s\x00-\x1f]/.test(row.evidenceUrl))return bad();
 let url:URL;try{url=new URL(row.evidenceUrl);}catch{return bad();}if(url.protocol!=='https:'||url.username||url.password||url.port)bad();
 return {expectedVersion:2,explanation:row.explanation.trim(),evidenceUrl:row.evidenceUrl};
}
export function decodeCatalogCorrectionSupplement(value:unknown):CatalogCorrectionSupplement {
 const row=object(value,['expectedVersion','explanation','evidenceUrl','id','correctionId','createdAt']);
 const input=decodeCatalogCorrectionSupplementInput({expectedVersion:row.expectedVersion,explanation:row.explanation,evidenceUrl:row.evidenceUrl});
 return {...input,id:decodeObjectId(row.id),correctionId:decodeObjectId(row.correctionId),createdAt:decodeUtcTimestamp(row.createdAt)};
}
export function decodeCatalogCorrectionFollowup(value:unknown):CatalogCorrectionFollowup {
 const row=object(value,['receipt','supplement']),receipt=decodeCatalogCorrectionReceipt(row.receipt),supplement=row.supplement===null?null:decodeCatalogCorrectionSupplement(row.supplement);
 const terminal=!['SUBMITTED','NEEDS_INFO'].includes(receipt.state);
 if(!supplement){
  if(receipt.version>3||receipt.version===1&&receipt.state!=='SUBMITTED'||receipt.version>1&&receipt.state==='SUBMITTED'||receipt.version===3&&!terminal)bad();
 }else{
  if(supplement.correctionId!==receipt.id||receipt.version<3||receipt.version>4||receipt.state==='SUBMITTED'||receipt.version===3&&receipt.state!=='NEEDS_INFO'||receipt.version===4&&!terminal||supplement.createdAt<receipt.createdAt||supplement.createdAt>receipt.updatedAt)bad();
 }
 return {receipt,supplement};
}
