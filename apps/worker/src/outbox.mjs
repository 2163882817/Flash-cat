import {consumeReplyNotification} from './reply-notifications.mjs';
import {publishApproved} from './publication.mjs';
import {consumeRecruitmentNotification,expireRecruitments,inspectRecruitmentCounts} from './recruitment-lifecycle.mjs';
import {consumeCommunityEventNotification} from './community-event-reminders.mjs';
// Development DB executor. No external I/O occurs inside the consumer transaction.
export async function consumeOne(db) {
  let eventId;
  try{return await db.transaction(async tx=>{
    const result=await tx.query(`SELECT * FROM outbox_events WHERE state='PENDING' AND next_attempt_at<=clock_timestamp()
      ORDER BY next_attempt_at,id LIMIT 1 FOR UPDATE SKIP LOCKED`,[]);
    const event=result.rows[0];if(!event)return false;eventId=event.id;
    const owner=await tx.query('SELECT author_id FROM posts WHERE id=$1',[event.post_id]);
    if(owner.rows.length)await tx.query('SELECT id FROM users WHERE id=$1 FOR UPDATE',[owner.rows[0].author_id]);
    const current=await tx.query(`SELECT p.id FROM posts p JOIN users u ON u.id=p.author_id JOIN post_review_cases c ON c.post_id=p.id AND c.revision_no=p.published_revision
      WHERE p.id=$1 AND p.status='PUBLISHED' AND u.status='ACTIVE' AND u.deleted_at IS NULL
      AND c.state='APPROVED' AND c.version=$2 AND c.revision_no=$3 FOR UPDATE OF p,c`,[event.post_id,event.review_version,event.revision_no]);
    const outcome=current.rows.length?'APPLIED':'SKIPPED';
    // Durable consumer receipt is the only downstream effect in S2-4. Future consumers need their own dedup key.
    await tx.query('INSERT INTO job_runs(event_id,outcome) VALUES($1,$2) ON CONFLICT(event_id) DO NOTHING',[event.id,outcome]);
    await tx.query(`UPDATE outbox_events SET state=$2,completed_at=clock_timestamp(),last_error=NULL WHERE id=$1`,[event.id,outcome==='APPLIED'?'DONE':'SKIPPED']);
    return true;
  });}catch(error){
    if(eventId)await db.query(`UPDATE outbox_events SET attempts=attempts+1,last_error='CONSUMER_FAILED',
      next_attempt_at=clock_timestamp()+(LEAST(300,power(2,LEAST(attempts+1,8))) * interval '1 second')
      WHERE id=$1 AND state='PENDING'`,[eventId]);
    throw error;
  }
}
export function startWorker(db,report=()=>{}) {
  let active,stopped=false,nextInspection=0,inspectionCursor=null;
  const tick=()=>{if(stopped||active)return;active=(async()=>{
    try{await publishApproved(db,report);}catch{report({component:'publication-recovery',outcome:'retry-pending'});}
    try {
      for(let i=0;i<20&&!stopped;i++)if(!await consumeOne(db))break;
      for(let i=0;i<20&&!stopped;i++)if(!await consumeReplyNotification(db))break;
    } catch {report({component:'publication-worker',outcome:'retry-pending'});}
    try {
      for(let i=0;i<20&&!stopped;i++)if(!await consumeRecruitmentNotification(db))break;
    } catch {report({component:'recruitment-notification',outcome:'retry-pending'});}
    try {
      for(let i=0;i<20&&!stopped;i++)if(!await consumeCommunityEventNotification(db))break;
    } catch {report({component:'community-event-notification',outcome:'retry-pending'});}
    if (!stopped && Date.now()>=nextInspection) {
      nextInspection=Date.now()+30_000;
      try {
        const expired=await expireRecruitments(db);
        const {nextCursor,checked,repaired,invalid}=await inspectRecruitmentCounts(db,inspectionCursor);
        inspectionCursor=nextCursor;
        if (expired || repaired || invalid) report({component:'recruitment-inspection',expired,checked,repaired,invalid});
      } catch {report({component:'recruitment-inspection',outcome:'retry-pending'});}
    }
  })().catch(()=>report({component:'publication-worker',outcome:'retry-pending'})).finally(()=>{active=undefined;});};
  const timer=setInterval(tick,2000);timer.unref();tick();
  return {async close(){stopped=true;clearInterval(timer);await active;}};
}
