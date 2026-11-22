import {decodePublicSearchQuery,decodePublicSearchPage} from '@lumi/contracts';
import type {PublicSearchQuery} from '@lumi/contracts';
export class PublicSearchError extends Error {
 constructor(readonly status:number){super(status===409?'全文搜索暂不可用，请刷新结果以使用基础搜索。':status===400?'搜索条件或分页已变化，请从第一页重新搜索。':'暂时无法读取搜索结果，请稍后重试。');}
}
export async function readPublicSearch(query:PublicSearchQuery,signal?:AbortSignal){
 let input:PublicSearchQuery;try{input=decodePublicSearchQuery(query);}catch{throw new PublicSearchError(400);}
 const params=new URLSearchParams();for(const [key,value] of Object.entries(input))params.set(key,value);
 const controller=new AbortController();let rejectAbort!:(error:PublicSearchError)=>void;
 const cancelled=new Promise<never>((_,reject)=>{rejectAbort=reject;});const abort=()=>{controller.abort();rejectAbort(new PublicSearchError(0));};
 signal?.addEventListener('abort',abort,{once:true});if(signal?.aborted)abort();const timer=setTimeout(abort,10000);
 try{return await Promise.race([(async()=>{
  if(controller.signal.aborted)throw new PublicSearchError(0);
  const response=await fetch('/api/v1/search?'+params.toString(),{cache:'no-store',credentials:'omit',signal:controller.signal});
  if(!response.ok)throw new PublicSearchError(response.status);
  const page=decodePublicSearchPage((await response.json()).data);
  if(page.q!==input.q||page.type!==input.type||page.version!==input.version||page.gameplay!==input.gameplay||page.nextCursor&&page.nextCursor===input.cursor)throw new PublicSearchError(0);return page;
 })(),cancelled]);}catch(error){throw error instanceof PublicSearchError?error:new PublicSearchError(0);}finally{clearTimeout(timer);signal?.removeEventListener('abort',abort);}
}
