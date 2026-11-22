export interface Account {id:string;nickname:string}
export interface AuthConfiguration {enabled:boolean;channel:'smtp'|'isolated-test';development:boolean;csrfToken:string;policy:{userAgreementVersion:string;privacyPolicyVersion:string;userAgreementUrl:string;privacyPolicyUrl:string}}
export class AuthError extends Error {constructor(readonly status:number){super(status===401?'登录已失效，请重新登录。':status===429?'操作太频繁，请稍后再试。':status===503?'邮件服务暂时不可用，请稍后重新获取验证码。':status===403?'页面验证已过期，请刷新后重试。':status===422?'验证码无效、已过期或已使用；也请确认注册信息与协议。':status===404?'邮箱服务尚未启用，请检查本地 API 是否已启动。':status===400?'请检查邮箱、六位验证码和必填信息。':'暂时无法连接邮箱服务，请稍后重试。');}}
async function apiRequest<T>(path:string,init?:RequestInit):Promise<T>{
  let response:Response;try{response=await fetch('/api/v1/'+path,{...init,credentials:'include',cache:'no-store'});}catch{throw new AuthError(0);}
  if(!response.ok)throw new AuthError(response.status);
  try{const envelope=await response.json();if(!envelope||typeof envelope!=='object'||!('data' in envelope))throw Error();return envelope.data as T;}catch{throw new AuthError(0);}
}
const request=<T>(path:string,init?:RequestInit)=>apiRequest<T>('auth/'+path,init);
// Serialise reads/writes of the shared HttpOnly session and CSRF cookies.
// Web Locks also serialises different tabs; the local queue covers one page.
export const canRefreshAutomatically=()=>typeof navigator!=='undefined'&&typeof navigator.locks?.request==='function';
let authQueue:Promise<unknown>=Promise.resolve();
export function withAuthLock<T>(run:()=>Promise<T>):Promise<T>{
  const execute=async():Promise<T>=>canRefreshAutomatically()?await navigator.locks.request('lumi-auth-session-v1',run):await run();
  const pending=authQueue.then(execute,execute);
  authQueue=pending.catch(()=>{});
  return pending;
}
let configuration:Promise<AuthConfiguration>|undefined,validUntil=0;
function cachedConfiguration(){
  if(!configuration||Date.now()>validUntil){validUntil=Date.now()+30*60*1000;configuration=request<AuthConfiguration>('config',{signal:AbortSignal.timeout(3000)}).catch(error=>{configuration=undefined;throw error;});}
  return configuration;
}
export const getAuthConfiguration=(signal?:AbortSignal)=>withAuthLock(()=>{
  if(signal?.aborted)throw new AuthError(0);
  return cachedConfiguration();
});
export function authenticatedWrite<T>(method:'POST'|'PUT'|'DELETE',path:string,body:unknown,idempotencyKey?:string,expectedAccount?:string,ifMatch?:string,conditions?:{ifNoneMatch?:string;draft?:{id:string;revision:number};signal?:AbortSignal}):Promise<T>{
  return withAuthLock(async()=>{
    for(let attempt=0;;attempt++){
      if(conditions?.signal?.aborted)throw new AuthError(0);
      const config=await cachedConfiguration();
      if(conditions?.signal?.aborted)throw new AuthError(0);
      try{return await apiRequest<T>(path,{method,signal:conditions?.signal,headers:{'Content-Type':'application/json','X-CSRF-Token':config.csrfToken,...(idempotencyKey?{'Idempotency-Key':idempotencyKey}:{}),...(expectedAccount?{'X-Expected-Account':expectedAccount}:{}),...(ifMatch?{'If-Match':ifMatch}:{}),...(conditions?.ifNoneMatch?{'If-None-Match':conditions.ifNoneMatch}:{}),...(conditions?.draft?{'X-Draft-Id':conditions.draft.id,'X-Draft-Revision':String(conditions.draft.revision)}:{})},body:JSON.stringify(body)});}
      catch(error){
        if(error instanceof AuthError&&error.status===403){configuration=undefined;if(attempt===0)continue;}
        // Only a rejected CSRF check is safe to retry. Never retry uncertain rotations.
        throw error;
      }
    }
  });
}
export const authPost=<T>(path:string,body:unknown)=>authenticatedWrite<T>('POST','auth/'+path,body);
export const readAccount=()=>withAuthLock(()=>request<{user:Account|null}>('session'));
export interface RefreshedAccount {user:Account;expiresAt:string}
let refreshInFlight:Promise<RefreshedAccount>|undefined;
export function refreshAccount(){
  if(!refreshInFlight)refreshInFlight=authPost<RefreshedAccount>('refresh',{}).finally(()=>{refreshInFlight=undefined;});
  return refreshInFlight;
}
