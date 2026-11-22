BEGIN;
CREATE TABLE comments (
 id UUID PRIMARY KEY DEFAULT gen_random_uuid(), sequence BIGINT GENERATED ALWAYS AS IDENTITY UNIQUE,
 post_id UUID NOT NULL REFERENCES posts(id) ON DELETE RESTRICT,
 author_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
 parent_id UUID,root_id UUID, revision_no INTEGER NOT NULL DEFAULT 1 CHECK(revision_no=1),
 status VARCHAR(16) NOT NULL DEFAULT 'PENDING_REVIEW' CHECK(status IN ('PENDING_REVIEW','PUBLISHED','REJECTED','HIDDEN','WITHDRAWN')),
 version INTEGER NOT NULL DEFAULT 1 CHECK(version BETWEEN 1 AND 2147483646),
 created_at TIMESTAMPTZ(6) NOT NULL DEFAULT clock_timestamp(),updated_at TIMESTAMPTZ(6) NOT NULL DEFAULT clock_timestamp(),
 published_at TIMESTAMPTZ(6),last_reason VARCHAR(500),
 UNIQUE(id,post_id),CHECK((parent_id IS NULL)=(root_id IS NULL)),CHECK(id IS DISTINCT FROM parent_id AND id IS DISTINCT FROM root_id),
 FOREIGN KEY(parent_id,post_id) REFERENCES comments(id,post_id) ON DELETE RESTRICT,
 FOREIGN KEY(root_id,post_id) REFERENCES comments(id,post_id) ON DELETE RESTRICT
);
CREATE TABLE comment_revisions (
 comment_id UUID NOT NULL REFERENCES comments(id) ON DELETE RESTRICT,revision_no INTEGER NOT NULL DEFAULT 1 CHECK(revision_no=1),
 body TEXT NOT NULL CHECK(char_length(btrim(body)) BETWEEN 1 AND 2000),created_at TIMESTAMPTZ(6) NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(comment_id,revision_no)
);
ALTER TABLE comments ADD CONSTRAINT comments_revision FOREIGN KEY(id,revision_no) REFERENCES comment_revisions(comment_id,revision_no) DEFERRABLE INITIALLY DEFERRED;
CREATE TABLE comment_submission_keys (
 author_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,key VARCHAR(128) NOT NULL,
 request_hash VARCHAR(64) NOT NULL,comment_id UUID NOT NULL REFERENCES comments(id) ON DELETE RESTRICT,
 expires_at TIMESTAMPTZ(6) NOT NULL,PRIMARY KEY(author_id,key)
);
CREATE TABLE comment_review_events (
 id UUID PRIMARY KEY DEFAULT gen_random_uuid(),comment_id UUID NOT NULL REFERENCES comments(id) ON DELETE RESTRICT,
 version INTEGER NOT NULL,action VARCHAR(10) NOT NULL CHECK(action IN ('approve','reject','hide','restore','withdraw')),
 from_state VARCHAR(16) NOT NULL,to_state VARCHAR(16) NOT NULL,reason VARCHAR(500) NOT NULL CHECK(char_length(btrim(reason)) BETWEEN 1 AND 500),
 actor_user_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,admin_id UUID REFERENCES admin_accounts(id) ON DELETE RESTRICT,
 request_id VARCHAR(64),created_at TIMESTAMPTZ(6) NOT NULL DEFAULT clock_timestamp(),UNIQUE(comment_id,version),
 CHECK((action='withdraw')=(admin_id IS NULL))
);
CREATE INDEX comments_post_roots ON comments(post_id,sequence) WHERE parent_id IS NULL;
CREATE INDEX comments_root_replies ON comments(post_id,root_id,sequence);
CREATE INDEX comments_owner ON comments(author_id,post_id,sequence);
CREATE INDEX comments_review_queue ON comments(status,sequence);
CREATE FUNCTION lumi_comment_guard() RETURNS trigger LANGUAGE plpgsql AS $$ DECLARE parent_root UUID; BEGIN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'COMMENT_HISTORY_IMMUTABLE'; END IF;
 IF TG_OP='INSERT' THEN
  IF NEW.status<>'PENDING_REVIEW' OR NEW.version<>1 OR NEW.published_at IS NOT NULL THEN RAISE EXCEPTION 'COMMENT_INITIAL_STATE'; END IF;
  IF NEW.parent_id IS NOT NULL THEN
   SELECT COALESCE(root_id,id) INTO parent_root FROM comments WHERE id=NEW.parent_id AND post_id=NEW.post_id;
   IF parent_root IS DISTINCT FROM NEW.root_id OR NOT EXISTS(SELECT 1 FROM comments WHERE id=NEW.root_id AND parent_id IS NULL) THEN RAISE EXCEPTION 'COMMENT_REPLY_RELATION'; END IF;
  END IF;
 ELSE
  IF (NEW.id,NEW.sequence,NEW.post_id,NEW.author_id,NEW.parent_id,NEW.root_id,NEW.revision_no,NEW.created_at) IS DISTINCT FROM (OLD.id,OLD.sequence,OLD.post_id,OLD.author_id,OLD.parent_id,OLD.root_id,OLD.revision_no,OLD.created_at)
    OR NEW.version<>OLD.version+1 OR OLD.status='WITHDRAWN' OR NOT (
    (NEW.status IN ('PUBLISHED','REJECTED') AND OLD.status='PENDING_REVIEW') OR
    (NEW.status='HIDDEN' AND OLD.status<>'HIDDEN') OR
    (NEW.status='PENDING_REVIEW' AND OLD.status='HIDDEN') OR NEW.status='WITHDRAWN') THEN RAISE EXCEPTION 'COMMENT_STATE_CONFLICT'; END IF;
  IF OLD.published_at IS NOT NULL AND NEW.published_at IS DISTINCT FROM OLD.published_at THEN RAISE EXCEPTION 'COMMENT_PUBLICATION_IMMUTABLE'; END IF;
 END IF;
 RETURN NEW;
