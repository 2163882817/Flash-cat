import {decodePublicCatalogEntry,decodePublicCatalogPage,decodePublicCatalogQuery} from '@lumi/contracts';
import type {PublicCatalogQuery} from '@lumi/contracts';
import {decodeCatalogHistoryCursor,decodeObjectId,decodePublicCatalogHistory,decodePublicCatalogRevision} from '@lumi/contracts';
export class PublicCatalogError extends Error {constructor(readonly status:number){super(status===404?'这份资料尚未发布或链接已失效。':status===400?'筛选或分页条件已变化，请重新浏览。':'暂时无法读取已发布资料，请稍后重试。');}}
async function read<T>(path:string,decode:(v:unknown)=>T,signal?:AbortSignal):Promise<T>{
 const controller=new AbortController(),abort=()=>controller.abort();signal?.addEventListener('abort',abort,{once:true});if(signal?.aborted)controller.abort();const timer=setTimeout(abort,10000);
 try {const response=await fetch('/api/v1/catalog'+path,{headers:{Accept:'application/json'},cache:'no-store',credentials:'omit',signal:controller.signal});if(!response.ok)throw new PublicCatalogError(response.status);return decode((await response.json()).data);}
 catch(e){throw e instanceof PublicCatalogError?e:new PublicCatalogError(0);}
 finally{clearTimeout(timer);signal?.removeEventListener('abort',abort);}
}
export function readPublicCatalog(query:Partial<PublicCatalogQuery>={},signal?:AbortSignal){let input:PublicCatalogQuery;try{input=decodePublicCatalogQuery(query);}catch{throw new PublicCatalogError(400);}const params=new URLSearchParams();for(const [key,value] of Object.entries(input))if(value)params.set(key,value);return read(params.size?'?'+params.toString():'',decodePublicCatalogPage,signal);}
export async function readPublishedLumi(id:string,signal?:AbortSignal){if(!/^[a-z0-9][a-z0-9_-]{0,63}$/.test(id))throw new PublicCatalogError(404);const entry=await read('/'+encodeURIComponent(id),decodePublicCatalogEntry,signal);if(/^[a-f0-9-]{36}$/.test(id)&&entry.id!==id)throw new PublicCatalogError(0);return entry;}
export async function readCatalogHistory(id:string,cursor?:string,signal?:AbortSignal){
 if(!/^[a-z0-9][a-z0-9_-]{0,63}$/.test(id))throw new PublicCatalogError(404);let after:ReturnType<typeof decodeCatalogHistoryCursor>|undefined;try{if(cursor!==undefined)after=decodeCatalogHistoryCursor(cursor);}catch{throw new PublicCatalogError(400);}
 const page=await read('/'+encodeURIComponent(id)+'/revisions'+(cursor?'?cursor='+encodeURIComponent(cursor):''),decodePublicCatalogHistory,signal);
 if(/^[a-f0-9-]{36}$/.test(id)&&page.entryId!==id||!after&&page.items[0]?.publicationId!==page.currentPublicationId||after&&(page.currentPublicationId!==after.head||page.items.some(p=>p.version>=after.before)))throw new PublicCatalogError(0);return page;
}
export async function readCatalogRevision(id:string,publicationId:string,signal?:AbortSignal){
 if(!/^[a-z0-9][a-z0-9_-]{0,63}$/.test(id))throw new PublicCatalogError(404);try{decodeObjectId(publicationId);}catch{throw new PublicCatalogError(404);}
 const revision=await read('/'+encodeURIComponent(id)+'/revisions/'+encodeURIComponent(publicationId),decodePublicCatalogRevision,signal);
 if(revision.entry.publicationId!==publicationId||/^[a-f0-9-]{36}$/.test(id)&&revision.entry.id!==id)throw new PublicCatalogError(0);return revision;
}
