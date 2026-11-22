BEGIN;
CREATE TABLE catalog_edit_submissions (
 id UUID PRIMARY KEY DEFAULT gen_random_uuid(), entry_id UUID NOT NULL REFERENCES catalog_entries(id) ON DELETE RESTRICT,
 version INTEGER NOT NULL CHECK(version BETWEEN 1 AND 2147483646), base_revision_no INTEGER NOT NULL,
 admin_id UUID NOT NULL REFERENCES admin_accounts(id) ON DELETE RESTRICT,
 payload JSONB NOT NULL CHECK(jsonb_typeof(payload)='object'), reason TEXT NOT NULL CHECK(char_length(reason) BETWEEN 1 AND 1000),
 evidence_url TEXT NOT NULL, idempotency_key VARCHAR(128) NOT NULL, request_hash VARCHAR(64) NOT NULL CHECK(request_hash ~ '^[a-f0-9]{64}$'),
 created_at TIMESTAMPTZ(6) NOT NULL DEFAULT clock_timestamp(),
 UNIQUE(entry_id,version), UNIQUE(admin_id,idempotency_key),
 FOREIGN KEY(entry_id,base_revision_no) REFERENCES catalog_revisions(entry_id,revision_no) ON DELETE RESTRICT
);
CREATE INDEX catalog_edit_rate ON catalog_edit_submissions(admin_id,created_at);
CREATE TRIGGER catalog_edit_immutable BEFORE UPDATE OR DELETE ON catalog_edit_submissions FOR EACH ROW EXECUTE FUNCTION lumi_catalog_immutable();
CREATE FUNCTION lumi_catalog_edit_guard() RETURNS trigger LANGUAGE plpgsql AS $$ DECLARE last_version INTEGER; source_version INTEGER; BEGIN
 PERFORM id FROM catalog_entries WHERE id=NEW.entry_id FOR UPDATE;
 SELECT COALESCE(max(version),0) INTO last_version FROM catalog_edit_submissions WHERE entry_id=NEW.entry_id;
 SELECT max(revision_no) INTO source_version FROM catalog_revisions WHERE entry_id=NEW.entry_id;
 IF NEW.version<>last_version+1 OR NEW.base_revision_no IS DISTINCT FROM source_version THEN RAISE EXCEPTION 'CATALOG_EDIT_CONFLICT'; END IF;
 RETURN NEW;
END; $$;
CREATE TRIGGER catalog_edit_guard BEFORE INSERT ON catalog_edit_submissions FOR EACH ROW EXECUTE FUNCTION lumi_catalog_edit_guard();
ALTER TABLE admin_audit_events DROP CONSTRAINT admin_audit_events_action_check;
ALTER TABLE admin_audit_events ADD CONSTRAINT admin_audit_events_action_check CHECK(action IN ('ADMIN_PROVISIONED','ADMIN_LOGIN','ADMIN_REAUTH','ADMIN_LOGOUT','ADMIN_ACCESS_DENIED','PROFILE_REVIEW_APPROVED','PROFILE_REVIEW_REJECTED','POST_REVIEW_APPROVED','POST_REVIEW_REJECTED','POST_REVIEW_HIDDEN','POST_REVIEW_RESTORED','REPORT_CASE_UPDATED','RECOMMENDATION_UPDATED','COMMENT_REVIEWED','COMMENT_REPORT_UPDATED','COMMENT_APPEAL_REVIEWED','CATALOG_EDIT_SUBMITTED'));
COMMIT;