END; $$;
CREATE TRIGGER comment_guard BEFORE INSERT OR UPDATE OR DELETE ON comments FOR EACH ROW EXECUTE FUNCTION lumi_comment_guard();
CREATE FUNCTION lumi_comment_event_required() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM comment_review_events WHERE comment_id=NEW.id AND version=NEW.version AND from_state=OLD.status AND to_state=NEW.status) THEN RAISE EXCEPTION 'COMMENT_EVENT_REQUIRED'; END IF;RETURN NULL;
END; $$;
CREATE CONSTRAINT TRIGGER comment_event_required AFTER UPDATE ON comments DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION lumi_comment_event_required();
CREATE FUNCTION lumi_comment_history_guard() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'COMMENT_HISTORY_IMMUTABLE'; END; $$;
CREATE TRIGGER comment_revision_immutable BEFORE UPDATE OR DELETE ON comment_revisions FOR EACH ROW EXECUTE FUNCTION lumi_comment_history_guard();
CREATE TRIGGER comment_event_immutable BEFORE UPDATE OR DELETE ON comment_review_events FOR EACH ROW EXECUTE FUNCTION lumi_comment_history_guard();
ALTER TABLE admin_audit_events DROP CONSTRAINT admin_audit_events_action_check;
ALTER TABLE admin_audit_events ADD CONSTRAINT admin_audit_events_action_check CHECK(action IN ('ADMIN_PROVISIONED','ADMIN_LOGIN','ADMIN_REAUTH','ADMIN_LOGOUT','ADMIN_ACCESS_DENIED','PROFILE_REVIEW_APPROVED','PROFILE_REVIEW_REJECTED','POST_REVIEW_APPROVED','POST_REVIEW_REJECTED','POST_REVIEW_HIDDEN','POST_REVIEW_RESTORED','REPORT_CASE_UPDATED','RECOMMENDATION_UPDATED','COMMENT_REVIEWED'));
COMMIT;
