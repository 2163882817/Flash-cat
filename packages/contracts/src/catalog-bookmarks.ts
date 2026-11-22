import {ContractValidationError,decodeCursorPage,decodeObjectId,decodeUtcTimestamp} from './core.ts';
import {decodePublicCatalogEntry} from './catalog-publications.ts';
import type {PublicCatalogEntry} from './catalog-publications.ts';
export interface CatalogBookmarkInput {saved:boolean;expectedVersion:number}
export interface CatalogBookmarkState {entryId:string;saved:boolean;version:number;available:boolean}
export interface CatalogBookmarkItem {entryId:string;version:number;savedAt:string;entry:PublicCatalogEntry|null}
export interface CatalogBookmarkPage {items:CatalogBookmarkItem[];hasMore:boolean;nextCursor:string|null}
const bad=():never=>{throw new ContractValidationError('catalog-bookmark');};
function object(value:unknown,keys:string[]){if(!value||typeof value!=='object'||Array.isArray(value))return bad();const row=value as Record<string,unknown>;if(Object.keys(row).length!==keys.length||Object.keys(row).some(key=>!keys.includes(key)))bad();return row;}
function version(value:unknown,min:number,max=2147483646){if(typeof value!=='number'||!Number.isSafeInteger(value)||value<min||value>max)return bad();return value;}
export function decodeCatalogBookmarkInput(value:unknown):CatalogBookmarkInput {
 const row=object(value,['saved','expectedVersion']);if(typeof row.saved!=='boolean')return bad();return {saved:row.saved,expectedVersion:version(row.expectedVersion,0,2147483645)};
}
export function decodeCatalogBookmarkState(value:unknown):CatalogBookmarkState {
 const row=object(value,['entryId','saved','version','available']);
 if(typeof row.saved!=='boolean'||typeof row.available!=='boolean'||row.version===0&&(row.saved||!row.available))return bad();
 return {entryId:decodeObjectId(row.entryId),saved:row.saved,version:version(row.version,0),available:row.available};
}
export function decodeCatalogBookmarkItem(value:unknown):CatalogBookmarkItem {
 const row=object(value,['entryId','version','savedAt','entry']),entryId=decodeObjectId(row.entryId),entry=row.entry===null?null:decodePublicCatalogEntry(row.entry);
 if(entry&&entry.id!==entryId)return bad();return {entryId,version:version(row.version,1),savedAt:decodeUtcTimestamp(row.savedAt),entry};
}
export function decodeCatalogBookmarkPage(value:unknown):CatalogBookmarkPage {
 object(value,['items','hasMore','nextCursor']);const page=decodeCursorPage(value,decodeCatalogBookmarkItem);
 if(page.items.length>20||new Set(page.items.map(item=>item.entryId)).size!==page.items.length||page.hasMore&&page.items.length!==20)bad();
 if(page.nextCursor){const match=/^([1-9][0-9]{0,18})\.[a-f0-9]{64}$/.exec(page.nextCursor);if(!match||BigInt(match[1]!)>9223372036854775807n)bad();}
 return page;
}
