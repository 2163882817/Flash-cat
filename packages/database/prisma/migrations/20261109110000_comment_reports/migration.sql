BEGIN;
CREATE TABLE comment_report_cases (
 id UUID PRIMARY KEY DEFAULT gen_random_uuid(),comment_id UUID NOT NULL,post_id UUID NOT NULL,revision_no INTEGER NOT NULL DEFAULT 1 CHECK(revision_no=1),
 version INTEGER NOT NULL DEFAULT 1 CHECK(version BETWEEN 1 AND 2147483646),
 status VARCHAR(16) NOT NULL DEFAULT 'SUBMITTED' CHECK(status IN ('SUBMITTED','PROCESSING','ACTIONED','NO_VIOLATION','CLOSED')),
 result VARCHAR(500),last_admin_id UUID REFERENCES admin_accounts(id),created_at TIMESTAMPTZ(6) NOT NULL DEFAULT clock_timestamp(),updated_at TIMESTAMPTZ(6) NOT NULL DEFAULT clock_timestamp(),
 FOREIGN KEY(comment_id,post_id) REFERENCES comments(id,post_id),FOREIGN KEY(comment_id,revision_no) REFERENCES comment_revisions(comment_id,revision_no),UNIQUE(id,comment_id,revision_no),
 CHECK((version=1 AND status='SUBMITTED' AND result IS NULL AND last_admin_id IS NULL) OR (version>1 AND result IS NOT NULL AND char_length(btrim(result)) BETWEEN 1 AND 500 AND last_admin_id IS NOT NULL))
);
CREATE UNIQUE INDEX comment_report_open_case ON comment_report_cases(comment_id,revision_no) WHERE status IN ('SUBMITTED','PROCESSING');
CREATE INDEX comment_report_queue ON comment_report_cases(status,id);
CREATE TABLE comment_reports (
 id UUID PRIMARY KEY DEFAULT gen_random_uuid(),case_id UUID NOT NULL,comment_id UUID NOT NULL,revision_no INTEGER NOT NULL DEFAULT 1,
 reporter_id UUID NOT NULL REFERENCES users(id),reason VARCHAR(24) NOT NULL CHECK(reason IN ('HARASSMENT','FRAUD','PRIVACY','COPYRIGHT','MISINFORMATION','SPAM','OTHER')),
 details VARCHAR(1000) NOT NULL,evidence VARCHAR(1000) NOT NULL,request_hash VARCHAR(64) NOT NULL CHECK(request_hash ~ '^[a-f0-9]{64}$'),created_at TIMESTAMPTZ(6) NOT NULL DEFAULT clock_timestamp(),
 FOREIGN KEY(case_id,comment_id,revision_no) REFERENCES comment_report_cases(id,comment_id,revision_no),UNIQUE(reporter_id,comment_id,revision_no)
);
CREATE INDEX comment_reports_owner ON comment_reports(reporter_id,id);
CREATE TABLE comment_report_submission_keys (
 reporter_id UUID NOT NULL REFERENCES users(id),key VARCHAR(128) NOT NULL,request_hash VARCHAR(64) NOT NULL CHECK(request_hash ~ '^[a-f0-9]{64}$'),report_id UUID NOT NULL REFERENCES comment_reports(id),
 created_at TIMESTAMPTZ(6) NOT NULL DEFAULT clock_timestamp(),expires_at TIMESTAMPTZ(6) NOT NULL,
 PRIMARY KEY(reporter_id,key),CHECK(expires_at=created_at+interval '24 hours'),CHECK(key ~ '^[A-Za-z0-9][A-Za-z0-9._:-]{15,127}$')
);
CREATE TABLE comment_report_events (
 id UUID PRIMARY KEY DEFAULT gen_random_uuid(),case_id UUID NOT NULL REFERENCES comment_report_cases(id),version INTEGER NOT NULL CHECK(version>1),
 from_state VARCHAR(16) NOT NULL,to_state VARCHAR(16) NOT NULL,result VARCHAR(500) NOT NULL CHECK(char_length(btrim(result)) BETWEEN 1 AND 500),
 admin_id UUID NOT NULL REFERENCES admin_accounts(id),request_id VARCHAR(128),created_at TIMESTAMPTZ(6) NOT NULL DEFAULT clock_timestamp(),UNIQUE(case_id,version),
 CHECK((from_state='SUBMITTED' AND to_state IN ('PROCESSING','ACTIONED','NO_VIOLATION','CLOSED')) OR (from_state='PROCESSING' AND to_state IN ('ACTIONED','NO_VIOLATION','CLOSED')))
);
CREATE TRIGGER comment_report_input_immutable BEFORE UPDATE OR DELETE ON comment_reports FOR EACH ROW EXECUTE FUNCTION lumi_publication_immutable();
CREATE TRIGGER comment_report_event_immutable BEFORE UPDATE OR DELETE ON comment_report_events FOR EACH ROW EXECUTE FUNCTION lumi_publication_immutable();
CREATE FUNCTION lumi_comment_report_case_guard() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'COMMENT_REPORT_CASE_IMMUTABLE'; END IF;
 IF TG_OP='INSERT' THEN IF NEW.version<>1 OR NEW.status<>'SUBMITTED' OR NEW.result IS NOT NULL OR NEW.last_admin_id IS NOT NULL THEN RAISE EXCEPTION 'COMMENT_REPORT_INITIAL_REQUIRED'; END IF;RETURN NEW; END IF;
 IF (NEW.id,NEW.comment_id,NEW.post_id,NEW.revision_no,NEW.created_at) IS DISTINCT FROM (OLD.id,OLD.comment_id,OLD.post_id,OLD.revision_no,OLD.created_at)
 OR NEW.version<>OLD.version+1 OR NOT ((OLD.status='SUBMITTED' AND NEW.status IN ('PROCESSING','ACTIONED','NO_VIOLATION','CLOSED')) OR (OLD.status='PROCESSING' AND NEW.status IN ('ACTIONED','NO_VIOLATION','CLOSED'))) THEN RAISE EXCEPTION 'COMMENT_REPORT_CASE_CONFLICT'; END IF;RETURN NEW;
