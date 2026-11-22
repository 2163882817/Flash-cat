import {afterAll,beforeAll,describe,expect,it,vi} from 'vitest';
import {randomUUID} from 'node:crypto';
import {readFile,readdir} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {PGlite} from '@electric-sql/pglite';
import {createAuthDatabase} from '../src/identity/auth-database.js';

let db:Awaited<ReturnType<typeof createAuthDatabase>>;
type Database=Awaited<ReturnType<typeof createAuthDatabase>>;
let metrics:(database:Database)=>Promise<any>;
let consume:(database:Database,writer:any)=>Promise<boolean>;
let rebuild:(database:Database)=>Promise<{queued:number}>;
beforeAll(async()=>{
 db=await createAuthDatabase({driver:'pglite',environment:'test'});
 const monitorPath='../../worker/src/search-monitor.mjs',indexerPath='../../worker/src/search-indexer.mjs',projectionPath='../../worker/src/search-projection.mjs';
 metrics=(await import(monitorPath)).readSearchIndexMetrics;
 consume=(await import(indexerPath)).consumeSearchIndex;
 rebuild=(await import(projectionPath)).requestSearchRebuild;
},120000);
afterAll(async()=>{await db?.close();});

describe('search indexing monitoring',()=>{
 it('emits periodic aggregate metrics and stops reporting after close',async()=>{
  vi.useFakeTimers();
  try{
   const indexerPath='../../worker/src/search-indexer.mjs';const {startSearchIndexer}=await import(indexerPath);
   const empty={query:async()=>({rows:[]}),transaction:async(run:(tx:unknown)=>unknown)=>run({query:async()=>({rows:[]})})};
   const report=vi.fn();const running=startSearchIndexer(empty,{},report);
   await vi.advanceTimersByTimeAsync(0);expect(report).toHaveBeenCalledTimes(1);expect(report.mock.calls[0]![0]).toMatchObject({outcome:'metrics',status:'ok'});
   await vi.advanceTimersByTimeAsync(60000);expect(report).toHaveBeenCalledTimes(2);
   await running.close();await vi.advanceTimersByTimeAsync(120000);expect(report).toHaveBeenCalledTimes(2);
  }finally{vi.useRealTimers();}
 });
 it('initializes pre-existing backlog at migration time without claiming historical age',async()=>{
  const old=await PGlite.create();
  try{
   const root=new URL('../../../packages/database/prisma/migrations/',import.meta.url),target='20261116200000_search_index_monitor';
   const names=(await readdir(fileURLToPath(root),{withFileTypes:true})).filter(item=>item.isDirectory()&&item.name<target).map(item=>item.name).sort();
   for(const name of names)await old.exec(await readFile(new URL(name+'/migration.sql',root),'utf8'));
   const a=randomUUID(),b=randomUUID();
   await old.query("INSERT INTO search_index_objects(kind,target_id,generation,applied_generation) VALUES('posts',$1,2,1),('posts',$2,2,2)",[a,b]);
   await old.exec(await readFile(new URL(target+'/migration.sql',root),'utf8'));
   const result=await old.query<{target_id:string;pending_since:Date|null}>('SELECT target_id,pending_since FROM search_index_objects ORDER BY target_id');
   expect(result.rows.find(row=>row.target_id===a)?.pending_since).not.toBeNull();
   expect(result.rows.find(row=>row.target_id===b)?.pending_since).toBeNull();
  }finally{await old.close();}
 },120000);
 it('preserves oldest pending time across enqueues and rebuild, and clears it after acknowledgement',async()=>{
  const id=randomUUID();
  await db.query("SELECT lumi_enqueue_search('catalog',$1,0::smallint)",[id]);
  await db.query("UPDATE search_index_objects SET pending_since=clock_timestamp()-interval '2 minutes' WHERE target_id=$1",[id]);
  const get=async()=>((await db.query('SELECT pending_since FROM search_index_objects WHERE target_id=$1',[id])).rows[0] as {pending_since:Date|null}).pending_since;
  const before=String(await get());
  await db.query("SELECT lumi_enqueue_search('catalog',$1,0::smallint)",[id]);
  expect(String(await get())).toBe(before);
  await rebuild(db);expect(String(await get())).toBe(before);
  const writer={identity:'test',remove:async()=>1,upsert:async()=>1,task:async()=>'succeeded'};
  expect(await consume(db,writer)).toBe(true);
  expect(await consume(db,writer)).toBe(true);
  expect(await get()).toBeNull();
 });
 it('reports pending age, failure and remote state without leaking object identities',async()=>{
  const id=randomUUID();await db.query("SELECT lumi_enqueue_search('posts',$1,0::smallint)",[id]);
  await db.query("UPDATE search_index_objects SET pending_since=clock_timestamp()-interval '61 seconds',last_error='SEARCH_INDEX_RETRY',pending_task_uid=5,pending_generation=generation,pending_phase='DELETE',pending_sink='test',lease_token=$2,lease_until=clock_timestamp()+interval '30 seconds' WHERE target_id=$1",[id,randomUUID()]);
  let report=await metrics(db);expect(report.status).toBe('delayed');
  expect(report.kinds.find((row:any)=>row.kind==='posts')).toMatchObject({pending:1,retrying:1,remote_pending:1,leased:1});
  expect(JSON.stringify(report)).not.toContain(id);expect(JSON.stringify(report)).not.toContain('SEARCH_INDEX_RETRY');
  await db.query("UPDATE search_index_objects SET pending_since=clock_timestamp()-interval '601 seconds' WHERE target_id=$1",[id]);
  report=await metrics(db);expect(report.status).toBe('backlog');
  await db.query('UPDATE search_index_objects SET pending_since=clock_timestamp() WHERE target_id=$1',[id]);
  expect((await metrics(db)).status).toBe('retrying');
  await db.query('DELETE FROM search_index_objects WHERE target_id=$1',[id]);
  expect((await metrics(db)).status).toBe('ok');
 });
});
