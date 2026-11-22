import {ContractValidationError,decodeCursorPage} from './core.ts';
import {decodeCatalogEditFields,decodeCatalogEditSubmission} from './catalog-edits.ts';
import type {CatalogEditFields,CatalogEditSubmission} from './catalog-edits.ts';
export type CatalogReviewEligibility='ELIGIBLE'|'CONTRIBUTOR'|'STALE_SOURCE'|'SUPERSEDED'|'DECIDED';
export interface CatalogReviewInput {expectedVersion:number;baseRevisionNo:number;action:'approve'|'reject';reason:string}
export interface CatalogReviewItem {submission:CatalogEditSubmission;baseline:CatalogEditFields;sourceUrl:string;eligibility:CatalogReviewEligibility}
export interface CatalogReviewPage {items:CatalogReviewItem[];hasMore:boolean;nextCursor:string|null}
const bad=():never=>{throw new ContractValidationError('catalog-review');};
function obj(v:unknown,keys:string[]){if(!v||typeof v!=='object'||Array.isArray(v))return bad();const x=v as Record<string,unknown>;if(Object.keys(x).length!==keys.length||Object.keys(x).some(k=>!keys.includes(k)))bad();return x;}
const positive=(v:unknown)=>{if(typeof v!=='number'||!Number.isSafeInteger(v)||v<1||v>2147483646)return bad();return v;};
export function decodeCatalogReviewInput(v:unknown):CatalogReviewInput {const x=obj(v,['expectedVersion','baseRevisionNo','action','reason']);if(!['approve','reject'].includes(String(x.action))||typeof x.reason!=='string'||[...x.reason].length>1000||!x.reason.trim()||/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(x.reason))bad();return {expectedVersion:positive(x.expectedVersion),baseRevisionNo:positive(x.baseRevisionNo),action:x.action as 'approve'|'reject',reason:(x.reason as string).trim()};}
export function decodeCatalogReviewItem(v:unknown):CatalogReviewItem {
 const x=obj(v,['submission','baseline','sourceUrl','eligibility']),submission=decodeCatalogEditSubmission(x.submission);
 if(!['ELIGIBLE','CONTRIBUTOR','STALE_SOURCE','SUPERSEDED','DECIDED'].includes(String(x.eligibility))||(x.eligibility==='DECIDED')!==(submission.review!==null))bad();
 if(x.eligibility==='ELIGIBLE'&&(!submission.baseIsCurrent||submission.version!==submission.currentVersion)||x.eligibility==='STALE_SOURCE'&&submission.baseIsCurrent||x.eligibility==='SUPERSEDED'&&submission.version===submission.currentVersion)bad();
 let source:URL;try{if(typeof x.sourceUrl!=='string'||x.sourceUrl.length>2048)bad();source=new URL(x.sourceUrl as string);}catch{return bad();}
 if(source.protocol!=='https:'||source.hostname!=='wiki.biligame.com'||!source.pathname.startsWith('/lumi/')||source.username||source.password||source.port||source.search||source.hash)bad();
 return {submission,baseline:decodeCatalogEditFields(x.baseline),sourceUrl:x.sourceUrl as string,eligibility:x.eligibility as CatalogReviewEligibility};
}
export function decodeCatalogReviewPage(v:unknown):CatalogReviewPage {obj(v,['items','hasMore','nextCursor']);const page=decodeCursorPage(v,decodeCatalogReviewItem);if(page.items.length>20||page.nextCursor&&page.nextCursor.length>180)bad();return page;}
