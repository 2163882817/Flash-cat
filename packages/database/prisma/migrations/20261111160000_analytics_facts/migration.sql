BEGIN;
-- Capture starts with this migration; historical development data is not backfilled.
CREATE TABLE analytics_account_exclusions (
 user_id UUID PRIMARY KEY REFERENCES users(id) ON DELETE RESTRICT,
 category VARCHAR(8) NOT NULL CHECK(category IN ('TEST','BOT','ABUSE')),
 updated_at TIMESTAMPTZ(6) NOT NULL DEFAULT clock_timestamp()
);
CREATE TABLE analytics_fact_events (
 event_id UUID PRIMARY KEY,
 kind VARCHAR(20) NOT NULL CHECK(kind IN ('POST_PUBLISHED','ANSWER_ACCEPTED')),
 post_id UUID NOT NULL REFERENCES posts(id) ON DELETE RESTRICT,
 comment_id UUID REFERENCES comments(id) ON DELETE RESTRICT,
 actor_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
 related_user_id UUID REFERENCES users(id) ON DELETE RESTRICT,
 source_version INTEGER NOT NULL CHECK(source_version BETWEEN 1 AND 2147483646),
 revision_no INTEGER,
 occurred_at TIMESTAMPTZ(6) NOT NULL,
 CHECK((kind='POST_PUBLISHED')=(comment_id IS NULL AND related_user_id IS NULL AND revision_no IS NOT NULL)),
 CHECK(kind<>'ANSWER_ACCEPTED' OR (comment_id IS NOT NULL AND related_user_id IS NOT NULL AND revision_no IS NULL AND actor_id<>related_user_id))
);
CREATE INDEX analytics_fact_dates ON analytics_fact_events(occurred_at,kind);
CREATE FUNCTION lumi_analytics_fact_guard() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF TG_OP<>'INSERT' THEN RAISE EXCEPTION 'ANALYTICS_FACT_IMMUTABLE'; END IF;
 IF NEW.kind='POST_PUBLISHED' THEN
  IF NOT EXISTS(SELECT 1 FROM post_publications pub JOIN posts p ON p.id=pub.post_id
   WHERE pub.event_id=NEW.event_id AND pub.post_id=NEW.post_id AND pub.review_version=NEW.source_version AND pub.revision_no=NEW.revision_no
   AND p.author_id=NEW.actor_id AND pub.published_at=NEW.occurred_at) THEN RAISE EXCEPTION 'ANALYTICS_SOURCE_REQUIRED'; END IF;
 ELSE
  IF NOT EXISTS(SELECT 1 FROM question_resolution_events e JOIN posts p ON p.id=e.post_id JOIN comments c ON c.id=e.accepted_comment_id AND c.post_id=p.id
   WHERE e.id=NEW.event_id AND e.action='ACCEPT' AND e.resolved AND e.post_id=NEW.post_id AND e.version=NEW.source_version
   AND e.accepted_comment_id=NEW.comment_id AND e.actor_id=NEW.actor_id AND p.author_id=NEW.actor_id AND c.author_id=NEW.related_user_id
   AND e.created_at=NEW.occurred_at) THEN RAISE EXCEPTION 'ANALYTICS_SOURCE_REQUIRED'; END IF;
 END IF;
 RETURN NEW;
END; $$;
CREATE TRIGGER analytics_fact_guard BEFORE INSERT OR UPDATE OR DELETE ON analytics_fact_events FOR EACH ROW EXECUTE FUNCTION lumi_analytics_fact_guard();
CREATE FUNCTION lumi_capture_analytics_fact() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF TG_TABLE_NAME='post_publications' THEN
  INSERT INTO analytics_fact_events(event_id,kind,post_id,actor_id,source_version,revision_no,occurred_at)
   SELECT NEW.event_id,'POST_PUBLISHED',NEW.post_id,p.author_id,NEW.review_version,NEW.revision_no,NEW.published_at FROM posts p WHERE p.id=NEW.post_id ON CONFLICT(event_id) DO NOTHING;
 ELSIF NEW.action='ACCEPT' THEN
  INSERT INTO analytics_fact_events(event_id,kind,post_id,comment_id,actor_id,related_user_id,source_version,occurred_at)
   SELECT NEW.id,'ANSWER_ACCEPTED',NEW.post_id,NEW.accepted_comment_id,NEW.actor_id,c.author_id,NEW.version,NEW.created_at
   FROM comments c WHERE c.id=NEW.accepted_comment_id AND c.author_id<>NEW.actor_id ON CONFLICT(event_id) DO NOTHING;
 END IF;
 RETURN NEW;
