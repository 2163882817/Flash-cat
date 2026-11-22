import {describe,expect,it} from 'vitest';

const modulePath='../../worker/src/search-writer.mjs';
const env={SEARCH_INDEXING_ENABLED:'true',SEARCH_URL:'https://example.test',SEARCH_WRITE_API_KEY:'isolated-write-key-123',SEARCH_POSTS_INDEX:'posts',SEARCH_CATALOG_INDEX:'catalog'};

describe('search synonyms configuration',()=>{
 it('accepts explicit bounded mappings and rejects malformed or excessive input',async()=>{
  const {readSearchWriterConfig}=await import(modulePath);
  expect(readSearchWriterConfig({...env,SEARCH_SYNONYMS_JSON:'{"露米":["lumi"]}'})?.synonyms).toEqual({'露米':['lumi']});
  for(const value of ['{','[]','null','{"a":"b"}','{" a":["b"]}','{"a":[""]}',JSON.stringify({'a':['x'.repeat(81)]}),JSON.stringify({'a':Array(21).fill('b')}),JSON.stringify(Object.fromEntries(Array.from({length:101},(_,i)=>['term'+i,['x']]))),' '.repeat(32769)]){
   expect(()=>readSearchWriterConfig({...env,SEARCH_SYNONYMS_JSON:value})).toThrow('SEARCH_SYNONYMS_INVALID');
  }
 });
 it('applies the explicit mapping to both indexes, preserves unset and permits explicit clearing',async()=>{
  const {readSearchWriterConfig,MeiliSearchWriter}=await import(modulePath);
  for(const [input,expected] of [[undefined,undefined],['{}',{}],['{"a":["b"]}',{a:['b']}]] as const){
   const config=readSearchWriterConfig({...env,...(input===undefined?{}:{SEARCH_SYNONYMS_JSON:input})})!;
   const settings:Record<string,unknown>[]=[];let uid=0;const tasks=new Map<number,string>();
   const fetcher:typeof fetch=async(raw,init)=>{
    const url=new URL(String(raw));
    if(url.pathname.startsWith('/tasks/')){const id=Number(url.pathname.split('/').at(-1));return new Response(JSON.stringify({uid:id,indexUid:tasks.get(id),status:'succeeded'}));}
    const index=url.pathname.split('/')[2]!;
    if(init?.method==='PATCH'){settings.push(JSON.parse(String(init.body)));tasks.set(++uid,index);return new Response(JSON.stringify({taskUid:uid}));}
    return new Response(JSON.stringify({primaryKey:'documentId'}));
   };
   await new MeiliSearchWriter(config,fetcher).initialize();
   expect(settings).toHaveLength(2);
   for(const item of settings){if(expected===undefined)expect(item).not.toHaveProperty('synonyms');else expect(item.synonyms).toEqual(expected);}
  }
 });
});
