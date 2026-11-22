BEGIN;
-- Keep legacy votes without a source event: capture starts at this migration.
ALTER TABLE helpful_votes ADD COLUMN event_id UUID UNIQUE;
ALTER TABLE helpful_votes ADD COLUMN marked_at TIMESTAMPTZ(6);
ALTER TABLE helpful_votes ADD CONSTRAINT helpful_source_pair CHECK((event_id IS NULL)=(marked_at IS NULL));
CREATE FUNCTION lumi_helpful_source_guard() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'HELPFUL_SOURCE_IMMUTABLE'; END IF;
 IF TG_OP='INSERT' THEN
  IF NOT NEW.active OR NEW.version<>1 THEN RAISE EXCEPTION 'HELPFUL_SOURCE_INVALID'; END IF;
  NEW.event_id:=gen_random_uuid(); NEW.marked_at:=clock_timestamp();
 ELSE
  IF ROW(NEW.kind,NEW.target_id,NEW.post_id,NEW.answer_id,NEW.owner_id,NEW.event_id,NEW.marked_at)
   IS DISTINCT FROM ROW(OLD.kind,OLD.target_id,OLD.post_id,OLD.answer_id,OLD.owner_id,OLD.event_id,OLD.marked_at)
   OR (NOT OLD.active AND NEW.active) THEN RAISE EXCEPTION 'HELPFUL_SOURCE_IMMUTABLE'; END IF;
 END IF;
 RETURN NEW;
END; $$;
CREATE TRIGGER helpful_source_guard BEFORE INSERT OR UPDATE OR DELETE ON helpful_votes FOR EACH ROW EXECUTE FUNCTION lumi_helpful_source_guard();

ALTER TABLE analytics_fact_events DROP CONSTRAINT analytics_fact_events_kind_check;
ALTER TABLE analytics_fact_events ADD CONSTRAINT analytics_fact_events_kind_check CHECK(kind IN ('POST_PUBLISHED','ANSWER_ACCEPTED','HELPFUL_MARKED'));
ALTER TABLE analytics_fact_events ADD CONSTRAINT analytics_helpful_shape CHECK(kind<>'HELPFUL_MARKED' OR (related_user_id IS NOT NULL AND revision_no IS NULL AND actor_id<>related_user_id AND source_version=1));
CREATE OR REPLACE FUNCTION lumi_analytics_fact_guard() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF TG_OP<>'INSERT' THEN RAISE EXCEPTION 'ANALYTICS_FACT_IMMUTABLE'; END IF;
 IF NEW.kind='POST_PUBLISHED' THEN
  IF NOT EXISTS(SELECT 1 FROM post_publications pub JOIN posts p ON p.id=pub.post_id
   WHERE pub.event_id=NEW.event_id AND pub.post_id=NEW.post_id AND pub.review_version=NEW.source_version AND pub.revision_no=NEW.revision_no
   AND p.author_id=NEW.actor_id AND pub.published_at=NEW.occurred_at) THEN RAISE EXCEPTION 'ANALYTICS_SOURCE_REQUIRED'; END IF;
 ELSIF NEW.kind='ANSWER_ACCEPTED' THEN
  IF NOT EXISTS(SELECT 1 FROM question_resolution_events e JOIN posts p ON p.id=e.post_id JOIN comments c ON c.id=e.accepted_comment_id AND c.post_id=p.id
   WHERE e.id=NEW.event_id AND e.action='ACCEPT' AND e.resolved AND e.post_id=NEW.post_id AND e.version=NEW.source_version
   AND e.accepted_comment_id=NEW.comment_id AND e.actor_id=NEW.actor_id AND p.author_id=NEW.actor_id AND c.author_id=NEW.related_user_id
   AND e.created_at=NEW.occurred_at) THEN RAISE EXCEPTION 'ANALYTICS_SOURCE_REQUIRED'; END IF;
 ELSIF NEW.kind='HELPFUL_MARKED' THEN
  IF NOT EXISTS(SELECT 1 FROM helpful_votes v JOIN posts p ON p.id=v.post_id LEFT JOIN comments c ON c.id=v.answer_id AND c.post_id=p.id
   WHERE v.event_id=NEW.event_id AND v.marked_at=NEW.occurred_at AND v.post_id=NEW.post_id AND v.owner_id=NEW.actor_id
   AND v.active AND v.version=1 AND NEW.source_version=1 AND v.answer_id IS NOT DISTINCT FROM NEW.comment_id
   AND ((v.kind='GUIDE' AND p.type='GUIDE' AND v.target_id=p.id AND p.author_id=NEW.related_user_id)
    OR (v.kind='ANSWER' AND p.type='QUESTION' AND v.target_id=c.id AND c.author_id=NEW.related_user_id)))
   THEN RAISE EXCEPTION 'ANALYTICS_SOURCE_REQUIRED'; END IF;
 ELSE RAISE EXCEPTION 'ANALYTICS_SOURCE_REQUIRED';
 END IF;
 RETURN NEW;
END; $$;
CREATE FUNCTION lumi_capture_helpful_fact() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 INSERT INTO analytics_fact_events(event_id,kind,post_id,comment_id,actor_id,related_user_id,source_version,occurred_at)
 SELECT NEW.event_id,'HELPFUL_MARKED',NEW.post_id,NEW.answer_id,NEW.owner_id,
  CASE WHEN NEW.kind='GUIDE' THEN p.author_id ELSE c.author_id END,1,NEW.marked_at
 FROM posts p LEFT JOIN comments c ON c.id=NEW.answer_id AND c.post_id=p.id WHERE p.id=NEW.post_id
 ON CONFLICT(event_id) DO NOTHING;
 RETURN NEW;
END; $$;
CREATE TRIGGER analytics_helpful_captured AFTER INSERT ON helpful_votes FOR EACH ROW EXECUTE FUNCTION lumi_capture_helpful_fact();

-- Preserve publication/acceptance semantics; add a separate current helpful branch.
CREATE OR REPLACE VIEW analytics_current_facts AS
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
 ))
 OR (f.kind='HELPFUL_MARKED' AND EXISTS(
  SELECT 1 FROM helpful_votes v JOIN posts post ON post.id=v.post_id
  JOIN users recipient ON recipient.id=f.related_user_id LEFT JOIN comments c ON c.id=v.answer_id AND c.post_id=post.id
  WHERE v.event_id=f.event_id AND v.owner_id=f.actor_id AND v.post_id=f.post_id AND v.active
   AND v.answer_id IS NOT DISTINCT FROM f.comment_id AND recipient.status='ACTIVE' AND recipient.deleted_at IS NULL AND f.actor_id<>f.related_user_id
   AND ((v.kind='GUIDE' AND post.type='GUIDE' AND post.author_id=f.related_user_id)
    OR (v.kind='ANSWER' AND post.type='QUESTION' AND c.author_id=f.related_user_id AND c.status='PUBLISHED'
     AND NOT EXISTS(SELECT 1 FROM comments ancestor JOIN users au ON au.id=ancestor.author_id WHERE ancestor.id IN (c.parent_id,c.root_id) AND (ancestor.status<>'PUBLISHED' OR au.status<>'ACTIVE' OR au.deleted_at IS NOT NULL))))
   AND NOT EXISTS(SELECT 1 FROM analytics_account_exclusions x WHERE x.user_id=post.author_id)
   AND NOT EXISTS(SELECT 1 FROM blocks b WHERE (b.blocker_id=f.actor_id AND b.blocked_id IN (f.related_user_id,post.author_id)) OR (b.blocked_id=f.actor_id AND b.blocker_id IN (f.related_user_id,post.author_id)))
 )));
COMMIT;
