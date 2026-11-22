import {ContractValidationError,decodeObjectId,decodeUtcTimestamp} from './core.ts';
export interface CatalogEditFields {name:string;attributes:string[];stage:number|null;category:string|null;acquisition:string|null;stats:{attack:number|null;defense:number|null;health:number|null;work:number|null};gameVersion:string|null}
export interface CatalogEditInput {expectedVersion:number;baseRevisionNo:number;fields:CatalogEditFields;reason:string;evidenceUrl:string}
export interface CatalogEditReviewDecision {id:string;action:'approve'|'reject';reason:string;reviewedBy:string;createdAt:string}
export interface CatalogEditSubmission {id:string;entryId:string;version:number;currentVersion:number;baseRevisionNo:number;baseIsCurrent:boolean;state:'PENDING_REVIEW'|'SUPERSEDED'|'APPROVED'|'REJECTED';review:CatalogEditReviewDecision|null;fields:CatalogEditFields;reason:string;evidenceUrl:string;submittedBy:string;createdAt:string}
export interface CatalogEditState {version:number;latest:CatalogEditSubmission|null}
const bad=():never=>{throw new ContractValidationError('catalog-edit');};
function object(v:unknown,keys:string[]){if(!v||typeof v!=='object'||Array.isArray(v))return bad();const x=v as Record<string,unknown>;if(Object.keys(x).length!==keys.length||Object.keys(x).some(k=>!keys.includes(k)))bad();return x;}
const int=(v:unknown,min=0,max=2147483646)=>{if(typeof v!=='number'||!Number.isSafeInteger(v)||v<min||v>max)return bad();return v;};
const text=(v:unknown,max:number,required=false)=>{if(typeof v!=='string'||[...v].length>max||/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(v))return bad();const s=v.trim();if(required&&!s)return bad();return s;};
const nullable=(v:unknown,max:number)=>v===null?null:text(v,max)||null;
const evidence=(v:unknown)=>{const s=text(v,2048,true);let u:URL;try{u=new URL(s);}catch{return bad();}if(u.protocol!=='https:'||u.username||u.password||u.port||!u.hostname||/[\s\x00-\x1f]/.test(s))bad();return s;};
export function decodeCatalogEditFields(v:unknown):CatalogEditFields{
 const x=object(v,['name','attributes','stage','category','acquisition','stats','gameVersion']);if(!Array.isArray(x.attributes)||x.attributes.length>17)bad();const attributes=(x.attributes as unknown[]).map(v=>text(v,100,true));if(new Set(attributes).size!==attributes.length)bad();
 const s=object(x.stats,['attack','defense','health','work']);const stat=(v:unknown)=>v===null?null:int(v,0,1000000000);
 return {name:text(x.name,200,true),attributes,stage:x.stage===null?null:int(x.stage,1,3),category:nullable(x.category,200),acquisition:nullable(x.acquisition,4000),stats:{attack:stat(s.attack),defense:stat(s.defense),health:stat(s.health),work:stat(s.work)},gameVersion:nullable(x.gameVersion,100)};
}
export function decodeCatalogEditInput(v:unknown):CatalogEditInput {const x=object(v,['expectedVersion','baseRevisionNo','fields','reason','evidenceUrl']);return {expectedVersion:int(x.expectedVersion),baseRevisionNo:int(x.baseRevisionNo,1),fields:decodeCatalogEditFields(x.fields),reason:text(x.reason,1000,true),evidenceUrl:evidence(x.evidenceUrl)};}
export function decodeCatalogEditSubmission(v:unknown):CatalogEditSubmission{
 const x=object(v,['id','entryId','version','currentVersion','baseRevisionNo','baseIsCurrent','state','fields','reason','evidenceUrl','submittedBy','createdAt','review']),version=int(x.version,1),currentVersion=int(x.currentVersion,version);const review=x.review===null?null:decodeCatalogEditReviewDecision(x.review);if(typeof x.baseIsCurrent!=='boolean'||x.state!==(review?(review.action==='approve'?'APPROVED':'REJECTED'):(version===currentVersion?'PENDING_REVIEW':'SUPERSEDED'))||typeof x.submittedBy!=='string'||!/^[a-z0-9][a-z0-9_.-]{2,47}$/.test(x.submittedBy))bad();
 return {id:decodeObjectId(x.id),entryId:decodeObjectId(x.entryId),version,currentVersion,baseRevisionNo:int(x.baseRevisionNo,1),baseIsCurrent:x.baseIsCurrent as boolean,state:x.state as CatalogEditSubmission['state'],review,fields:decodeCatalogEditFields(x.fields),reason:text(x.reason,1000,true),evidenceUrl:evidence(x.evidenceUrl),submittedBy:x.submittedBy as string,createdAt:decodeUtcTimestamp(x.createdAt)};
}
export function decodeCatalogEditState(v:unknown):CatalogEditState {const x=object(v,['version','latest']),version=int(x.version),latest=x.latest===null?null:decodeCatalogEditSubmission(x.latest);if((version===0)!==(latest===null)||latest&&(latest.version!==version||latest.currentVersion!==version))bad();return {version,latest};}

export function decodeCatalogEditReviewDecision(v:unknown):CatalogEditReviewDecision {const x=object(v,['id','action','reason','reviewedBy','createdAt']);if(!['approve','reject'].includes(String(x.action))||typeof x.reviewedBy!=='string'||!/^[a-z0-9][a-z0-9_.-]{2,47}$/.test(x.reviewedBy))bad();return {id:decodeObjectId(x.id),action:x.action as CatalogEditReviewDecision['action'],reason:text(x.reason,1000,true),reviewedBy:x.reviewedBy as string,createdAt:decodeUtcTimestamp(x.createdAt)};}
