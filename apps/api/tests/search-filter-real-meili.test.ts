import {afterAll,beforeAll,describe,expect,it} from 'vitest';
import {randomUUID} from 'node:crypto';
import {MeiliSearchSource} from '../src/search/search-source.js';

const enabled=process.env.LUMI_ISOLATED_MEILI==='1';
let writer:{initialize():Promise<unknown>;upsert(kind:string,document:unknown):Promise<number>;wait(kind:string,uid:number):Promise<void>};
let source:MeiliSearchSource;
beforeAll(async()=>{
 if(!enabled)return;
 const raw=process.env.LUMI_TEST_MEILI_URL,key=process.env.LUMI_TEST_MEILI_KEY;if(!raw||!key)throw Error('isolated Meilisearch configuration missing');
 const address=new URL(raw);if(address.protocol!=='http:'||address.hostname!=='127.0.0.1'||!address.port||address.pathname!=='/'||address.username||address.password||address.search||address.hash)throw Error('isolated loopback only');
 const suffix=randomUUID().replaceAll('-',''),config={url:address.origin,key,postsIndex:'test_filter_posts_'+suffix,catalogIndex:'test_filter_catalog_'+suffix};
 const path='../../worker/src/search-writer.mjs';writer=new (await import(path)).MeiliSearchWriter(config);source=new MeiliSearchSource(config);await writer.initialize();
},120000);
afterAll(()=>{});
describe.skipIf(!enabled)('isolated real Meilisearch filter literals',()=>{
 it('查找引号、反斜杠和伪造OR作为字面量，且命中精确内容',async()=>{
  const values=['endslash\\','double\\\\slash','quote"value','backslash\\"quote','v1" OR version = "other','other'];
  const ids=values.map(()=>randomUUID());
  for(const [i,version] of values.entries()){
   const uid=await writer.upsert('posts',{documentId:'posts_'+ids[i]+'_1',id:ids[i],revision:1,generation:1,title:'filtertestliteral',body:'测试',version,gameplay:version});await writer.wait('posts',uid);
  }
  for(const [i,version] of values.entries()){
   const result=await source.search('posts','filtertestliteral',0,50,new AbortController().signal,{version,gameplay:version});
   expect(result.map(row=>row.id),JSON.stringify(version)).toEqual([ids[i]]);
  }
 },120000);
});
