import {ContractValidationError,decodeObjectId} from './core.ts';
export interface TaxonomyTerm {id:string;name:string;enabled:boolean;slug?:string}
export interface PostTaxonomyDictionary {boards:TaxonomyTerm[];tags:TaxonomyTerm[]}
export interface PostClassification {boardId?:string;tagIds?:string[];taxonomy?:{board?:TaxonomyTerm;tags:TaxonomyTerm[]}}
export const postTaxonomyLabel=(value:PostClassification)=>[...(value.taxonomy?.board?[value.taxonomy.board.name]:[]),...(value.taxonomy?.tags.map(tag=>tag.name)??[])].join(' · ');
const fail=():never=>{throw new ContractValidationError('postTaxonomy');};
const object=(value:unknown)=>{if(!value||typeof value!=='object'||Array.isArray(value))return fail();return value as Record<string,unknown>;};
export function decodePostTagIds(value:unknown):string[]{if(!Array.isArray(value)||value.length>5)return fail();const ids=value.map(decodeObjectId);if(new Set(ids).size!==ids.length)return fail();return ids.sort();}
export function decodeTaxonomyTerm(value:unknown):TaxonomyTerm {const x=object(value);if(typeof x.name!=='string'||![...x.name.trim()].length||[...x.name].length>30||/[\u0000-\u001f\u007f\uD800-\uDFFF]/u.test(x.name)||typeof x.enabled!=='boolean')return fail();if(x.slug!==undefined&&(typeof x.slug!=='string'||!/^[a-z0-9][a-z0-9-]{0,63}$/.test(x.slug)))return fail();return {id:decodeObjectId(x.id),name:x.name,enabled:x.enabled,...(x.slug===undefined?{}:{slug:x.slug as string})};}
export function decodePostTaxonomyDictionary(value:unknown):PostTaxonomyDictionary {const x=object(value);const terms=(v:unknown)=>{if(!Array.isArray(v)||v.length>200)return fail();const result=v.map(decodeTaxonomyTerm);if(new Set(result.map(t=>t.id)).size!==result.length)return fail();return result;};return {boards:terms(x.boards),tags:terms(x.tags)};}
export function decodePostClassification(value:unknown):PostClassification {
 const x=object(value),boardId=x.boardId===undefined?undefined:decodeObjectId(x.boardId),tagIds=x.tagIds===undefined?[]:decodePostTagIds(x.tagIds);
 let taxonomy:PostClassification['taxonomy'];
 if(x.taxonomy!==undefined){const t=object(x.taxonomy),board=t.board===undefined?undefined:decodeTaxonomyTerm(t.board);if(!Array.isArray(t.tags)||t.tags.length>5)return fail();const tags=t.tags.map(decodeTaxonomyTerm).sort((a,b)=>a.id.localeCompare(b.id));if(board?.id!==boardId||JSON.stringify(tags.map(t=>t.id))!==JSON.stringify(tagIds))return fail();taxonomy={...(board?{board}:{}),tags};}
 return {...(boardId?{boardId}:{}),...(tagIds.length?{tagIds}:{}),...(taxonomy?{taxonomy}:{})};
}
