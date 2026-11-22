import {randomUUID} from 'node:crypto';
import {readSearchProjection} from './search-projection.mjs';
import {readSearchIndexMetrics} from './search-monitor.mjs';

async function claim(db,kinds){return db.transaction(async tx=>{
 const rows=await tx.query(`SELECT * FROM search_index_objects WHERE next_attempt_at<=clock_timestamp() AND kind=ANY($1::text[])
  AND (lease_until IS NULL OR lease_until<clock_timestamp())
  AND (generation>applied_generation OR last_completed_at IS NULL OR last_completed_at<clock_timestamp()-interval '1 minute' OR pending_task_uid IS NOT NULL)
  ORDER BY priority DESC,next_attempt_at,kind,target_id LIMIT 1 FOR UPDATE SKIP LOCKED`,[kinds]);
 const job=rows.rows[0];if(!job)return null;const token=randomUUID();
 await tx.query("UPDATE search_index_objects SET lease_token=$3,lease_until=clock_timestamp()+interval '30 seconds' WHERE kind=$1 AND target_id=$2",[job.kind,job.target_id,token]);return {...job,token};
});}
async function update(db,job,sql,values=[]){return db.query(`UPDATE search_index_objects SET ${sql} WHERE kind=$1 AND target_id=$2 AND lease_token=$3 AND lease_until>clock_timestamp() AND generation=$4 RETURNING kind`,[job.kind,job.target_id,job.token,job.generation,...values]);}
async function release(db,job){await db.query('UPDATE search_index_objects SET lease_token=NULL,lease_until=NULL WHERE kind=$1 AND target_id=$2 AND lease_token=$3',[job.kind,job.target_id,job.token]);}
const clear='pending_task_uid=NULL,pending_generation=NULL,pending_phase=NULL,pending_sink=NULL';
async function saveTask(db,job,uid,phase,sink){
 if(!Number.isSafeInteger(uid)||uid<0)throw Error('SEARCH_TASK_INVALID');
 await update(db,job,'pending_task_uid=$5,pending_generation=$4,pending_phase=$6,pending_sink=$7,next_attempt_at=clock_timestamp(),last_error=NULL',[uid,phase,sink]);
}

// Leases fence DB acknowledgements. Remote operations use generation-specific keys
// and only remove older generations, so even an expired sender cannot erase a newer one.
export async function consumeSearchIndex(db,writer){
 const job=await claim(db,writer.kinds??['posts','catalog','lineups']);if(!job)return false;
 try{
  const projection=await readSearchProjection(db,job.kind,job.target_id);
  if(!projection||projection.generation!==job.generation)return true;
  const sink=writer.identity??'injected';
  if(job.pending_task_uid!==null&&job.pending_generation===job.generation&&job.pending_sink===sink){
   const state=await writer.task(job.kind,Number(job.pending_task_uid));
   if(state==='pending'){await update(db,job,"next_attempt_at=clock_timestamp()+interval '1 second'");return true;}
   if(state==='failed'){await update(db,job,clear);throw Error('SEARCH_TASK_FAILED');}
   if(state!=='succeeded')throw Error('SEARCH_TASK_INVALID');
   if(job.pending_phase==='DELETE'){
    await update(db,job,clear+",applied_generation=$4,pending_since=NULL,attempts=0,priority=0,last_error=NULL,last_completed_at=clock_timestamp(),next_attempt_at=clock_timestamp()+interval '1 minute'");return true;
   }
   // Recheck the projection above on every phase. If it is hidden, remove this generation too.
   const uid=await writer.remove(job.kind,job.target_id,job.generation,!projection.document);await saveTask(db,job,uid,'DELETE',sink);return true;
  }
  // Superseded in-flight tasks may finish later; their immutable document key stays old.
  const uid=projection.document?await writer.upsert(job.kind,projection.document):await writer.remove(job.kind,job.target_id,job.generation,true);
  await saveTask(db,job,uid,projection.document?'UPSERT':'DELETE',sink);return true;
 }catch{
  await update(db,job,"attempts=least(attempts+1,30),last_error='SEARCH_INDEX_RETRY',next_attempt_at=clock_timestamp()+(least(300,power(2,least(attempts+1,8)))*interval '1 second')");
  return true;
 }finally{await release(db,job);}
}
export function startSearchIndexer(db,writer,report=()=>{}){
 let active,stopped=false,nextReport=0;
 const tick=()=>{if(stopped||active)return;active=(async()=>{for(let i=0;i<20&&!stopped;i++)if(!await consumeSearchIndex(db,writer))break;
  if(!stopped&&Date.now()>=nextReport){nextReport=Date.now()+60000;report(await readSearchIndexMetrics(db,writer.kinds));}
 })().catch(()=>report({component:'search-indexer',outcome:'retry-pending'})).finally(()=>{active=undefined;});};
 const timer=setInterval(tick,1000);timer.unref();tick();return {async close(){stopped=true;clearInterval(timer);await active;}};
}
