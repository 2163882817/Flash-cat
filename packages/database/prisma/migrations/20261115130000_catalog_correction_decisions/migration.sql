BEGIN;
CREATE TABLE catalog_correction_decisions (
 id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
 correction_id UUID NOT NULL REFERENCES catalog_corrections(id) ON DELETE RESTRICT,
 admin_id UUID NOT NULL REFERENCES admin_accounts(id) ON DELETE RESTRICT,
 expected_version INTEGER NOT NULL CHECK(expected_version BETWEEN 1 AND 2),
 state VARCHAR(16) NOT NULL CHECK(state IN ('NEEDS_INFO','ACCEPTED','DECLINED','DUPLICATE')),
 public_result TEXT NOT NULL CHECK(char_length(btrim(public_result)) BETWEEN 1 AND 2000),
 publication_id UUID REFERENCES catalog_publications(id) ON DELETE RESTRICT,
 duplicate_id UUID REFERENCES catalog_corrections(id) ON DELETE RESTRICT,
 request_hash VARCHAR(64) NOT NULL CHECK(request_hash ~ '^[a-f0-9]{64}$'),
 created_at TIMESTAMPTZ(6) NOT NULL DEFAULT clock_timestamp(),
 UNIQUE(correction_id,expected_version),
 CHECK((state='ACCEPTED')=(publication_id IS NOT NULL)),
 CHECK((state='DUPLICATE')=(duplicate_id IS NOT NULL)),
 CHECK(duplicate_id IS DISTINCT FROM correction_id),
 CHECK(expected_version=1 OR state<>'NEEDS_INFO')
);
CREATE TRIGGER catalog_correction_decision_immutable BEFORE UPDATE OR DELETE ON catalog_correction_decisions FOR EACH ROW EXECUTE FUNCTION lumi_catalog_immutable();

CREATE FUNCTION lumi_catalog_correction_decision_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE c catalog_corrections%ROWTYPE; k catalog_correction_cases%ROWTYPE; current_id UUID; old_payload JSONB; next_payload JSONB; old_version INTEGER; next_version INTEGER; next_entry UUID; actor UUID;
BEGIN
 SELECT * INTO c FROM catalog_corrections WHERE id=NEW.correction_id;
 SELECT published_publication_id INTO current_id FROM catalog_entries WHERE id=c.entry_id FOR UPDATE;
 SELECT * INTO k FROM catalog_correction_cases WHERE correction_id=c.id FOR UPDATE;
 SELECT user_id INTO actor FROM admin_accounts WHERE id=NEW.admin_id;
 IF actor=c.owner_id THEN RAISE EXCEPTION 'CATALOG_CORRECTION_SELF_REVIEW'; END IF;
 IF k.version<>NEW.expected_version OR k.state NOT IN ('SUBMITTED','NEEDS_INFO') OR (k.state='NEEDS_INFO' AND NEW.state='NEEDS_INFO') THEN RAISE EXCEPTION 'CATALOG_CORRECTION_DECISION_CONFLICT'; END IF;
 IF NEW.state='ACCEPTED' THEN
  SELECT s.payload,s.version INTO old_payload,old_version FROM catalog_publications p JOIN catalog_edit_submissions s ON s.id=p.submission_id WHERE p.id=c.publication_id;
  SELECT p.entry_id,s.payload,s.version INTO next_entry,next_payload,next_version FROM catalog_publications p JOIN catalog_edit_submissions s ON s.id=p.submission_id WHERE p.id=NEW.publication_id;
  IF next_entry IS DISTINCT FROM c.entry_id OR NEW.publication_id IS DISTINCT FROM current_id OR next_version<=old_version THEN RAISE EXCEPTION 'CATALOG_CORRECTION_PUBLICATION_REQUIRED'; END IF;
  IF c.field IN ('attack','defense','health','work') THEN
   IF (old_payload->'stats'->c.field) IS NOT DISTINCT FROM (next_payload->'stats'->c.field) THEN RAISE EXCEPTION 'CATALOG_CORRECTION_FIELD_UNCHANGED'; END IF;
  ELSIF (old_payload->c.field) IS NOT DISTINCT FROM (next_payload->c.field) THEN RAISE EXCEPTION 'CATALOG_CORRECTION_FIELD_UNCHANGED'; END IF;
 END IF;
 IF NEW.state='DUPLICATE' AND (EXISTS(SELECT 1 FROM catalog_correction_decisions WHERE duplicate_id=c.id) OR NOT EXISTS(SELECT 1 FROM catalog_corrections d JOIN catalog_correction_cases dk ON dk.correction_id=d.id WHERE d.id=NEW.duplicate_id AND d.id<>c.id AND d.entry_id=c.entry_id AND d.field=c.field AND dk.state<>'DUPLICATE')) THEN RAISE EXCEPTION 'CATALOG_CORRECTION_DUPLICATE_REQUIRED'; END IF;
 NEW.created_at=greatest(clock_timestamp(),k.updated_at);
 RETURN NEW;
END; $$;
CREATE TRIGGER catalog_correction_decision_guard BEFORE INSERT ON catalog_correction_decisions FOR EACH ROW EXECUTE FUNCTION lumi_catalog_correction_decision_guard();

CREATE OR REPLACE FUNCTION lumi_catalog_correction_case_guard() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'CATALOG_CORRECTION_IMMUTABLE'; END IF;
 IF NEW.correction_id<>OLD.correction_id OR NEW.version<>OLD.version+1 OR NEW.updated_at<OLD.updated_at OR NOT EXISTS(
  SELECT 1 FROM catalog_correction_decisions d WHERE d.correction_id=OLD.correction_id AND d.expected_version=OLD.version AND d.state=NEW.state AND d.public_result=NEW.public_result AND d.created_at=NEW.updated_at
 ) THEN RAISE EXCEPTION 'CATALOG_CORRECTION_CASE_CONFLICT'; END IF;
 RETURN NEW;
END; $$;
CREATE FUNCTION lumi_catalog_correction_decision_apply() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 UPDATE catalog_correction_cases SET state=NEW.state,public_result=NEW.public_result,version=version+1,updated_at=NEW.created_at WHERE correction_id=NEW.correction_id;
 RETURN NEW;
END; $$;
CREATE TRIGGER catalog_correction_decision_apply AFTER INSERT ON catalog_correction_decisions FOR EACH ROW EXECUTE FUNCTION lumi_catalog_correction_decision_apply();

ALTER TABLE admin_audit_events DROP CONSTRAINT admin_audit_events_action_check;
ALTER TABLE admin_audit_events ADD CONSTRAINT admin_audit_events_action_check CHECK(action IN ('ADMIN_PROVISIONED','ADMIN_LOGIN','ADMIN_REAUTH','ADMIN_LOGOUT','ADMIN_ACCESS_DENIED','PROFILE_REVIEW_APPROVED','PROFILE_REVIEW_REJECTED','POST_REVIEW_APPROVED','POST_REVIEW_REJECTED','POST_REVIEW_HIDDEN','POST_REVIEW_RESTORED','REPORT_CASE_UPDATED','RECOMMENDATION_UPDATED','COMMENT_REVIEWED','COMMENT_REPORT_UPDATED','COMMENT_APPEAL_REVIEWED','CATALOG_EDIT_SUBMITTED','CATALOG_EDIT_REVIEWED','CATALOG_PUBLISHED','CATALOG_CORRECTION_DECIDED'));
COMMIT;
