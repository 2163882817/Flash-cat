// Caller owns the author, post and review locks, inside one business transaction.
export async function publishQuestion(tx, postId) {
  const result=await tx.query(`SELECT p.id,p.status,p.revision,c.version,c.state,u.status AS author_status,u.deleted_at
    FROM posts p JOIN users u ON u.id=p.author_id JOIN post_review_cases c ON c.post_id=p.id AND c.revision_no=p.revision
    WHERE p.id=$1 FOR UPDATE OF p,c`,[postId]);
  const row=result.rows[0];
  if(!row||row.author_status!=='ACTIVE'||row.deleted_at||row.state!=='APPROVED'||!['PENDING_REVIEW','PUBLISHED'].includes(row.status))throw Error('PUBLICATION_NOT_ALLOWED');
  const previous=await tx.query('SELECT event_id FROM post_publications WHERE post_id=$1 AND revision_no=$2 AND review_version=$3',[postId,row.revision,row.version]);
  if(previous.rows.length)return previous.rows[0].event_id;
  const images=await tx.query('SELECT id,status,width,display_bytes FROM question_images WHERE post_id=$1 FOR UPDATE',[postId]);
  if(images.rows.some(m=>!['PROCESSING','READY'].includes(m.status)||!m.width||!m.display_bytes))throw Error('PUBLICATION_MEDIA_NOT_READY');
  await tx.query("UPDATE question_images SET status='READY' WHERE post_id=$1 AND status='PROCESSING'",[postId]);
  await tx.query("UPDATE posts SET status='PUBLISHED',published_revision=revision,updated_at=clock_timestamp() WHERE id=$1",[postId]);
  const event=await tx.query(`INSERT INTO outbox_events(post_id,revision_no,review_version,event_type) VALUES($1,$2,$3,'POST_PUBLISHED') RETURNING id`,[postId,row.revision,row.version]);
  const eventId=event.rows[0].id;
  await tx.query('INSERT INTO post_publications(post_id,review_version,revision_no,event_id) VALUES($1,$2,$3,$4)',[postId,row.version,row.revision,eventId]);
  return eventId;
}

// Recover approvals created before S2-4. Lock order matches account/admin actions.
export async function publishApproved(db, report=()=>{}) {
  const candidates=await db.query(`SELECT p.id,p.author_id FROM posts p JOIN post_review_cases c ON c.post_id=p.id AND c.revision_no=p.revision
    JOIN users u ON u.id=p.author_id WHERE p.status IN ('PENDING_REVIEW','PUBLISHED') AND p.published_revision IS DISTINCT FROM p.revision AND c.state='APPROVED'
    AND u.status='ACTIVE' AND u.deleted_at IS NULL ORDER BY p.id LIMIT 20`,[]);
  for(const candidate of candidates.rows)try{await db.transaction(async tx=>{
    await tx.query('SELECT id FROM users WHERE id=$1 FOR UPDATE',[candidate.author_id]);
    const current=await tx.query(`SELECT p.id FROM posts p JOIN post_review_cases c ON c.post_id=p.id AND c.revision_no=p.revision JOIN users u ON u.id=p.author_id
      WHERE p.id=$1 AND p.status IN ('PENDING_REVIEW','PUBLISHED') AND p.published_revision IS DISTINCT FROM p.revision AND c.state='APPROVED' AND u.status='ACTIVE' AND u.deleted_at IS NULL FOR UPDATE OF p,c`,[candidate.id]);
    if(current.rows.length)await publishQuestion(tx,candidate.id);
  });}catch{report({component:'publication-recovery',outcome:'retry-pending'});}
}
