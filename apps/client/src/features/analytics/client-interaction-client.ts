import {decodeClientInteractionInput,decodeClientInteractionReceipt} from '@lumi/contracts';
import type {ClientInteractionInput} from '@lumi/contracts';
import {getAuthConfiguration,AuthError} from '../auth/auth-client';
export class ClientInteractionError extends Error {constructor(readonly status:number){super('交互记录未完成');}}
// Telemetry transport does not hold the shared account write lock or update account UI.
export async function sendClientInteraction(value:ClientInteractionInput,owner:string,signal?:AbortSignal){
 const input=decodeClientInteractionInput(value);if(signal?.aborted)throw new ClientInteractionError(0);
 let config:Awaited<ReturnType<typeof getAuthConfiguration>>;try{config=await getAuthConfiguration(signal);}catch(e){throw new ClientInteractionError(e instanceof AuthError?e.status:0);}
 if(!config.enabled||signal?.aborted)throw new ClientInteractionError(0);
 for(let attempt=0;attempt<2;attempt++){
  try{
   const timeout=AbortSignal.timeout(3000),response=await fetch('/api/v1/me/client-interactions',{method:'POST',credentials:'include',cache:'no-store',headers:{'Content-Type':'application/json','X-CSRF-Token':config.csrfToken,'X-Expected-Account':owner},body:JSON.stringify(input),signal:signal?AbortSignal.any([signal,timeout]):timeout});
   if(!response.ok)throw new ClientInteractionError(response.status);
   const receipt=decodeClientInteractionReceipt((await response.json()).data);if(receipt.eventId!==input.eventId)throw new ClientInteractionError(0);return receipt;
  }catch(e){const error=e instanceof ClientInteractionError?e:new ClientInteractionError(0);if(signal?.aborted||attempt===1||(error.status!==0&&error.status<500))throw error;}
 }
 throw new ClientInteractionError(0);
}
