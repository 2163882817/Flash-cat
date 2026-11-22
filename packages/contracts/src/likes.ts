import {ContractValidationError,decodeObjectId} from './core.ts';
const fail=():never=>{throw new ContractValidationError('likes');};
const obj=(v:unknown)=>{if(!v||typeof v!=='object'||Array.isArray(v))return fail();return v as Record<string,unknown>;};
export function decodeLikeInput(v:unknown){const x=obj(v);if(Object.keys(x).some(k=>!['liked','expectedVersion'].includes(k))||typeof x.liked!=='boolean'||!Number.isSafeInteger(x.expectedVersion)||Number(x.expectedVersion)<0||Number(x.expectedVersion)>2147483645)return fail();return {liked:x.liked,expectedVersion:Number(x.expectedVersion)};}
export function decodePostLikes(v:unknown){const x=obj(v);if(!Number.isSafeInteger(x.count)||Number(x.count)<0||!Number.isSafeInteger(x.version)||Number(x.version)<0||Number(x.version)>2147483646||typeof x.liked!=='boolean'||typeof x.canLike!=='boolean')return fail();return {postId:decodeObjectId(x.postId),count:Number(x.count),version:Number(x.version),liked:x.liked,canLike:x.canLike};}
