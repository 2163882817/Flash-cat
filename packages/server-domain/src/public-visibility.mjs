// Shared public roots used by readers and index projection.
export const publicQuestionFrom=`FROM posts p JOIN users u ON u.id=p.author_id
 JOIN post_revisions r ON r.post_id=p.id AND r.revision_no=p.published_revision
 JOIN post_review_cases c ON c.post_id=p.id AND c.revision_no=p.published_revision
 JOIN post_publications pub ON pub.post_id=p.id AND pub.review_version=c.version AND pub.revision_no=p.published_revision
 JOIN outbox_events e ON e.id=pub.event_id AND e.post_id=p.id AND e.review_version=c.version AND e.revision_no=c.revision_no AND e.event_type='POST_PUBLISHED'
 LEFT JOIN question_images m ON m.post_id=p.id AND m.position=0
 WHERE p.status='PUBLISHED' AND u.status='ACTIVE' AND u.deleted_at IS NULL AND c.state='APPROVED'
 AND NOT EXISTS(SELECT 1 FROM question_images media WHERE media.post_id=p.id AND NOT(media.owner_id=p.author_id AND media.purpose='POST_IMAGE' AND media.status='READY'
  AND media.width IS NOT NULL AND media.height IS NOT NULL AND media.width>0 AND media.height>0 AND media.width::bigint*media.height<=40000000
  AND media.actual_type IS NOT NULL AND media.actual_type IN ('image/jpeg','image/png','image/webp') AND media.display_bytes IS NOT NULL AND media.thumbnail_bytes IS NOT NULL))`;
export const publicCatalogFrom=`FROM catalog_entries e JOIN catalog_publications p ON p.id=e.published_publication_id AND p.entry_id=e.id
 JOIN catalog_edit_submissions s ON s.id=p.submission_id AND s.entry_id=e.id
 JOIN catalog_revisions r ON r.entry_id=e.id AND r.revision_no=s.base_revision_no`;

export const approvedLineupFrom = `FROM lineup_revisions r JOIN lineup_review_decisions d ON d.revision_id=r.id AND d.state='APPROVED'
  AND NOT EXISTS(SELECT 1 FROM lineup_revision_hides h WHERE h.revision_id=r.id)`;
export const publicLineupRoots = `FROM lineups l JOIN users u ON u.id=l.author_id AND u.status='ACTIVE' AND u.deleted_at IS NULL`;
export const currentPublicLineup = `JOIN LATERAL (SELECT r.*, d.decided_at AS published_at ${approvedLineupFrom}
  WHERE r.lineup_id=l.id ORDER BY r.revision_no DESC LIMIT 1) head ON true`;
