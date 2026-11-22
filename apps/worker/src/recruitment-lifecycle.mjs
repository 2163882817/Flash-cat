// These joins and checks are shared by delivery and inbox reads.
export const recruitmentNotificationFrom = `FROM recruitment_notification_events e
  JOIN recruitments r ON r.id=e.recruitment_id
  JOIN users actor ON actor.id=e.actor_id
  JOIN users host ON host.id=r.author_id
  JOIN users recipient ON recipient.id=e.recipient_id
  LEFT JOIN recruitment_applications source ON source.id=e.application_id AND source.recruitment_id=r.id`;

export const recruitmentNotificationAvailable = `
  actor.status='ACTIVE' AND actor.deleted_at IS NULL AND host.status='ACTIVE' AND host.deleted_at IS NULL
  AND recipient.status='ACTIVE' AND recipient.deleted_at IS NULL AND NOT recipient.notifications_suspended
  AND NOT EXISTS (
    SELECT 1 FROM blocks b
    WHERE (b.blocker_id=recipient.id AND b.blocked_id IN (actor.id,host.id))
       OR (b.blocked_id=recipient.id AND b.blocker_id IN (actor.id,host.id))
       OR (b.blocker_id=actor.id AND b.blocked_id=host.id)
       OR (b.blocked_id=actor.id AND b.blocker_id=host.id)
  )
  AND (recipient.id=host.id OR EXISTS (
    SELECT 1 FROM recruitment_applications member
    WHERE member.recruitment_id=r.id AND member.applicant_id=recipient.id AND member.status='APPROVED'
  ))
  AND (CASE e.kind
    WHEN 'RECRUITMENT_CLOSED' THEN r.closed_at IS NOT NULL AND e.source_version=r.version
    WHEN 'RECRUITMENT_APPROVED' THEN r.closed_at IS NULL AND source.version=e.source_version
      AND source.status='APPROVED' AND source.applicant_id=recipient.id
    WHEN 'RECRUITMENT_MEMBER_JOINED' THEN r.closed_at IS NULL AND source.version=e.source_version AND source.status='APPROVED'
    WHEN 'RECRUITMENT_MEMBER_LEFT' THEN r.closed_at IS NULL AND source.version=e.source_version AND source.status IN ('LEFT','REMOVED')
    ELSE false END) IS TRUE`;

export async function consumeRecruitmentNotification(db) {
  const pending=await db.query(`SELECT e.id,e.actor_id,e.recipient_id,e.recruitment_id,r.author_id
    FROM recruitment_notification_events e JOIN recruitments r ON r.id=e.recruitment_id
    WHERE e.state='PENDING' AND e.next_attempt_at<=clock_timestamp() ORDER BY e.next_attempt_at,e.id LIMIT 1`,[]);
  const event=pending.rows[0];
  if (!event) return false;
  try {
    return await db.transaction(async tx=>{
      const ids=[...new Set([event.actor_id,event.recipient_id,event.author_id])].sort();
      await tx.query('SELECT id FROM users WHERE id=ANY($1::uuid[]) ORDER BY id FOR UPDATE',[ids]);
      await tx.query('SELECT id FROM recruitments WHERE id=$1 FOR SHARE',[event.recruitment_id]);
      const locked=await tx.query(`SELECT id FROM recruitment_notification_events
        WHERE id=$1 AND state='PENDING' AND next_attempt_at<=clock_timestamp() FOR UPDATE SKIP LOCKED`,[event.id]);
      if (!locked.rows.length) return false;
      const eligible=await tx.query(`SELECT e.id ${recruitmentNotificationFrom} WHERE e.id=$1 AND ${recruitmentNotificationAvailable}
        AND NOT EXISTS (SELECT 1 FROM notification_preferences p WHERE p.owner_id=e.recipient_id AND NOT p.recruitment_enabled)`,[event.id]);
      if (eligible.rows.length) {
        await tx.query(`INSERT INTO inbox_notifications(recruitment_event_id,owner_id) VALUES($1,$2)
          ON CONFLICT(recruitment_event_id) DO NOTHING`,[event.id,event.recipient_id]);
      }
      await tx.query('UPDATE recruitment_notification_events SET state=$2,last_error=NULL WHERE id=$1',
        [event.id,eligible.rows.length?'DONE':'SKIPPED']);
      return true;
    });
  } catch (error) {
    await db.query(`UPDATE recruitment_notification_events SET attempts=attempts+1,last_error='DELIVERY_FAILED',
      next_attempt_at=clock_timestamp()+LEAST(300,power(2,LEAST(attempts+1,8)))*interval '1 second'
      WHERE id=$1 AND state='PENDING'`,[event.id]);
    throw error;
  }
}

export async function expireRecruitments(db) {
  const result=await db.query(`WITH due AS (
    SELECT id FROM recruitments WHERE closed_at IS NULL AND expired_at IS NULL AND deadline_at<=statement_timestamp()
    ORDER BY deadline_at,id LIMIT 50 FOR UPDATE SKIP LOCKED
  ) UPDATE recruitments r SET expired_at=r.deadline_at FROM due WHERE r.id=due.id RETURNING r.id`,[]);
  return result.rows.length;
}

export async function inspectRecruitmentCounts(db,after=null) {
  return db.transaction(async tx=>{
    const locked=await tx.query(`SELECT id FROM recruitments WHERE ($1::uuid IS NULL OR id>$1)
      ORDER BY id LIMIT 50 FOR UPDATE SKIP LOCKED`,[after]);
    const ids=locked.rows.map(row=>row.id);
    if (!ids.length) return {nextCursor:null,checked:0,repaired:0,invalid:0};
    const result=await tx.query(`WITH actual AS (
      SELECT r.id,r.total_slots,count(a.id)::int AS accepted
      FROM recruitments r LEFT JOIN recruitment_applications a ON a.recruitment_id=r.id AND a.status='APPROVED'
      WHERE r.id=ANY($1::uuid[]) GROUP BY r.id,r.total_slots
    ), repaired AS (
      UPDATE recruitments r SET accepted_count=actual.accepted FROM actual
      WHERE r.id=actual.id AND actual.accepted<actual.total_slots AND r.accepted_count<>actual.accepted RETURNING r.id
    ) SELECT (SELECT count(*)::int FROM repaired) AS repaired,
      (SELECT count(*)::int FROM actual WHERE accepted>=total_slots) AS invalid`,[ids]);
    return {nextCursor:ids.length===50?ids.at(-1):null,checked:ids.length,...result.rows[0]};
  });
}
