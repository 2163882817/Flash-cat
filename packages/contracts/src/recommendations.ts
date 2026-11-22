import {ContractValidationError,decodeObjectId,decodeUtcTimestamp} from './core.ts';
export interface RecommendationWeights {completeness:number;featured:number;decayPerDay:number}
export interface FeaturedPost {id:string;revision:number}
export interface RecommendationConfig {revision:number;weights:RecommendationWeights;featured:FeaturedPost[];reason:string;updatedAt:string;editor:string|null}
export interface RecommendationSettings {current:RecommendationConfig;history:RecommendationConfig[]}
const fail=(field:string):never=>{throw new ContractValidationError(field);};
const object=(x:unknown)=>{if(!x||typeof x!=='object'||Array.isArray(x))return fail('recommendation');return x as Record<string,unknown>;};
const integer=(x:unknown,min:number,max:number)=>{if(typeof x!=='number'||!Number.isSafeInteger(x)||x<min||x>max)return fail('weight');return x;};
function values(value:unknown){
 const x=object(value),w=object(x.weights);if(Object.keys(w).length!==3||Object.keys(w).some(k=>!['completeness','featured','decayPerDay'].includes(k)))return fail('weights');
 const weights={completeness:integer(w.completeness,0,100),featured:integer(w.featured,0,1000),decayPerDay:integer(w.decayPerDay,1,100)};
 if(!Array.isArray(x.featured)||x.featured.length>30)return fail('featured');
 const featured=x.featured.map(value=>{const f=object(value);if(Object.keys(f).length!==2||!Object.hasOwn(f,'id')||!Object.hasOwn(f,'revision'))return fail('featured');return {id:decodeObjectId(f.id),revision:integer(f.revision,1,2147483647)};});
 if(new Set(featured.map(f=>f.id)).size!==featured.length)return fail('featured');
 if(typeof x.reason!=='string'||/[\u0000-\u001f\u007f\uD800-\uDFFF]/u.test(x.reason)||![...x.reason.trim()].length||[...x.reason.trim()].length>200)return fail('reason');
 return {weights,featured,reason:x.reason.trim()};
}
export function decodeRecommendationWrite(value:unknown){const x=object(value);if(Object.keys(x).length!==4||Object.keys(x).some(k=>!['expectedRevision','weights','featured','reason'].includes(k)))return fail('recommendationWrite');return {expectedRevision:integer(x.expectedRevision,1,2147483646),...values(x)};}
export function decodeRecommendationConfig(value:unknown):RecommendationConfig {const x=object(value);if(x.editor!==null&&(typeof x.editor!=='string'||!/^[a-z0-9][a-z0-9_.-]{2,47}$/.test(x.editor)))return fail('editor');return {revision:integer(x.revision,1,2147483647),...values(x),updatedAt:decodeUtcTimestamp(x.updatedAt),editor:x.editor as string|null};}
export function decodeRecommendationSettings(value:unknown):RecommendationSettings {const x=object(value);if(!Array.isArray(x.history)||x.history.length>10)return fail('history');return {current:decodeRecommendationConfig(x.current),history:x.history.map(decodeRecommendationConfig)};}
