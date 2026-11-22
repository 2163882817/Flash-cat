import {afterEach,beforeAll,describe,expect,it,vi} from 'vitest';
import {randomUUID} from 'node:crypto';

type Config={url:string;key:string;postsIndex:string;catalogIndex:string};
type Writer={identity:string;initialize():Promise<unknown>;upsert(kind:string,doc:unknown):Promise<number>;remove(kind:string,id:string,generation:number,inclusive:boolean):Promise<number>;task(kind:string,uid:number):Promise<string>};
let WriterClass:new(config:Config,request?:typeof fetch)=>Writer;
let readConfig:(env:NodeJS.ProcessEnv)=>Config|undefined;
const config:Config={url:'https://search.example.test',key:'write-key-isolated-only',postsIndex:'posts_1',catalogIndex:'catalog_1'};
beforeAll(async()=>{const modulePath='../../worker/src/search-writer.mjs';const module=await import(modulePath);WriterClass=module.MeiliSearchWriter;readConfig=module.readSearchWriterConfig;});
afterEach(()=>vi.useRealTimers());

describe('search index writer and configuration',()=>{
 it('requires explicit opt-in and a separate valid write credential',()=>{
  expect(readConfig({})).toBeUndefined();expect(readConfig({SEARCH_INDEXING_ENABLED:'false'})).toBeUndefined();
  expect(()=>readConfig({SEARCH_INDEXING_ENABLED:'true'})).toThrow();
  const env={SEARCH_INDEXING_ENABLED:'true',SEARCH_URL:config.url,SEARCH_API_KEY:'read-key-must-not-be-used',SEARCH_WRITE_API_KEY:config.key,SEARCH_POSTS_INDEX:config.postsIndex,SEARCH_CATALOG_INDEX:config.catalogIndex};
  expect(readConfig(env)).toEqual(config);
  expect(()=>readConfig({...env,SEARCH_WRITE_API_KEY:'short'})).toThrow();
  expect(()=>readConfig({...env,SEARCH_URL:'http://remote.example.test'})).toThrow();
 });
 it('submits generation-specific documents and confines removals to older or current generations',async()=>{
  const requests:{url:string;init:RequestInit}[]=[];
  const fetcher:typeof fetch=async(url,init)=>{requests.push({url:String(url),init:init!});return new Response(JSON.stringify({taskUid:requests.length}));};
  const writer=new WriterClass(config,fetcher),id=randomUUID(),document={documentId:`posts_${id}_7`,id,revision:2,generation:7,title:'公开标题'};
  expect(await writer.upsert('posts',document)).toBe(1);expect(await writer.remove('posts',id,7,false)).toBe(2);expect(await writer.remove('posts',id,7,true)).toBe(3);
  expect(requests[0]!.url).toBe(config.url+'/indexes/posts_1/documents?primaryKey=documentId');expect(JSON.parse(String(requests[0]!.init.body))).toEqual([document]);
  expect(JSON.parse(String(requests[1]!.init.body))).toEqual({filter:`id = "${id}" AND generation < 7`});
  expect(JSON.parse(String(requests[2]!.init.body))).toEqual({filter:`id = "${id}" AND generation <= 7`});
  expect(writer.identity).not.toContain(config.key);await expect(writer.remove('posts','not-an-id',7,true)).rejects.toThrow();
 });
 it('checks remote task ownership and maps task states without accepting another index',async()=>{
  const responses=[{uid:3,indexUid:'posts_1',status:'processing'},{uid:3,indexUid:'posts_1',status:'succeeded'},{uid:3,indexUid:'posts_1',status:'failed'},{uid:3,indexUid:'catalog_1',status:'succeeded'}];
  const writer=new WriterClass(config,async()=>new Response(JSON.stringify(responses.shift())));
  expect(await writer.task('posts',3)).toBe('pending');expect(await writer.task('posts',3)).toBe('succeeded');expect(await writer.task('posts',3)).toBe('failed');await expect(writer.task('posts',3)).rejects.toThrow();
  expect(await new WriterClass(config,async()=>new Response('',{status:404})).task('posts',3)).toBe('failed');
 });
 it('initializes missing indexes and settings using tasks for the correct indexes',async()=>{
  const seen:string[]=[];let uid=0;const tasks=new Map<number,string>(),created=new Set<string>();
  const fetcher:typeof fetch=async(raw,init)=>{
   const url=new URL(String(raw)),method=init?.method??'GET',path=url.pathname;seen.push(method+' '+path);
   if(path.startsWith('/tasks/')){const id=Number(path.split('/').at(-1));return new Response(JSON.stringify({uid:id,indexUid:tasks.get(id),status:'succeeded'}));}
   if(path==='/indexes'&&method==='POST'){const body=JSON.parse(String(init?.body));created.add(body.uid);tasks.set(++uid,body.uid);return new Response(JSON.stringify({taskUid:uid}));}
   const match=/^\/indexes\/([^/]+)(\/settings)?$/.exec(path);if(!match)throw Error('unexpected path');const index=match[1]!;
   if(method==='GET')return created.has(index)?new Response(JSON.stringify({uid:index,primaryKey:'documentId'})):new Response('',{status:404});
   if(method==='PATCH'){const body=JSON.parse(String(init?.body));expect(body.displayedAttributes).toEqual(['id','revision','generation']);expect(body.filterableAttributes).toEqual(expect.arrayContaining(['id','generation','version','gameplay']));tasks.set(++uid,index);return new Response(JSON.stringify({taskUid:uid}));}
   throw Error('unexpected method');
  };
  expect(await new WriterClass(config,fetcher).initialize()).toEqual({initialized:true});
  expect(seen).toContain('PATCH /indexes/posts_1/settings');expect(seen).toContain('PATCH /indexes/catalog_1/settings');
 });
 it('rejects an incompatible index key and oversized responses',async()=>{
  await expect(new WriterClass(config,async()=>new Response(JSON.stringify({primaryKey:'id'}))).initialize()).rejects.toThrow('SEARCH_INDEX_PRIMARY_KEY_MISMATCH');
  await expect(new WriterClass(config,async()=>new Response(JSON.stringify({taskUid:1,padding:'x'.repeat(65536)}))).upsert('posts',{})).rejects.toThrow('SEARCH_WRITER_RESPONSE_INVALID');
 });
 it('times out when the remote fetch ignores cancellation',async()=>{
  vi.useFakeTimers();const writer=new WriterClass(config,async()=>new Promise(()=>{}));
  const result=expect(writer.upsert('posts',{})).rejects.toThrow('SEARCH_WRITER_TIMEOUT');await vi.advanceTimersByTimeAsync(3001);await result;
 });
});
