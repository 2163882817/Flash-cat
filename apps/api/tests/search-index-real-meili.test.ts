import {afterAll,beforeAll,describe,expect,it} from 'vitest';
import {randomBytes,randomUUID} from 'node:crypto';
import {createSearchFixture} from './fixtures/public-search.js';
import {PublicQuestionService} from '../src/questions/public-question.service.js';
import {PublicCatalogService} from '../src/catalog/public-catalog.js';
import {PublicSearchService} from '../src/search/public-search.js';
import {MeiliSearchSource} from '../src/search/search-source.js';

const enabled=process.env.LUMI_ISOLATED_MEILI==='1';
let fixture:Awaited<ReturnType<typeof createSearchFixture>>;
let writer:{initialize():Promise<unknown>;upsert(kind:string,document:unknown):Promise<number>;wait(kind:string,uid:number):Promise<void>};
let consume:(db:typeof fixture.db,sink:typeof writer)=>Promise<boolean>;
let projection:(db:typeof fixture.db,kind:string,id:string)=>Promise<{generation:number;document:Record<string,unknown>|null}>;
let source:MeiliSearchSource,service:PublicSearchService;

beforeAll(async()=>{
 if(!enabled)return;
 const raw=process.env.LUMI_TEST_MEILI_URL,key=process.env.LUMI_TEST_MEILI_KEY;
 if(!raw||!key)throw Error('isolated Meilisearch configuration missing');
 const address=new URL(raw);if(address.protocol!=='http:'||address.hostname!=='127.0.0.1'||!address.port||address.pathname!=='/'||address.username||address.password||address.search||address.hash)throw Error('isolated loopback only');
 const suffix=randomUUID().replaceAll('-','');const config={url:address.origin,key,postsIndex:'test_posts_'+suffix,catalogIndex:'test_catalog_'+suffix};
 const writerPath='../../worker/src/search-writer.mjs',indexerPath='../../worker/src/search-indexer.mjs',projectionPath='../../worker/src/search-projection.mjs';
 writer=new (await import(writerPath)).MeiliSearchWriter(config);consume=(await import(indexerPath)).consumeSearchIndex;projection=(await import(projectionPath)).readSearchProjection;
 fixture=await createSearchFixture();source=new MeiliSearchSource(config);const signingKey=randomBytes(32);
 service=new PublicSearchService(fixture.db,new PublicQuestionService(fixture.db,signingKey,'isolated-real-posts'),new PublicCatalogService(fixture.db,signingKey,'isolated-real-catalog'),signingKey,'isolated-real',source);
 await writer.initialize();
},120000);
afterAll(async()=>{await fixture?.close();});

async function drain(){
 const until=Date.now()+45000;
 while(Date.now()<until){
  await fixture.db.query("UPDATE search_index_objects SET next_attempt_at=clock_timestamp() WHERE generation>applied_generation OR pending_task_uid IS NOT NULL OR last_completed_at<clock_timestamp()-interval '1 minute'",[]);
  await consume(fixture.db,writer);
  const pending=await fixture.db.query("SELECT count(*)::int AS n FROM search_index_objects WHERE generation>applied_generation OR pending_task_uid IS NOT NULL OR last_completed_at IS NULL OR last_completed_at<clock_timestamp()-interval '1 minute'",[]);
  if((pending.rows[0] as {n:number}).n===0)return;
  await new Promise(resolve=>setTimeout(resolve,25));
 }
 throw Error('isolated indexing did not drain within 45 seconds');
}

describe.skipIf(!enabled)('isolated real Meilisearch indexing and visibility',()=>{
 it('initializes, indexes both public types, filters hidden and stale generations, and reconciles a late write',async()=>{
  const post=await fixture.post('zebrapostisolated'),entry=fixture.catalogIds[0]!;
  const first=await fixture.publishCatalog(entry,1,null,'zebracatalogold');await drain();
  const initialPost=await service.search({q:'zebrapostisolated',type:'posts'}),initialCatalog=await service.search({q:'zebracatalogold',type:'catalog'});
  expect(initialPost.mode).toBe('indexed');expect(initialPost.items.map(item=>item.id)).toContain(post);
  expect(initialCatalog.mode).toBe('indexed');expect(initialCatalog.items.map(item=>item.id)).toContain(entry);
  const oldProjection=await projection(fixture.db,'catalog',entry);expect(oldProjection.document).not.toBeNull();
  await fixture.db.query("UPDATE posts SET status='HIDDEN' WHERE id=$1",[post]);
  expect((await source.search('posts','zebrapostisolated',0,50,new AbortController().signal)).map(hit=>hit.id)).toContain(post);
  expect((await service.search({q:'zebrapostisolated',type:'posts'})).items.map(item=>item.id)).not.toContain(post);
  const second=await fixture.publishCatalog(entry,2,first,'zebracatalognew');await drain();
  expect((await source.search('posts','zebrapostisolated',0,50,new AbortController().signal)).map(hit=>hit.id)).not.toContain(post);
  expect((await service.search({q:'zebracatalognew',type:'catalog'})).items).toContainEqual(expect.objectContaining({id:entry,title:'zebracatalognew'}));
  expect((await projection(fixture.db,'catalog',entry)).document).toMatchObject({revision:second});
  const delayed=await writer.upsert('catalog',oldProjection.document);await writer.wait('catalog',delayed);
  expect((await source.search('catalog','zebracatalogold',0,50,new AbortController().signal)).map(hit=>hit.id)).toContain(entry);
  const stale=await service.search({q:'zebracatalogold',type:'catalog'});expect(stale.mode).toBe('indexed');expect(stale.items).toEqual([]);
  expect((await service.search({q:'zebracatalognew',type:'catalog'})).items.map(item=>item.id)).toContain(entry);
  await fixture.db.query("UPDATE search_index_objects SET last_completed_at=clock_timestamp()-interval '2 minutes',next_attempt_at=clock_timestamp() WHERE kind='catalog' AND target_id=$1",[entry]);await drain();
  expect((await source.search('catalog','zebracatalogold',0,50,new AbortController().signal)).map(hit=>hit.id)).not.toContain(entry);
  expect((await service.search({q:'zebracatalognew',type:'catalog'})).items.map(item=>item.id)).toContain(entry);
 },120000);
});
