BEGIN;
CREATE TABLE catalog_edit_reviews (
 id UUID PRIMARY KEY DEFAULT gen_random_uuid(), submission_id UUID NOT NULL UNIQUE REFERENCES catalog_edit_submissions(id) ON DELETE RESTRICT,
 reviewer_admin_id UUID NOT NULL REFERENCES admin_accounts(id) ON DELETE RESTRICT,
 action VARCHAR(7) NOT NULL CHECK(action IN ('approve','reject')), reason TEXT NOT NULL CHECK(char_length(reason) BETWEEN 1 AND 1000),
 request_hash VARCHAR(64) NOT NULL CHECK(request_hash ~ '^[a-f0-9]{64}$'), created_at TIMESTAMPTZ(6) NOT NULL DEFAULT clock_timestamp()
);
CREATE TRIGGER catalog_review_immutable BEFORE UPDATE OR DELETE ON catalog_edit_reviews FOR EACH ROW EXECUTE FUNCTION lumi_catalog_immutable();
CREATE FUNCTION lumi_catalog_review_guard() RETURNS trigger LANGUAGE plpgsql AS $$ DECLARE item catalog_edit_submissions%ROWTYPE; entry UUID; BEGIN
 SELECT entry_id INTO entry FROM catalog_edit_submissions WHERE id=NEW.submission_id;
 PERFORM id FROM catalog_entries WHERE id=entry FOR UPDATE;
 SELECT * INTO item FROM catalog_edit_submissions WHERE id=NEW.submission_id;
 IF item.id IS NULL OR item.version<>(SELECT max(version) FROM catalog_edit_submissions WHERE entry_id=item.entry_id)
  OR item.base_revision_no<>(SELECT max(revision_no) FROM catalog_revisions WHERE entry_id=item.entry_id) THEN RAISE EXCEPTION 'CATALOG_REVIEW_STALE'; END IF;
 IF EXISTS(SELECT 1 FROM catalog_edit_submissions s JOIN admin_accounts editor ON editor.id=s.admin_id
  JOIN admin_accounts reviewer ON reviewer.id=NEW.reviewer_admin_id
  WHERE s.entry_id=item.entry_id AND s.base_revision_no=item.base_revision_no AND s.version<=item.version AND editor.user_id=reviewer.user_id)
  THEN RAISE EXCEPTION 'CATALOG_REVIEW_NOT_INDEPENDENT'; END IF;
 RETURN NEW;
END; $$;
CREATE TRIGGER catalog_review_guard BEFORE INSERT ON catalog_edit_reviews FOR EACH ROW EXECUTE FUNCTION lumi_catalog_review_guard();
ALTER TABLE admin_audit_events DROP CONSTRAINT admin_audit_events_action_check;
ALTER TABLE admin_audit_events ADD CONSTRAINT admin_audit_events_action_check CHECK(action IN ('ADMIN_PROVISIONED','ADMIN_LOGIN','ADMIN_REAUTH','ADMIN_LOGOUT','ADMIN_ACCESS_DENIED','PROFILE_REVIEW_APPROVED','PROFILE_REVIEW_REJECTED','POST_REVIEW_APPROVED','POST_REVIEW_REJECTED','POST_REVIEW_HIDDEN','POST_REVIEW_RESTORED','REPORT_CASE_UPDATED','RECOMMENDATION_UPDATED','COMMENT_REVIEWED','COMMENT_REPORT_UPDATED','COMMENT_APPEAL_REVIEWED','CATALOG_EDIT_SUBMITTED','CATALOG_EDIT_REVIEWED'));
COMMIT;
