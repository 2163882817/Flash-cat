BEGIN;
CREATE TABLE post_review_cases (
 id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
 post_id UUID NOT NULL UNIQUE REFERENCES posts(id) ON DELETE RESTRICT,
 revision_no INTEGER NOT NULL DEFAULT 1 CHECK(revision_no=1),
 version INTEGER NOT NULL DEFAULT 1 CHECK(version>0),
 state VARCHAR(16) NOT NULL DEFAULT 'PENDING_REVIEW' CHECK(state IN ('PENDING_REVIEW','APPROVED','REJECTED','HIDDEN')),
 last_reason VARCHAR(500),
 last_admin_id UUID REFERENCES admin_accounts(id) ON DELETE RESTRICT,
 created_at TIMESTAMPTZ(6) NOT NULL DEFAULT clock_timestamp(),
 updated_at TIMESTAMPTZ(6) NOT NULL DEFAULT clock_timestamp(),
 FOREIGN KEY(post_id,revision_no) REFERENCES post_revisions(post_id,revision_no) DEFERRABLE INITIALLY DEFERRED,
 CHECK((version=1 AND state='PENDING_REVIEW' AND last_reason IS NULL AND last_admin_id IS NULL) OR
       (version>1 AND last_reason IS NOT NULL AND char_length(btrim(last_reason)) BETWEEN 1 AND 500 AND last_admin_id IS NOT NULL))
);
CREATE INDEX post_review_queue ON post_review_cases(state,id);
CREATE TABLE post_review_events (
 id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
 case_id UUID NOT NULL REFERENCES post_review_cases(id) ON DELETE RESTRICT,
 version INTEGER NOT NULL CHECK(version>1),
 action VARCHAR(8) NOT NULL CHECK(action IN ('approve','reject','hide','restore')),
 from_state VARCHAR(16) NOT NULL,
 to_state VARCHAR(16) NOT NULL,
 reason VARCHAR(500) NOT NULL CHECK(char_length(btrim(reason)) BETWEEN 1 AND 500),
 admin_id UUID NOT NULL REFERENCES admin_accounts(id) ON DELETE RESTRICT,
 created_at TIMESTAMPTZ(6) NOT NULL DEFAULT clock_timestamp(),
 request_id VARCHAR(128),
 UNIQUE(case_id,version),
 CHECK((action='approve' AND from_state='PENDING_REVIEW' AND to_state='APPROVED') OR
       (action='reject' AND from_state='PENDING_REVIEW' AND to_state='REJECTED') OR
       (action='hide' AND from_state IN ('PENDING_REVIEW','APPROVED','REJECTED') AND to_state='HIDDEN') OR
       (action='restore' AND from_state='HIDDEN' AND to_state='PENDING_REVIEW'))
);
CREATE FUNCTION lumi_guard_post_review_case() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'POST_REVIEW_CASE_IMMUTABLE'; END IF;
 IF TG_OP='INSERT' THEN
  IF NEW.version<>1 OR NEW.state<>'PENDING_REVIEW' OR NEW.last_reason IS NOT NULL OR NEW.last_admin_id IS NOT NULL THEN RAISE EXCEPTION 'POST_REVIEW_INITIAL_STATE_REQUIRED'; END IF;
  RETURN NEW;
 END IF;
 IF ROW(NEW.id,NEW.post_id,NEW.revision_no,NEW.created_at) IS DISTINCT FROM ROW(OLD.id,OLD.post_id,OLD.revision_no,OLD.created_at)
    OR NEW.version<>OLD.version+1 OR NOT (
      (OLD.state='PENDING_REVIEW' AND NEW.state IN ('APPROVED','REJECTED','HIDDEN')) OR
      (OLD.state IN ('APPROVED','REJECTED') AND NEW.state='HIDDEN') OR
      (OLD.state='HIDDEN' AND NEW.state='PENDING_REVIEW')) THEN RAISE EXCEPTION 'POST_REVIEW_CONFLICT'; END IF;
 RETURN NEW;
END; $$;
CREATE TRIGGER post_review_case_guard BEFORE INSERT OR UPDATE OR DELETE ON post_review_cases FOR EACH ROW EXECUTE FUNCTION lumi_guard_post_review_case();
CREATE FUNCTION lumi_guard_post_review_event() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE current_case post_review_cases%ROWTYPE; previous_state VARCHAR(16);
BEGIN
 IF TG_OP<>'INSERT' THEN RAISE EXCEPTION 'POST_REVIEW_EVENT_IMMUTABLE'; END IF;
 SELECT * INTO current_case FROM post_review_cases WHERE id=NEW.case_id FOR UPDATE;
 IF NOT FOUND OR current_case.version<>NEW.version OR current_case.state<>NEW.to_state
   OR current_case.last_reason IS DISTINCT FROM NEW.reason OR current_case.last_admin_id IS DISTINCT FROM NEW.admin_id THEN RAISE EXCEPTION 'POST_REVIEW_EVENT_MISMATCH'; END IF;
 IF NEW.version=2 THEN previous_state='PENDING_REVIEW';
 ELSE SELECT to_state INTO previous_state FROM post_review_events WHERE case_id=NEW.case_id AND version=NEW.version-1; END IF;
 IF previous_state IS NULL OR previous_state<>NEW.from_state THEN RAISE EXCEPTION 'POST_REVIEW_EVENT_CHAIN_REQUIRED'; END IF;
 RETURN NEW;
END; $$;
CREATE TRIGGER post_review_event_guard BEFORE INSERT OR UPDATE OR DELETE ON post_review_events FOR EACH ROW EXECUTE FUNCTION lumi_guard_post_review_event();
CREATE FUNCTION lumi_check_post_review_event() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM post_review_events e WHERE e.case_id=NEW.id AND e.version=NEW.version AND e.from_state=OLD.state
    AND e.to_state=NEW.state AND e.reason=NEW.last_reason AND e.admin_id=NEW.last_admin_id) THEN RAISE EXCEPTION 'POST_REVIEW_EVENT_REQUIRED'; END IF;
 RETURN NULL;
END; $$;
CREATE CONSTRAINT TRIGGER post_review_event_required AFTER UPDATE ON post_review_cases DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION lumi_check_post_review_event();
CREATE FUNCTION lumi_open_post_review_case() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.status='PENDING_REVIEW' THEN INSERT INTO post_review_cases(post_id,revision_no) VALUES(NEW.id,NEW.revision); END IF;
 RETURN NEW;
END; $$;
CREATE TRIGGER post_review_case_create AFTER INSERT ON posts FOR EACH ROW EXECUTE FUNCTION lumi_open_post_review_case();
INSERT INTO post_review_cases(post_id,revision_no,created_at,updated_at) SELECT id,revision,created_at,created_at FROM posts WHERE status='PENDING_REVIEW';
ALTER TABLE admin_audit_events DROP CONSTRAINT admin_audit_events_action_check;
ALTER TABLE admin_audit_events ADD CONSTRAINT admin_audit_events_action_check CHECK(action IN
 ('ADMIN_PROVISIONED','ADMIN_LOGIN','ADMIN_REAUTH','ADMIN_LOGOUT','ADMIN_ACCESS_DENIED','PROFILE_REVIEW_APPROVED','PROFILE_REVIEW_REJECTED',
  'POST_REVIEW_APPROVED','POST_REVIEW_REJECTED','POST_REVIEW_HIDDEN','POST_REVIEW_RESTORED'));
COMMIT;
