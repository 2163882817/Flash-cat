BEGIN;
CREATE TABLE outbox_events (
 id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
 post_id UUID NOT NULL REFERENCES posts(id) ON DELETE RESTRICT,
 review_version INTEGER NOT NULL CHECK(review_version>1),
 event_type VARCHAR(32) NOT NULL CHECK(event_type='POST_PUBLISHED'),
 state VARCHAR(8) NOT NULL DEFAULT 'PENDING' CHECK(state IN ('PENDING','DONE','SKIPPED')),
 attempts INTEGER NOT NULL DEFAULT 0 CHECK(attempts>=0),
 next_attempt_at TIMESTAMPTZ(6) NOT NULL DEFAULT clock_timestamp(),
 last_error VARCHAR(32),
 created_at TIMESTAMPTZ(6) NOT NULL DEFAULT clock_timestamp(),
 completed_at TIMESTAMPTZ(6),
 UNIQUE(post_id,review_version), UNIQUE(id,post_id,review_version),
 CHECK((state='PENDING')=(completed_at IS NULL))
);
CREATE INDEX outbox_pending ON outbox_events(next_attempt_at,id) WHERE state='PENDING';
CREATE TABLE post_publications (
 post_id UUID NOT NULL,
 review_version INTEGER NOT NULL,
 revision_no INTEGER NOT NULL CHECK(revision_no=1),
 event_id UUID NOT NULL UNIQUE,
 published_at TIMESTAMPTZ(6) NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(post_id,review_version),
 FOREIGN KEY(post_id,revision_no) REFERENCES post_revisions(post_id,revision_no),
 FOREIGN KEY(event_id,post_id,review_version) REFERENCES outbox_events(id,post_id,review_version)
);
CREATE TABLE job_runs (
 event_id UUID PRIMARY KEY REFERENCES outbox_events(id) ON DELETE RESTRICT,
 outcome VARCHAR(8) NOT NULL CHECK(outcome IN ('APPLIED','SKIPPED')),
 completed_at TIMESTAMPTZ(6) NOT NULL DEFAULT clock_timestamp()
);
CREATE FUNCTION lumi_publication_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'PUBLICATION_FACT_IMMUTABLE'; END; $$;
CREATE TRIGGER publication_immutable BEFORE UPDATE OR DELETE ON post_publications FOR EACH ROW EXECUTE FUNCTION lumi_publication_immutable();
CREATE TRIGGER job_run_immutable BEFORE UPDATE OR DELETE ON job_runs FOR EACH ROW EXECUTE FUNCTION lumi_publication_immutable();
CREATE FUNCTION lumi_outbox_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'OUTBOX_IMMUTABLE'; END IF;
 IF ROW(NEW.id,NEW.post_id,NEW.review_version,NEW.event_type,NEW.created_at) IS DISTINCT FROM ROW(OLD.id,OLD.post_id,OLD.review_version,OLD.event_type,OLD.created_at)
   OR OLD.state<>'PENDING' THEN RAISE EXCEPTION 'OUTBOX_IMMUTABLE'; END IF;
 RETURN NEW;
END; $$;
CREATE TRIGGER outbox_guard BEFORE UPDATE OR DELETE ON outbox_events FOR EACH ROW EXECUTE FUNCTION lumi_outbox_guard();
-- Expand only the three status-dependent image checks; preserve all other constraints.
DO $$ DECLARE c RECORD; BEGIN
 FOR c IN SELECT conname FROM pg_constraint WHERE conrelid='question_images'::regclass AND contype='c' AND pg_get_constraintdef(oid) LIKE '%status%' LOOP
  EXECUTE format('ALTER TABLE question_images DROP CONSTRAINT %I',c.conname);
 END LOOP;
