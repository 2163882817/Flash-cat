import {decodeCatalogCorrectionInput,decodeCatalogCorrectionReceipt,decodeCatalogCorrectionPage} from '@lumi/contracts';
import type {CatalogCorrectionInput} from '@lumi/contracts';
import {decodeCatalogCorrectionFollowup,decodeCatalogCorrectionSupplementInput} from '@lumi/contracts';
import type {CatalogCorrectionSupplementInput} from '@lumi/contracts';
import {authenticatedWrite,AuthError,withAuthLock} from '../auth/auth-client';
export class CatalogCorrectionError extends Error {constructor(readonly status:number){super(status===401?'登录已失效，请重新登录。':status===412?'登录账号已变化，请重新确认身份。':status===403?'页面验证未通过，请重新核对后重试。':status===404?'资料或本人回执暂时不可用。':status===409?'资料发布版本或提交记录已变化，请先核对我的纠错或当前资料。':status===429?'本账号提交较频繁，请稍后原样重试。':status===400?'请检查字段、建议值、原因和 HTTPS 来源链接。':'请求结果尚未确认，请原样重试或核对我的资料纠错。');}}
async function bounded<T>(signal:AbortSignal|undefined,run:(s:AbortSignal)=>Promise<T>):Promise<T>{const controller=new AbortController();let rejectAbort!:(error:CatalogCorrectionError)=>void;const cancelled=new Promise<never>((_,reject)=>{rejectAbort=reject;});const abort=()=>{controller.abort();rejectAbort(new CatalogCorrectionError(0));};signal?.addEventListener('abort',abort,{once:true});if(signal?.aborted)abort();const timer=setTimeout(abort,10000);try{return await Promise.race([run(controller.signal),cancelled]);}catch(e){throw e instanceof CatalogCorrectionError?e:new CatalogCorrectionError(e instanceof AuthError?e.status:0);}finally{clearTimeout(timer);signal?.removeEventListener('abort',abort);}}
export async function submitCatalogCorrection(owner:string,body:CatalogCorrectionInput,key:string,signal?:AbortSignal){return bounded(signal,async s=>{let input:CatalogCorrectionInput;try{input=decodeCatalogCorrectionInput(body);}catch{throw new CatalogCorrectionError(400);}const receipt=decodeCatalogCorrectionReceipt(await authenticatedWrite('POST','catalog-corrections',input,key,owner,undefined,{signal:s}));for(const field of Object.keys(input) as (keyof CatalogCorrectionInput)[])if(receipt[field]!==input[field])throw new CatalogCorrectionError(0);return receipt;});}
async function read<T>(owner:string,path:string,decode:(v:unknown)=>T,signal?:AbortSignal){return bounded(signal,s=>withAuthLock(async()=>{if(s.aborted)throw new CatalogCorrectionError(0);const response=await fetch('/api/v1/me/catalog-corrections'+path,{cache:'no-store',credentials:'include',headers:{'X-Expected-Account':owner},signal:s});if(!response.ok)throw new CatalogCorrectionError(response.status);return decode((await response.json()).data);}));}
export const readCatalogCorrections=(owner:string,cursor?:string,signal?:AbortSignal)=>read(owner,cursor?'?cursor='+encodeURIComponent(cursor):'',decodeCatalogCorrectionPage,signal);
export async function readCatalogCorrection(owner:string,id:string,signal?:AbortSignal){const receipt=await read(owner,'/'+encodeURIComponent(id),decodeCatalogCorrectionReceipt,signal);if(receipt.id!==id)throw new CatalogCorrectionError(0);return receipt;}
export async function readCatalogCorrectionFollowup(owner:string,id:string,signal?:AbortSignal){
 const data=await read(owner,'/'+encodeURIComponent(id)+'/supplement',decodeCatalogCorrectionFollowup,signal);if(data.receipt.id!==id)throw new CatalogCorrectionError(0);return data;
}
export function submitCatalogCorrectionSupplement(owner:string,id:string,body:CatalogCorrectionSupplementInput,signal?:AbortSignal){return bounded(signal,async s=>{
 let input:CatalogCorrectionSupplementInput;try{input=decodeCatalogCorrectionSupplementInput(body);}catch{throw new CatalogCorrectionError(400);}
 const data=decodeCatalogCorrectionFollowup(await authenticatedWrite('POST','me/catalog-corrections/'+encodeURIComponent(id)+'/supplement',input,undefined,owner,undefined,{signal:s}));
 if(data.receipt.id!==id||!data.supplement||(Object.keys(input) as (keyof CatalogCorrectionSupplementInput)[]).some(key=>data.supplement![key]!==input[key]))throw new CatalogCorrectionError(0);
 return data;
});}
