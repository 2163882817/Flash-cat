import {afterAll,beforeAll,beforeEach,describe,expect,it} from 'vitest';
import {createSearchFixture} from './fixtures/public-search.js';

let fixture:Awaited<ReturnType<typeof createSearchFixture>>;
let consume:(db:typeof fixture.db,writer:FakeWriter)=>Promise<boolean>;
type SearchDoc={id:string;generation:number;documentId:string;revision:string|number;title:string};
type Task={kind:string;op:'upsert'|'remove';id:string;generation:number;inclusive?:boolean;doc?:SearchDoc;status:'pending'|'succeeded'|'failed';applied:boolean};
class FakeWriter {
 readonly tasks=new Map<number,Task>();readonly docs=new Map<string,SearchDoc>();readonly calls:string[]=[];next=1;failWrite=false;autoComplete=true;
 constructor(readonly identity='sink-a'){}
 async upsert(kind:string,document:SearchDoc){this.calls.push('upsert');if(this.failWrite)throw Error('isolated remote failed with sensitive body');const uid=this.next++;this.tasks.set(uid,{kind,op:'upsert',id:document.id,generation:document.generation,doc:document,status:this.autoComplete?'succeeded':'pending',applied:false});return uid;}
 async remove(kind:string,id:string,generation:number,inclusive:boolean){this.calls.push('remove');const uid=this.next++;this.tasks.set(uid,{kind,op:'remove',id,generation,inclusive,status:this.autoComplete?'succeeded':'pending',applied:false});return uid;}
 async task(_kind:string,uid:number){this.calls.push('task');const task=this.tasks.get(uid);if(!task)throw Error('unknown task');if(task.status==='succeeded')this.apply(uid);return task.status;}
 apply(uid:number){const task=this.tasks.get(uid)!;if(task.applied)return;task.applied=true;if(task.op==='upsert'){this.docs.set(task.doc!.documentId,task.doc!);return;}for(const [key,doc] of this.docs)if(doc.id===task.id&&(task.inclusive?doc.generation<=task.generation:doc.generation<task.generation))this.docs.delete(key);}
}
beforeAll(async()=>{
 const modulePath='../../worker/src/search-indexer.mjs';consume=(await import(modulePath)).consumeSearchIndex;
 fixture=await createSearchFixture();
},120000);
beforeEach(async()=>{await fixture.db.query("UPDATE search_index_objects SET applied_generation=generation,priority=0,last_completed_at=clock_timestamp(),next_attempt_at=clock_timestamp()+interval '1 day',lease_token=NULL,lease_until=NULL,pending_task_uid=NULL,pending_generation=NULL,pending_phase=NULL,pending_sink=NULL,attempts=0,last_error=NULL",[]);});
afterAll(async()=>{await fixture?.close();});
async function job(id:string){const value=await fixture.db.query("SELECT * FROM search_index_objects WHERE kind='posts' AND target_id=$1",[id]);return value.rows[0] as {generation:number;applied_generation:number;pending_task_uid:string|null;pending_generation:number|null;pending_phase:string|null;pending_sink:string|null;lease_token:string|null;attempts:number;last_error:string|null;next_attempt_at:string};}
async function due(id:string){await fixture.db.query("UPDATE search_index_objects SET next_attempt_at=clock_timestamp() WHERE kind='posts' AND target_id=$1",[id]);}
async function step(id:string,writer:FakeWriter){await due(id);expect(await consume(fixture.db,writer)).toBe(true);}