END $$;
ALTER TABLE question_images ADD CONSTRAINT question_image_status CHECK(status IN ('PENDING_UPLOAD','PROCESSING','REJECTED','FAILED','READY'));
ALTER TABLE question_images ADD CONSTRAINT question_image_derivatives CHECK(
 (width IS NULL AND height IS NULL AND display_bytes IS NULL AND thumbnail_bytes IS NULL AND actual_type IS NULL)
 OR (status IN ('PROCESSING','READY') AND width IS NOT NULL AND height IS NOT NULL AND width>0 AND height>0 AND width::bigint*height<=40000000 AND display_bytes IS NOT NULL AND thumbnail_bytes IS NOT NULL AND actual_type IS NOT NULL AND actual_type IN ('image/jpeg','image/png','image/webp')));
ALTER TABLE question_images ADD CONSTRAINT question_image_attachment CHECK(post_id IS NULL OR (status IN ('PROCESSING','READY') AND display_bytes IS NOT NULL));
ALTER TABLE question_images ADD CONSTRAINT question_image_ready CHECK(status<>'READY' OR (width IS NOT NULL AND post_id IS NOT NULL));
CREATE OR REPLACE FUNCTION lumi_guard_question_image() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP='DELETE' THEN
  IF OLD.post_id IS NOT NULL THEN RAISE EXCEPTION 'QUESTION_IMAGE_IMMUTABLE'; END IF;
  RETURN OLD;
 END IF;
 IF TG_OP='UPDATE' AND (ROW(NEW.id,NEW.owner_id,NEW.purpose,NEW.declared_type,NEW.declared_bytes,NEW.token_hash,NEW.created_at,NEW.expires_at,NEW.cleanup_at)
  IS DISTINCT FROM ROW(OLD.id,OLD.owner_id,OLD.purpose,OLD.declared_type,OLD.declared_bytes,OLD.token_hash,OLD.created_at,OLD.expires_at,OLD.cleanup_at)
  OR (OLD.post_id IS NOT NULL AND (ROW(NEW.post_id,NEW.display_bytes,NEW.thumbnail_bytes,NEW.width,NEW.height,NEW.actual_type)
  IS DISTINCT FROM ROW(OLD.post_id,OLD.display_bytes,OLD.thumbnail_bytes,OLD.width,OLD.height,OLD.actual_type)
  OR NOT (NEW.status=OLD.status OR (OLD.status='PROCESSING' AND NEW.status='READY'))))) THEN
  RAISE EXCEPTION 'QUESTION_IMAGE_IMMUTABLE';
 END IF;
 IF NEW.post_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM posts WHERE id=NEW.post_id AND author_id=NEW.owner_id AND status IN ('PENDING_REVIEW','PUBLISHED','REJECTED','HIDDEN')) THEN
  RAISE EXCEPTION 'QUESTION_IMAGE_OWNER_MISMATCH';
 END IF;
 IF NEW.status='READY' AND NOT EXISTS(SELECT 1 FROM post_review_cases WHERE post_id=NEW.post_id AND state='APPROVED') THEN RAISE EXCEPTION 'MEDIA_APPROVAL_REQUIRED'; END IF;
 RETURN NEW;
END; $$;
CREATE FUNCTION lumi_check_publication() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE target UUID;
BEGIN
 IF TG_TABLE_NAME='posts' THEN target=NEW.id; ELSE target=NEW.post_id; END IF;
 IF EXISTS(SELECT 1 FROM posts WHERE id=target AND status='PUBLISHED') AND NOT EXISTS(
  SELECT 1 FROM posts p JOIN users u ON u.id=p.author_id JOIN post_review_cases c ON c.post_id=p.id
  JOIN post_publications pub ON pub.post_id=p.id AND pub.review_version=c.version AND pub.revision_no=p.revision
  WHERE p.id=target AND c.state='APPROVED' AND u.status='ACTIVE' AND u.deleted_at IS NULL
  AND NOT EXISTS(SELECT 1 FROM question_images m WHERE m.post_id=p.id AND m.status<>'READY')
 ) THEN RAISE EXCEPTION 'PUBLICATION_FACT_REQUIRED'; END IF;
 RETURN NULL;
END; $$;
CREATE CONSTRAINT TRIGGER publication_required AFTER INSERT OR UPDATE ON posts DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION lumi_check_publication();
CREATE CONSTRAINT TRIGGER publication_review_required AFTER UPDATE ON post_review_cases DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION lumi_check_publication();
COMMIT;
