import {ContractValidationError,decodeCursorPage,decodeObjectId} from './core.ts';
import {decodePublicCatalogEntry} from './catalog-publications.ts';
import type {PublicCatalogEntry} from './catalog-publications.ts';
export interface PublicCatalogHistory {entryId:string;currentPublicationId:string;items:PublicCatalogEntry[];hasMore:boolean;nextCursor:string|null}
export interface PublicCatalogRevision {entry:PublicCatalogEntry;currentPublicationId:string}
const bad=():never=>{throw new ContractValidationError('catalog-history');};
function object(v:unknown,keys:string[]){if(!v||typeof v!=='object'||Array.isArray(v))return bad();const x=v as Record<string,unknown>;if(Object.keys(x).length!==keys.length||Object.keys(x).some(k=>!keys.includes(k)))bad();return x;}
export function decodeCatalogHistoryCursor(v:unknown){if(typeof v!=='string'||v.length>160)return bad();const [head,version,signature,...rest]=v.split('.');if(rest.length||!version||!/^[1-9][0-9]{0,9}$/.test(version)||Number(version)>2147483646||!/^[a-f0-9]{64}$/.test(signature??''))bad();return {head:decodeObjectId(head),before:Number(version),signature:signature!};}
export function decodePublicCatalogHistory(v:unknown):PublicCatalogHistory {const x=object(v,['entryId','currentPublicationId','items','hasMore','nextCursor']),entryId=decodeObjectId(x.entryId),currentPublicationId=decodeObjectId(x.currentPublicationId),page=decodeCursorPage(v,decodePublicCatalogEntry);
 if(page.items.length>20||page.hasMore&&page.items.length===0||page.items.some((p,i)=>p.id!==entryId||i>0&&p.version>=page.items[i-1]!.version)||new Set(page.items.map(p=>p.publicationId)).size!==page.items.length)bad();
 if(page.nextCursor){const cursor=decodeCatalogHistoryCursor(page.nextCursor);if(cursor.head!==currentPublicationId||cursor.before!==page.items.at(-1)?.version)bad();}
 return {entryId,currentPublicationId,...page};
}
export function decodePublicCatalogRevision(v:unknown):PublicCatalogRevision {const x=object(v,['entry','currentPublicationId']);return {entry:decodePublicCatalogEntry(x.entry),currentPublicationId:decodeObjectId(x.currentPublicationId)};}
