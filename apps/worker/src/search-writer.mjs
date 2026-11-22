import {readSearchConfig} from '@lumi/server-domain/search-config';
import {createHash} from 'node:crypto';

export function readSearchWriterConfig(env){
 if(env.SEARCH_INDEXING_ENABLED===undefined||env.SEARCH_INDEXING_ENABLED==='false')return undefined;
 if(env.SEARCH_INDEXING_ENABLED!=='true')throw Error('SEARCH_WRITER_CONFIGURATION_INVALID');
 const config=readSearchConfig({...env,SEARCH_API_KEY:env.SEARCH_WRITE_API_KEY});if(!config)throw Error('SEARCH_WRITER_CONFIGURATION_INVALID');
 if(env.SEARCH_SYNONYMS_JSON!==undefined){
  const raw=env.SEARCH_SYNONYMS_JSON;if(Buffer.byteLength(raw)>32768)throw Error('SEARCH_SYNONYMS_INVALID');
  let synonyms;try{synonyms=JSON.parse(raw);}catch{throw Error('SEARCH_SYNONYMS_INVALID');}
  const term=value=>typeof value==='string'&&value.trim()===value&&value.length>0&&value.length<=80&&!/[\x00-\x1f\x7f]/.test(value);
  if(!synonyms||Array.isArray(synonyms)||typeof synonyms!=='object'||Object.keys(synonyms).length>100||Object.entries(synonyms).some(([key,values])=>!term(key)||!Array.isArray(values)||values.length>20||values.some(value=>!term(value))))throw Error('SEARCH_SYNONYMS_INVALID');
  config.synonyms=synonyms;
 }
 return config;
}
export class MeiliSearchWriter {
 constructor(config,request=fetch){this.config=config;this.request=request;this.kinds=config.lineupsIndex?['posts','catalog','lineups']:['posts','catalog'];this.identity=createHash('sha256').update(JSON.stringify(['generation-v2',config.url,config.postsIndex,config.catalogIndex,...config.lineupsIndex?[config.lineupsIndex]:[]])).digest('hex');}
 index(kind){if(!this.kinds.includes(kind))throw Error('SEARCH_KIND_INVALID');return kind==='posts'?this.config.postsIndex:kind==='catalog'?this.config.catalogIndex:this.config.lineupsIndex;}
 async call(path,method='GET',body,allowMissing=false){
  const controller=new AbortController();let timer;
  const timeout=new Promise((_,reject)=>{timer=setTimeout(()=>{controller.abort();reject(Error('SEARCH_WRITER_TIMEOUT'));},3000);});
  try{return await Promise.race([(async()=>{
   const response=await this.request(this.config.url+path,{method,cache:'no-store',redirect:'error',headers:{Authorization:'Bearer '+this.config.key,'Content-Type':'application/json'},...(body===undefined?{}:{body:JSON.stringify(body)}),signal:controller.signal});
   if(allowMissing&&response.status===404){await response.body?.cancel();return null;}if(!response.ok){await response.body?.cancel();throw Error('SEARCH_WRITER_REQUEST_FAILED');}
   const reader=response.body?.getReader();if(!reader)throw Error('SEARCH_WRITER_RESPONSE_INVALID');let size=0;const chunks=[];
   try{while(true){const part=await reader.read();if(part.done)break;size+=part.value.byteLength;if(size>65536)throw Error('SEARCH_WRITER_RESPONSE_INVALID');chunks.push(part.value);}}finally{await reader.cancel().catch(()=>{});}
   return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  })(),timeout]);}finally{clearTimeout(timer);}
 }
 uid(response){if(!response||!Number.isSafeInteger(response.taskUid)||response.taskUid<0)throw Error('SEARCH_WRITER_TASK_INVALID');return response.taskUid;}
 async upsert(kind,document){return this.uid(await this.call('/indexes/'+this.index(kind)+'/documents?primaryKey=documentId','POST',[document]));}
 async remove(kind,id,generation,inclusive){
  if(!/^[a-f0-9-]{36}$/.test(id)||!Number.isSafeInteger(generation)||generation<1)throw Error('SEARCH_WRITER_TARGET_INVALID');
  return this.uid(await this.call('/indexes/'+this.index(kind)+'/documents/delete','POST',{filter:'id = "'+id+'" AND generation '+(inclusive?'<=':'<')+' '+generation}));
 }
 async task(kind,uid){
  if(!Number.isSafeInteger(uid)||uid<0)throw Error('SEARCH_WRITER_TASK_INVALID');const result=await this.call('/tasks/'+uid,'GET',undefined,true);
  if(!result)return 'failed';if(result.uid!==uid||result.indexUid!==this.index(kind)||!['enqueued','processing','succeeded','failed','canceled'].includes(result.status))throw Error('SEARCH_WRITER_TASK_INVALID');
  return result.status==='succeeded'?'succeeded':['failed','canceled'].includes(result.status)?'failed':'pending';
 }
 async wait(kind,uid){const until=Date.now()+30000;while(Date.now()<until){const state=await this.task(kind,uid);if(state==='succeeded')return;if(state==='failed')throw Error('SEARCH_INITIALIZATION_FAILED');await new Promise(resolve=>setTimeout(resolve,100));}throw Error('SEARCH_INITIALIZATION_TIMEOUT');}
 async initialize(){
  for(const kind of this.kinds){
   const index=this.index(kind);let current=await this.call('/indexes/'+index,'GET',undefined,true);
   if(!current){await this.wait(kind,this.uid(await this.call('/indexes','POST',{uid:index,primaryKey:'documentId'})));current=await this.call('/indexes/'+index);}
   if(current.primaryKey!=='documentId')throw Error('SEARCH_INDEX_PRIMARY_KEY_MISMATCH');
   const settings={searchableAttributes:['title','aliases','body','version','gameplay'],displayedAttributes:['id','revision','generation'],filterableAttributes:['id','generation','version','gameplay'],pagination:{maxTotalHits:1000}};
   if(this.config.synonyms!==undefined)settings.synonyms=this.config.synonyms;
   await this.wait(kind,this.uid(await this.call('/indexes/'+index+'/settings','PATCH',settings)));
  }
  return {initialized:true};
 }
}
