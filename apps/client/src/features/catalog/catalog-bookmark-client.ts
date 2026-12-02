import {decodeCatalogBookmarkInput,decodeCatalogBookmarkState,decodeCatalogBookmarkPage,decodeIdempotencyKey} from '@lumi/contracts';
import type {CatalogBookmarkInput} from '@lumi/contracts';
import {authenticatedWrite,AuthError,withAuthLock} from '../auth/auth-client';

export class CatalogBookmarkError extends Error {
 constructor(readonly status:number){super(status===401?'登录已失效，请重新登录。':status===412?'登录账号已变化，请重新确认身份。':status===409?'收藏状态已变化，请重新核对。':status===404?'这份资料目前不能收藏；已有收藏可从本人清单移除。':status===403?'页面验证未通过，请重新核对后重试。':status===429?'收藏操作较频繁，请稍后原样重试。':status===400?'收藏请求需要重新核对。':'收藏结果尚未确认，请原样重试或重新核对。');}
}
async function bounded<T>(signal:AbortSignal|undefined,run:(signal:AbortSignal)=>Promise<T>):Promise<T>{
 const controller=new AbortController();let rejectAbort!:(error:CatalogBookmarkError)=>void;
 const cancelled=new Promise<never>((_,reject)=>{rejectAbort=reject;});
 const abort=()=>{controller.abort();rejectAbort(new CatalogBookmarkError(0));};
 signal?.addEventListener('abort',abort,{once:true});if(signal?.aborted)abort();const timer=setTimeout(abort,10000);
 try{return await Promise.race([run(controller.signal),cancelled]);}
 catch(e){throw e instanceof CatalogBookmarkError?e:new CatalogBookmarkError(e instanceof AuthError?e.status:0);}
 finally{clearTimeout(timer);signal?.removeEventListener('abort',abort);}
}
function read<T>(owner:string,path:string,decode:(value:unknown)=>T,signal?:AbortSignal){return bounded(signal,s=>withAuthLock(async()=>{
 if(s.aborted)throw new CatalogBookmarkError(0);
 const response=await fetch('/api/v1/me/'+path,{cache:'no-store',credentials:'include',headers:{'X-Expected-Account':owner},signal:s});
 if(!response.ok)throw new CatalogBookmarkError(response.status);return decode((await response.json()).data);
}));}
export async function readCatalogBookmark(owner:string,id:string,signal?:AbortSignal){
 const state=await read(owner,'catalog/'+encodeURIComponent(id)+'/bookmark',decodeCatalogBookmarkState,signal);if(state.entryId!==id)throw new CatalogBookmarkError(0);return state;
}
export const readCatalogBookmarks=(owner:string,cursor?:string,signal?:AbortSignal)=>read(owner,'catalog-bookmarks'+(cursor?'?cursor='+encodeURIComponent(cursor):''),decodeCatalogBookmarkPage,signal);
export const changeCatalogBookmark=(owner:string,id:string,body:CatalogBookmarkInput,key:string,signal?:AbortSignal)=>bounded(signal,async s=>{
 let input:CatalogBookmarkInput;try{input=decodeCatalogBookmarkInput(body);decodeIdempotencyKey(key);}catch{throw new CatalogBookmarkError(400);}
 const state=decodeCatalogBookmarkState(await authenticatedWrite('POST','me/catalog/'+encodeURIComponent(id)+'/bookmark',input,key,owner,undefined,{signal:s}));
 if(state.entryId!==id||state.version<input.expectedVersion)throw new CatalogBookmarkError(0);return state;
});
