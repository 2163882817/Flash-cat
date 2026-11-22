const eligible = `WITH scheduled AS (
  SELECT s.event_id,s.user_id,e.published_version AS event_version,
    CASE WHEN e.cancelled_at IS NOT NULL THEN 'EVENT_CANCELLED'
      WHEN s.reminder='BEFORE_START' THEN 'EVENT_START_REMINDER'
      ELSE 'EVENT_END_REMINDER' END AS kind,
    COALESCE(e.cancelled_at,s.target_at-interval '30 minutes') AS due_at
  FROM community_event_subscriptions s JOIN community_events e ON e.id=s.event_id
  JOIN users u ON u.id=s.user_id LEFT JOIN notification_preferences p ON p.owner_id=u.id
  WHERE s.reminder IS NOT NULL AND e.publication IS NOT NULL
    AND u.status='ACTIVE' AND u.deleted_at IS NULL AND NOT u.notifications_suspended
    AND COALESCE(p.event_enabled,true)
    AND (e.cancelled_at IS NOT NULL OR (
      s.event_version=e.published_version
      AND s.target_at=lumi_event_reminder_target(e.publication,s.reminder)
      AND s.target_at>statement_timestamp()
      AND s.target_at<=statement_timestamp()+interval '30 minutes'
    ))
)
SELECT s.event_id,s.user_id,s.event_version,s.kind FROM scheduled s
WHERE NOT EXISTS (SELECT 1 FROM community_event_notifications delivered
  WHERE delivered.event_id=s.event_id AND delivered.user_id=s.user_id AND delivered.kind=s.kind)`;

export async function consumeCommunityEventNotification(db) {
  const pending=await db.query(eligible+' ORDER BY due_at,s.event_id,s.user_id LIMIT 1',[]);
  const candidate=pending.rows[0];
  if (!candidate) return false;
  await db.transaction(async tx=>{
    // Same user-first order as subscription and preference changes.
    await tx.query('SELECT id FROM users WHERE id=$1 FOR UPDATE',[candidate.user_id]);
    await tx.query('SELECT id FROM community_events WHERE id=$1 FOR SHARE',[candidate.event_id]);
    const found=await tx.query(eligible+' AND s.event_id=$1 AND s.user_id=$2',[candidate.event_id,candidate.user_id]);
    const current=found.rows[0];
    if (!current || current.event_version!==candidate.event_version || current.kind!==candidate.kind) return;
    const inserted=await tx.query(`INSERT INTO community_event_notifications(event_id,user_id,event_version,kind)
      VALUES ($1,$2,$3,$4) ON CONFLICT(event_id,user_id,kind) DO NOTHING RETURNING id`,
      [current.event_id,current.user_id,current.event_version,current.kind]);
    if (inserted.rows.length) {
      await tx.query('INSERT INTO inbox_notifications(community_event_notification_id,owner_id) VALUES ($1,$2)',
        [inserted.rows[0].id,current.user_id]);
    }
  });
  return true;
}