END; $$;
CREATE TRIGGER comment_report_case_guard BEFORE INSERT OR UPDATE OR DELETE ON comment_report_cases FOR EACH ROW EXECUTE FUNCTION lumi_comment_report_case_guard();
CREATE FUNCTION lumi_comment_report_event_guard() RETURNS trigger LANGUAGE plpgsql AS $$ DECLARE c comment_report_cases%ROWTYPE;previous VARCHAR(16);BEGIN
 SELECT * INTO c FROM comment_report_cases WHERE id=NEW.case_id FOR UPDATE;
 IF NOT FOUND OR c.version<>NEW.version OR c.status<>NEW.to_state OR c.result IS DISTINCT FROM NEW.result OR c.last_admin_id IS DISTINCT FROM NEW.admin_id THEN RAISE EXCEPTION 'COMMENT_REPORT_EVENT_MISMATCH'; END IF;
 IF NEW.version=2 THEN previous='SUBMITTED';ELSE SELECT to_state INTO previous FROM comment_report_events WHERE case_id=NEW.case_id AND version=NEW.version-1;END IF;
 IF previous IS NULL OR previous<>NEW.from_state THEN RAISE EXCEPTION 'COMMENT_REPORT_EVENT_CHAIN'; END IF;RETURN NEW;
END; $$;
CREATE TRIGGER comment_report_event_guard BEFORE INSERT ON comment_report_events FOR EACH ROW EXECUTE FUNCTION lumi_comment_report_event_guard();
CREATE FUNCTION lumi_comment_report_event_required() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM comment_report_events WHERE case_id=NEW.id AND version=NEW.version AND from_state=OLD.status AND to_state=NEW.status AND result=NEW.result AND admin_id=NEW.last_admin_id) THEN RAISE EXCEPTION 'COMMENT_REPORT_EVENT_REQUIRED'; END IF;
 IF NEW.status='ACTIONED' AND NOT EXISTS(SELECT 1 FROM comments WHERE id=NEW.comment_id AND status IN ('HIDDEN','WITHDRAWN')) THEN RAISE EXCEPTION 'COMMENT_REPORT_ACTION_REQUIRES_HIDDEN'; END IF;RETURN NULL;
END; $$;
CREATE CONSTRAINT TRIGGER comment_report_event_required AFTER UPDATE ON comment_report_cases DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION lumi_comment_report_event_required();
ALTER TABLE admin_audit_events DROP CONSTRAINT admin_audit_events_action_check;
ALTER TABLE admin_audit_events ADD CONSTRAINT admin_audit_events_action_check CHECK(action IN ('ADMIN_PROVISIONED','ADMIN_LOGIN','ADMIN_REAUTH','ADMIN_LOGOUT','ADMIN_ACCESS_DENIED','PROFILE_REVIEW_APPROVED','PROFILE_REVIEW_REJECTED','POST_REVIEW_APPROVED','POST_REVIEW_REJECTED','POST_REVIEW_HIDDEN','POST_REVIEW_RESTORED','REPORT_CASE_UPDATED','RECOMMENDATION_UPDATED','COMMENT_REVIEWED','COMMENT_REPORT_UPDATED'));
COMMIT;
