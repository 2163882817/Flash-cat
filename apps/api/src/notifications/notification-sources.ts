import type {DatabaseSqlClient} from '@lumi/database';

export async function recordLikeNotification(tx:DatabaseSqlClient,postId:string,actor:string,version:number) {
  const result=await tx.query(`INSERT INTO post_like_notifications(post_id,actor_id,recipient_id,bucket,like_version)
    SELECT p.id,$2,p.author_id,floor(extract(epoch FROM clock_timestamp())/600)::bigint,$3
    FROM posts p JOIN users u ON u.id=p.author_id
    LEFT JOIN notification_preferences pref ON pref.owner_id=u.id
    WHERE p.id=$1 AND p.author_id<>$2 AND u.status='ACTIVE' AND u.deleted_at IS NULL
      AND NOT u.notifications_suspended AND COALESCE(pref.like_enabled,true)
    ON CONFLICT(post_id,actor_id,bucket) DO UPDATE SET like_version=EXCLUDED.like_version
    RETURNING id,recipient_id`,[postId,actor,version]);
  const row=result.rows[0] as {id:string;recipient_id:string}|undefined;
  if (row) await tx.query(`INSERT INTO inbox_notifications(like_notification_id,owner_id) VALUES($1,$2)
    ON CONFLICT(like_notification_id) DO NOTHING`,[row.id,row.recipient_id]);
}

export async function recordPostReviewNotification(tx:DatabaseSqlClient,caseId:string,version:number,state:'APPROVED'|'REJECTED') {
  const result=await tx.query(`INSERT INTO post_review_notifications(case_id,recipient_id,case_version,kind)
    SELECT c.id,p.author_id,$2,$3 FROM post_review_cases c JOIN posts p ON p.id=c.post_id
    JOIN users u ON u.id=p.author_id LEFT JOIN notification_preferences pref ON pref.owner_id=u.id
    WHERE c.id=$1 AND u.status='ACTIVE' AND u.deleted_at IS NULL
      AND NOT u.notifications_suspended AND COALESCE(pref.system_enabled,true)
    ON CONFLICT(case_id,case_version) DO NOTHING RETURNING id,recipient_id`,
    [caseId,version,state==='APPROVED'?'SYSTEM_POST_APPROVED':'SYSTEM_POST_REJECTED']);
  const row=result.rows[0] as {id:string;recipient_id:string}|undefined;
  if (row) await tx.query('INSERT INTO inbox_notifications(review_notification_id,owner_id) VALUES($1,$2)',[row.id,row.recipient_id]);
}
