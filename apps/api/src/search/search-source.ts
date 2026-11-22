import {createHash} from 'node:crypto';
import {decodeObjectId} from '@lumi/contracts';
import type {SearchKind,PublicSearchQuery} from '@lumi/contracts';
export interface SearchCandidate {id:string;revision:string;generation?:number}
export interface SearchSource {
 readonly identity:string;
 supports?(type:SearchKind):boolean;
 search(type:SearchKind,q:string,offset:number,limit:number,signal:AbortSignal,filters?:Pick<PublicSearchQuery,'version'|'gameplay'>):Promise<SearchCandidate[]>;
}
import type {MeiliSearchConfig} from '@lumi/server-domain/search-config';
export type {MeiliSearchConfig} from '@lumi/server-domain/search-config';
export {readSearchConfig} from '@lumi/server-domain/search-config';
export class MeiliSearchSource implements SearchSource {
 readonly identity:string;
 constructor(private readonly config:MeiliSearchConfig,private readonly request:typeof fetch=fetch){this.identity=createHash('sha256').update(JSON.stringify(['generation-v2',config.url,config.postsIndex,config.catalogIndex,...config.lineupsIndex?[config.lineupsIndex]:[]])).digest('hex');}
 supports(type:SearchKind){return type!=='lineups'||!!this.config.lineupsIndex;}
 async search(type:SearchKind,q:string,offset:number,limit:number,signal:AbortSignal,filters:Pick<PublicSearchQuery,'version'|'gameplay'>={}):Promise<SearchCandidate[]>{
  const filter=[...(filters.version?[`version = ${JSON.stringify(filters.version)}`]:[]),...(filters.gameplay?[`gameplay = ${JSON.stringify(filters.gameplay)}`]:[])];
  const index=type==='posts'?this.config.postsIndex:type==='catalog'?this.config.catalogIndex:this.config.lineupsIndex;
  if(!index)throw Error('SEARCH_SOURCE_UNAVAILABLE');
  const response=await this.request(this.config.url+'/indexes/'+encodeURIComponent(index)+'/search',{method:'POST',cache:'no-store',redirect:'error',headers:{Authorization:'Bearer '+this.config.key,'Content-Type':'application/json'},body:JSON.stringify({q,offset,limit,...filter.length?{filter}:{},attributesToRetrieve:['id','revision','generation']}),signal});
  if(!response.ok)throw Error('SEARCH_SOURCE_UNAVAILABLE');
  // Bound untrusted responses, including chunked ones. Never retain their titles or formatted snippets.
  const reader=response.body?.getReader();if(!reader)throw Error('SEARCH_SOURCE_INVALID');let size=0;const chunks:Uint8Array[]=[];
  try{while(true){const part=await reader.read();if(part.done)break;size+=part.value.byteLength;if(size>65536)throw Error('SEARCH_SOURCE_INVALID');chunks.push(part.value);}}finally{await reader.cancel().catch(()=>{});}
  const data=JSON.parse(Buffer.concat(chunks).toString('utf8')) as {hits?:unknown};if(!Array.isArray(data.hits)||data.hits.length>limit)throw Error('SEARCH_SOURCE_INVALID');
  return data.hits.map(value=>{if(!value||typeof value!=='object'||Array.isArray(value))throw Error('SEARCH_SOURCE_INVALID');const hit=value as Record<string,unknown>,id=decodeObjectId(hit.id);
   const revision=type!=='posts'?decodeObjectId(hit.revision):
    Number.isSafeInteger(hit.revision)&&Number(hit.revision)>0&&Number(hit.revision)<=2147483646?String(hit.revision):null;
   if(!revision||!Number.isSafeInteger(hit.generation)||Number(hit.generation)<1||Number(hit.generation)>2147483646)throw Error('SEARCH_SOURCE_INVALID');return {id,revision,generation:Number(hit.generation)};
  });
 }
}