describe('durable generation-fenced search indexing worker',()=>{
 it('publishes the current public projection and acknowledges only after both remote tasks succeed',async()=>{
  const writer=new FakeWriter(),id=await fixture.post('索引公开帖子');
  await step(id,writer);let state=await job(id);expect(state.pending_phase).toBe('UPSERT');expect(state.applied_generation).toBeLessThan(state.generation);
  await step(id,writer);state=await job(id);expect(state.pending_phase).toBe('DELETE');expect(state.applied_generation).toBeLessThan(state.generation);
  await step(id,writer);state=await job(id);expect(state.pending_task_uid).toBeNull();expect(state.applied_generation).toBe(state.generation);expect(writer.docs.size).toBe(1);
  expect([...writer.docs.values()][0]).toMatchObject({id,generation:state.generation,title:'索引公开帖子'});
 });
 it('persists a pending task across ticks without submitting it twice',async()=>{
  const writer=new FakeWriter(),id=await fixture.post('索引待处理');writer.autoComplete=false;
  await step(id,writer);const first=await job(id),uid=Number(first.pending_task_uid);
  await step(id,writer);expect((await job(id)).pending_task_uid).toEqual(first.pending_task_uid);expect(writer.calls.filter(v=>v==='upsert')).toHaveLength(1);
  writer.tasks.get(uid)!.status='succeeded';await step(id,writer);const second=await job(id);expect(second.pending_phase).toBe('DELETE');
  writer.tasks.get(Number(second.pending_task_uid))!.status='succeeded';await step(id,writer);expect((await job(id)).applied_generation).toBe(first.generation);
 });
 it('retries failed external writes with bounded backoff and stores only a generic error',async()=>{
  const writer=new FakeWriter(),id=await fixture.post('索引失败重试');writer.failWrite=true;
  await step(id,writer);const failed=await job(id);expect(failed.attempts).toBe(1);expect(failed.last_error).toBe('SEARCH_INDEX_RETRY');expect(failed.lease_token).toBeNull();expect(new Date(failed.next_attempt_at).getTime()).toBeGreaterThan(Date.now());
  expect(JSON.stringify(failed)).not.toContain('sensitive body');writer.failWrite=false;await step(id,writer);expect((await job(id)).pending_phase).toBe('UPSERT');
 });
 it('clears a failed remote task and retries without acknowledging its generation',async()=>{
  const writer=new FakeWriter(),id=await fixture.post('远程任务失败');writer.autoComplete=false;
  await step(id,writer);const pending=await job(id);writer.tasks.get(Number(pending.pending_task_uid))!.status='failed';
  await step(id,writer);const failed=await job(id);expect(failed.pending_task_uid).toBeNull();expect(failed.applied_generation).toBeLessThan(failed.generation);expect(failed.attempts).toBe(1);
  writer.autoComplete=true;await step(id,writer);expect((await job(id)).pending_phase).toBe('UPSERT');expect(writer.calls.filter(v=>v==='upsert')).toHaveLength(2);
 });
 it('recovers a submitted task after restarting a worker with the same source',async()=>{
  const initial=new FakeWriter('same-source'),id=await fixture.post('索引恢复');initial.autoComplete=false;await step(id,initial);
  const pending=await job(id),uid=Number(pending.pending_task_uid),restarted=new FakeWriter('same-source');
  restarted.tasks.set(uid,{...initial.tasks.get(uid)!,status:'succeeded'});restarted.next=uid+1;
  await step(id,restarted);expect(restarted.calls).toEqual(['task','remove']);expect((await job(id)).pending_phase).toBe('DELETE');
  await step(id,restarted);expect((await job(id)).applied_generation).toBe(pending.generation);
 });
 it('does not poll or acknowledge a same-number task from an earlier remote source',async()=>{
  const oldWriter=new FakeWriter('sink-old'),newWriter=new FakeWriter('sink-new'),id=await fixture.post('隔离来源切换');
  await step(id,oldWriter);expect((await job(id)).pending_sink).toBe('sink-old');
  await step(id,newWriter);expect(newWriter.calls).toEqual(['upsert']);expect((await job(id)).pending_sink).toBe('sink-new');
  await step(id,newWriter);await step(id,newWriter);expect((await job(id)).applied_generation).toBe((await job(id)).generation);
 });
 it('does not acknowledge a stale worker after a concurrent hide and repairs late remote writes on reconciliation',async()=>{
  const writer=new FakeWriter(),id=await fixture.post('并发隐藏内容');let entered!:()=>void,release!:()=>void;
  const waiting=new Promise<void>(resolve=>{entered=resolve;}),gate=new Promise<void>(resolve=>{release=resolve;});
  const original=writer.upsert.bind(writer);writer.upsert=async(kind,document)=>{entered();await gate;return original(kind,document);};
  const older=consume(fixture.db,writer);await waiting;const oldGeneration=(await job(id)).generation;
  await fixture.db.query("UPDATE posts SET status='HIDDEN' WHERE id=$1",[id]);release();await older;
  let current=await job(id);expect(current.generation).toBeGreaterThan(oldGeneration);expect(current.pending_task_uid).toBeNull();expect(current.lease_token).toBeNull();
  await step(id,writer);current=await job(id);expect(current.pending_phase).toBe('DELETE');await step(id,writer);current=await job(id);expect(current.applied_generation).toBe(current.generation);
  // The old request can complete after the newer delete; its unique older document does not replace a newer one.
  writer.apply(1);expect([...writer.docs.values()].map(doc=>doc.generation)).toEqual([oldGeneration]);
  await fixture.db.query("UPDATE search_index_objects SET last_completed_at=clock_timestamp()-interval '2 minutes' WHERE kind='posts' AND target_id=$1",[id]);
  await step(id,writer);await step(id,writer);expect(writer.docs.size).toBe(0);
 });
 it('fences acknowledgement from an expired lease after another worker has claimed the job',async()=>{
  const first=new FakeWriter('lease-old'),second=new FakeWriter('lease-new'),id=await fixture.post('租约过期');let entered!:()=>void,release!:()=>void;
  const waiting=new Promise<void>(resolve=>{entered=resolve;}),gate=new Promise<void>(resolve=>{release=resolve;});
  const original=first.upsert.bind(first);first.upsert=async(kind,document)=>{entered();await gate;return original(kind,document);};
  const older=consume(fixture.db,first);await waiting;
  await fixture.db.query("UPDATE search_index_objects SET lease_until=clock_timestamp()-interval '1 second' WHERE kind='posts' AND target_id=$1",[id]);
  await step(id,second);const claimed=await job(id);expect(claimed.pending_phase).toBe('UPSERT');
  release();await older;const after=await job(id);expect(after.pending_task_uid).toEqual(claimed.pending_task_uid);expect(after.pending_sink).toBe(claimed.pending_sink);
 });
});