END; $$;
CREATE TRIGGER analytics_publication_captured AFTER INSERT ON post_publications FOR EACH ROW EXECUTE FUNCTION lumi_capture_analytics_fact();
CREATE TRIGGER analytics_acceptance_captured AFTER INSERT ON question_resolution_events FOR EACH ROW EXECUTE FUNCTION lumi_capture_analytics_fact();
CREATE VIEW analytics_eligible_posts AS SELECT p.id,p.published_revision,pub.event_id,c.version AS review_version FROM posts p JOIN users u ON u.id=p.author_id
 JOIN post_revisions r ON r.post_id=p.id AND r.revision_no=p.published_revision
 JOIN post_review_cases c ON c.post_id=p.id AND c.revision_no=p.published_revision
 JOIN post_publications pub ON pub.post_id=p.id AND pub.review_version=c.version AND pub.revision_no=p.published_revision
 JOIN outbox_events e ON e.id=pub.event_id AND e.post_id=p.id AND e.review_version=c.version AND e.revision_no=c.revision_no AND e.event_type='POST_PUBLISHED'
 LEFT JOIN question_images m ON m.post_id=p.id AND m.position=0
 WHERE p.status='PUBLISHED' AND u.status='ACTIVE' AND u.deleted_at IS NULL AND c.state='APPROVED'
 AND NOT EXISTS(SELECT 1 FROM question_images media WHERE media.post_id=p.id AND NOT(media.owner_id=p.author_id AND media.purpose='POST_IMAGE' AND media.status='READY'
  AND media.width IS NOT NULL AND media.height IS NOT NULL AND media.width>0 AND media.height>0 AND media.width::bigint*media.height<=40000000
  AND media.actual_type IS NOT NULL AND media.actual_type IN ('image/jpeg','image/png','image/webp') AND media.display_bytes IS NOT NULL AND media.thumbnail_bytes IS NOT NULL));
-- This is a current-state projection, never a sum of immutable historical events.
CREATE VIEW analytics_current_facts AS
SELECT f.*, (f.occurred_at AT TIME ZONE 'Asia/Shanghai')::date AS business_day
FROM analytics_fact_events f JOIN analytics_eligible_posts p ON p.id=f.post_id JOIN users actor ON actor.id=f.actor_id
WHERE actor.status='ACTIVE' AND actor.deleted_at IS NULL
 AND NOT EXISTS(SELECT 1 FROM analytics_account_exclusions x WHERE x.user_id IN (f.actor_id,f.related_user_id))
 AND ((f.kind='POST_PUBLISHED' AND f.event_id=p.event_id AND f.revision_no=p.published_revision AND f.source_version=p.review_version)
 OR (f.kind='ANSWER_ACCEPTED' AND EXISTS(
  SELECT 1 FROM question_resolutions q JOIN comments c ON c.id=q.accepted_comment_id JOIN users answerer ON answerer.id=c.author_id
  WHERE q.post_id=f.post_id AND q.version=f.source_version AND q.resolved AND q.accepted_comment_id=f.comment_id
   AND c.status='PUBLISHED' AND answerer.status='ACTIVE' AND answerer.deleted_at IS NULL AND f.actor_id<>c.author_id
   AND NOT EXISTS(SELECT 1 FROM blocks b WHERE (b.blocker_id=f.actor_id AND b.blocked_id=c.author_id) OR (b.blocked_id=f.actor_id AND b.blocker_id=c.author_id))
   AND NOT EXISTS(SELECT 1 FROM comments ancestor JOIN users au ON au.id=ancestor.author_id WHERE ancestor.id IN (c.parent_id,c.root_id) AND (ancestor.status<>'PUBLISHED' OR au.status<>'ACTIVE' OR au.deleted_at IS NOT NULL))
 )));
COMMIT;
