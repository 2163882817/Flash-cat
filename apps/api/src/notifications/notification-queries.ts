import {publicQuestionFrom} from '../questions/public-question.service.js';
import {recruitmentNotificationAvailable,recruitmentNotificationFrom} from '../../../worker/src/recruitment-lifecycle.mjs';

export const interactionSelect=`SELECT e.kind,n.id,n.sequence::text,n.created_at,n.read_at,e.post_id,e.comment_id,NULL::uuid AS recruitment_id,NULL::uuid AS activity_id,NULL::text AS cancellation_reason,
 'INTERACTION'::text AS category,NULL::bigint AS like_bucket,0::int AS like_count,
 (NOT e.invalidated AND target.status='PUBLISHED' AND target.version=e.comment_version AND target.post_id=e.post_id AND ((e.kind='REPLY' AND target.author_id=e.actor_id) OR (e.kind='ACCEPTED' AND target.author_id=n.owner_id AND EXISTS(SELECT 1 FROM question_resolution_events audit JOIN question_resolutions q ON q.post_id=audit.post_id AND q.version=audit.version JOIN posts origin ON origin.id=q.post_id WHERE audit.id=e.resolution_event_id AND audit.action='ACCEPT' AND audit.accepted_comment_id=target.id AND audit.actor_id=e.actor_id AND origin.author_id=e.actor_id AND q.resolved AND q.accepted_comment_id=target.id AND q.post_id=target.post_id))) AND actor.status='ACTIVE' AND actor.deleted_at IS NULL AND recipient.status='ACTIVE' AND recipient.deleted_at IS NULL AND NOT recipient.notifications_suspended
 AND EXISTS(SELECT 1 ${publicQuestionFrom} AND p.id=target.post_id)
 AND NOT EXISTS(SELECT 1 FROM blocks b JOIN posts parentpost ON parentpost.id=target.post_id WHERE (b.blocker_id=n.owner_id AND b.blocked_id IN (e.actor_id,parentpost.author_id)) OR (b.blocked_id=n.owner_id AND b.blocker_id IN (e.actor_id,parentpost.author_id)))) AS available
 FROM inbox_notifications n JOIN reply_notification_events e ON e.id=n.event_id JOIN comments target ON target.id=e.comment_id JOIN users actor ON actor.id=e.actor_id JOIN users recipient ON recipient.id=n.owner_id WHERE n.owner_id=$1`;
const otherRows=`${interactionSelect}
 UNION ALL
 SELECT e.kind,n.id,n.sequence::text,n.created_at,n.read_at,NULL::uuid,NULL::uuid,r.id,NULL::uuid,NULL::text,'RECRUITMENT',NULL::bigint,0,
   (${recruitmentNotificationAvailable}) AS available
 ${recruitmentNotificationFrom} JOIN inbox_notifications n ON n.recruitment_event_id=e.id AND n.owner_id=e.recipient_id
 WHERE n.owner_id=$1
 UNION ALL
 SELECT e.kind,n.id,n.sequence::text,n.created_at,n.read_at,NULL::uuid,NULL::uuid,NULL::uuid,a.id,a.cancellation_reason,'SUBSCRIPTION',NULL::bigint,0,
   (a.publication IS NOT NULL AND ((e.kind='EVENT_CANCELLED')=(a.cancelled_at IS NOT NULL))
     AND u.status='ACTIVE' AND u.deleted_at IS NULL AND NOT u.notifications_suspended) AS available
 FROM inbox_notifications n JOIN community_event_notifications e ON e.id=n.community_event_notification_id AND e.user_id=n.owner_id
 JOIN community_events a ON a.id=e.event_id JOIN users u ON u.id=n.owner_id WHERE n.owner_id=$1
 UNION ALL
 SELECT e.kind,n.id,n.sequence::text,n.created_at,n.read_at,p.id,NULL::uuid,NULL::uuid,NULL::uuid,NULL::text,
   'SYSTEM',NULL::bigint,0,
   (u.status='ACTIVE' AND u.deleted_at IS NULL AND NOT u.notifications_suspended AND p.author_id=n.owner_id
    AND p.status<>'DELETED' AND p.revision=c.revision_no AND c.version=e.case_version
    AND c.state=CASE e.kind WHEN 'SYSTEM_POST_APPROVED' THEN 'APPROVED' ELSE 'REJECTED' END) AS available
 FROM inbox_notifications n JOIN post_review_notifications e ON e.id=n.review_notification_id AND e.recipient_id=n.owner_id
 JOIN post_review_cases c ON c.id=e.case_id JOIN posts p ON p.id=c.post_id JOIN users u ON u.id=n.owner_id
 WHERE n.owner_id=$1`;

export const likeRows=`SELECT 'POST_LIKES'::text AS kind,n.id,n.sequence::text,n.created_at,n.read_at,pst.id AS post_id,
  NULL::uuid AS comment_id,NULL::uuid AS recruitment_id,NULL::uuid AS activity_id,NULL::text AS cancellation_reason,
  'INTERACTION'::text AS category,e.bucket AS like_bucket,1::int AS like_count,
  (recipient.status='ACTIVE' AND recipient.deleted_at IS NULL AND NOT recipient.notifications_suspended
   AND pst.author_id=n.owner_id AND actor.status='ACTIVE' AND actor.deleted_at IS NULL
   AND COALESCE(l.liked AND l.version=e.like_version,false)
   AND EXISTS(SELECT 1 ${publicQuestionFrom} AND p.id=pst.id)
   AND NOT EXISTS(SELECT 1 FROM blocks b WHERE (b.blocker_id=n.owner_id AND b.blocked_id=e.actor_id)
     OR (b.blocker_id=e.actor_id AND b.blocked_id=n.owner_id))) AS available
 FROM inbox_notifications n JOIN post_like_notifications e ON e.id=n.like_notification_id AND e.recipient_id=n.owner_id
 JOIN posts pst ON pst.id=e.post_id
 JOIN users recipient ON recipient.id=n.owner_id JOIN users actor ON actor.id=e.actor_id
 LEFT JOIN post_likes l ON l.post_id=e.post_id AND l.owner_id=e.actor_id
 WHERE n.owner_id=$1`;

export const individualRows=`${otherRows} UNION ALL ${likeRows}`;

// Individual receipts supply a sequence boundary even when likes share a summary.
export const inboxRows=`${otherRows} UNION ALL
 SELECT kind,id,sequence,created_at,read_at,post_id,comment_id,recruitment_id,activity_id,cancellation_reason,
  category,like_bucket,total::int,available
 FROM (
  SELECT likes.*,count(*) OVER same_group AS total,
    row_number() OVER (same_group ORDER BY sequence::bigint DESC) AS rank
  FROM (${likeRows}) likes
  WINDOW same_group AS (PARTITION BY post_id,like_bucket,(read_at IS NULL),available)
 ) groups WHERE rank=1`;

export const categoryConditions={
 INTERACTION:'(event_id IS NOT NULL OR like_notification_id IS NOT NULL)',
 RECRUITMENT:'recruitment_event_id IS NOT NULL',
 SUBSCRIPTION:'community_event_notification_id IS NOT NULL',
 SYSTEM:'review_notification_id IS NOT NULL',
} as const;
