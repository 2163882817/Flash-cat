import {ContractValidationError,decodeCursorPage,decodeObjectId} from './core.ts';
import {decodePublicCatalogEntry} from './catalog-publications.ts';
import type {PublicCatalogEntry} from './catalog-publications.ts';
export interface PublicCatalogQuery {q:string;attribute:string;stage:''|'1'|'2'|'3';gameVersion:string;cursor?:string}
export interface PublicCatalogFacets {attributes:string[];stages:number[];gameVersions:string[]}
export interface PublicCatalogPage {items:PublicCatalogEntry[];hasMore:boolean;nextCursor:string|null;facets:PublicCatalogFacets}
const bad=():never=>{throw new ContractValidationError('public-catalog');};
function object(v:unknown,keys:string[],exact=false){if(!v||typeof v!=='object'||Array.isArray(v))return bad();const x=v as Record<string,unknown>;if(Object.keys(x).some(k=>!keys.includes(k))||exact&&Object.keys(x).length!==keys.length)bad();return x;}
function text(v:unknown,max:number){if(typeof v!=='string'||[...v].length>max||/[\x00-\x1f\x7f]/.test(v))return bad();return v.trim();}
export function decodePublicCatalogQuery(v:unknown):PublicCatalogQuery {const x=object(v,['q','attribute','stage','gameVersion','cursor']);const stage=x.stage??'';if(!['','1','2','3'].includes(String(stage))||typeof stage!=='string')bad();let cursor:string|undefined;if(x.cursor!==undefined){cursor=text(x.cursor,180);if(!/^[a-f0-9-]{36}\.[a-f0-9]{64}$/.test(cursor))bad();decodeObjectId(cursor.split('.')[0]);}return {q:text(x.q??'',80),attribute:text(x.attribute??'',100),stage:stage as PublicCatalogQuery['stage'],gameVersion:text(x.gameVersion??'',100),...cursor?{cursor}:{}};}
export function decodePublicCatalogPage(v:unknown):PublicCatalogPage {const x=object(v,['items','hasMore','nextCursor','facets'],true),page=decodeCursorPage(v,decodePublicCatalogEntry),f=object(x.facets,['attributes','stages','gameVersions'],true);
 const strings=(v:unknown)=>{if(!Array.isArray(v)||v.length>100) return bad();const values=v.map(x=>text(x,100));if(values.some(x=>!x)||new Set(values).size!==values.length)bad();return values;};
 if(!Array.isArray(f.stages)||f.stages.length>3||f.stages.some(n=>typeof n!=='number'||![1,2,3].includes(n))||new Set(f.stages).size!==f.stages.length)bad();
 if(page.items.length>20||page.items.some((row,i)=>i>0&&page.items[i-1]!.id>=row.id))bad();
 if(page.nextCursor){decodePublicCatalogQuery({cursor:page.nextCursor});if(page.nextCursor.split('.')[0]!==page.items.at(-1)?.id)bad();}
 return {...page,facets:{attributes:strings(f.attributes),stages:f.stages as number[],gameVersions:strings(f.gameVersions)}};
}
