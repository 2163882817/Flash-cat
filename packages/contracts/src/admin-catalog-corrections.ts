import {ContractValidationError,decodeCursorPage,decodeObjectId,decodeUtcTimestamp} from './core.ts';
import {CATALOG_CORRECTION_STATES} from './catalog-corrections.ts';
import type {CatalogCorrectionReceipt} from './catalog-corrections.ts';
import {decodeCatalogEditFields} from './catalog-edits.ts';
import type {CatalogEditFields} from './catalog-edits.ts';
import {decodePublicCatalogEntry} from './catalog-publications.ts';
import type {PublicCatalogEntry} from './catalog-publications.ts';
import {decodeCatalogCorrectionFollowup} from './catalog-correction-supplements.ts';
import type {CatalogCorrectionSupplement} from './catalog-correction-supplements.ts';

export type CatalogCorrectionDecisionState=Exclude<CatalogCorrectionReceipt['state'],'SUBMITTED'>;
export interface CatalogCorrectionDecisionInput {expectedVersion:number;state:CatalogCorrectionDecisionState;result:string;publicationId:string|null;duplicateId:string|null}
export interface CatalogCorrectionDecision extends CatalogCorrectionDecisionInput {id:string;decidedBy:string;createdAt:string}
export interface AdminCatalogCorrection {receipt:CatalogCorrectionReceipt;supplement:CatalogCorrectionSupplement|null;targetFields:CatalogEditFields;currentPublication:PublicCatalogEntry|null;canDecide:boolean;decisions:CatalogCorrectionDecision[]}
export interface AdminCatalogCorrectionPage {items:AdminCatalogCorrection[];hasMore:boolean;nextCursor:string|null}
const bad=():never=>{throw new ContractValidationError('admin-catalog-correction');};
function object(value:unknown,keys:string[]){if(!value||typeof value!=='object'||Array.isArray(value))return bad();const row=value as Record<string,unknown>;if(Object.keys(row).length!==keys.length||Object.keys(row).some(key=>!keys.includes(key)))bad();return row;}
const inputKeys=['expectedVersion','state','result','publicationId','duplicateId'];
export function decodeCatalogCorrectionDecisionInput(value:unknown):CatalogCorrectionDecisionInput {
 const row=object(value,inputKeys);
 if(!Number.isSafeInteger(row.expectedVersion)||!([1,2,3] as unknown[]).includes(row.expectedVersion)||typeof row.state!=='string'||row.state==='SUBMITTED'||!Object.hasOwn(CATALOG_CORRECTION_STATES,row.state))return bad();
 if(typeof row.result!=='string'||!row.result.trim()||[...row.result].length>2000||/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(row.result))return bad();
 const publicationId=row.publicationId===null?null:decodeObjectId(row.publicationId),duplicateId=row.duplicateId===null?null:decodeObjectId(row.duplicateId);
 if((row.state==='ACCEPTED')!==(publicationId!==null)||(row.state==='DUPLICATE')!==(duplicateId!==null)||row.expectedVersion!==1&&row.state==='NEEDS_INFO')return bad();
 return {expectedVersion:row.expectedVersion as number,state:row.state as CatalogCorrectionDecisionState,result:row.result.trim(),publicationId,duplicateId};
}
export function decodeAdminCatalogCorrection(value:unknown):AdminCatalogCorrection {
 const row=object(value,['receipt','supplement','targetFields','currentPublication','canDecide','decisions']),{receipt,supplement}=decodeCatalogCorrectionFollowup({receipt:row.receipt,supplement:row.supplement}),targetFields=decodeCatalogEditFields(row.targetFields),currentPublication=row.currentPublication===null?null:decodePublicCatalogEntry(row.currentPublication);
 if(typeof row.canDecide!=='boolean'||!Array.isArray(row.decisions)||row.decisions.length>2||targetFields.name!==receipt.targetName||currentPublication&&currentPublication.id!==receipt.entryId)return bad();
 const decisions=row.decisions.map((value,i)=>{const event=object(value,[...inputKeys,'id','decidedBy','createdAt']),input=decodeCatalogCorrectionDecisionInput(Object.fromEntries(inputKeys.map(key=>[key,event[key]])));
  if(input.expectedVersion!==i+1+(i>0&&supplement?1:0)||typeof event.decidedBy!=='string'||!/^[a-z0-9][a-z0-9_.-]{2,47}$/.test(event.decidedBy)||input.duplicateId===receipt.id)return bad();
  return {...input,id:decodeObjectId(event.id),decidedBy:event.decidedBy,createdAt:decodeUtcTimestamp(event.createdAt)};
 });
 const last=decisions.at(-1);
 if(supplement&&(!decisions[0]||supplement.createdAt<decisions[0].createdAt||decisions[1]&&supplement.createdAt>decisions[1].createdAt))return bad();
 if(receipt.version!==decisions.length+1+(supplement?1:0)||last&&(receipt.state!==last.state||receipt.result!==last.result)||!last&&receipt.state!=='SUBMITTED'||(decisions.length===2||supplement)&&decisions[0]?.state!=='NEEDS_INFO'||row.canDecide&&!['SUBMITTED','NEEDS_INFO'].includes(receipt.state))return bad();
 return {receipt,supplement,targetFields,currentPublication,canDecide:row.canDecide,decisions};
}
export function decodeAdminCatalogCorrectionPage(value:unknown):AdminCatalogCorrectionPage {
 object(value,['items','hasMore','nextCursor']);const page=decodeCursorPage(value,decodeAdminCatalogCorrection);
 if(page.items.length>20||page.items.some((item,i)=>i>0&&page.items[i-1]!.receipt.id>=item.receipt.id))bad();
 if(page.nextCursor&&(!/^[a-f0-9-]{36}\.[a-f0-9]{64}$/.test(page.nextCursor)||page.nextCursor.split('.')[0]!==page.items.at(-1)?.receipt.id))bad();
 return page;
}
