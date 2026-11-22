BEGIN;
CREATE TABLE catalog_correction_supplements (
 id UUID PRIMARY KEY DEFAULT gen_random_uuid(),correction_id UUID NOT NULL UNIQUE,
 owner_id UUID NOT NULL,expected_version INTEGER NOT NULL CHECK(expected_version=2),
 explanation TEXT NOT NULL CHECK(char_length(btrim(explanation)) BETWEEN 1 AND 2000),evidence_url TEXT NOT NULL,
 request_hash VARCHAR(64) NOT NULL CHECK(request_hash ~ '^[a-f0-9]{64}$'),
 created_at TIMESTAMPTZ(6) NOT NULL DEFAULT clock_timestamp(),
 FOREIGN KEY(owner_id,correction_id) REFERENCES catalog_corrections(owner_id,id) ON DELETE RESTRICT
);
CREATE TRIGGER catalog_correction_supplement_immutable BEFORE UPDATE OR DELETE ON catalog_correction_supplements FOR EACH ROW EXECUTE FUNCTION lumi_catalog_immutable();
CREATE FUNCTION lumi_catalog_correction_supplement_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE target_entry UUID; k catalog_correction_cases%ROWTYPE;
BEGIN
 SELECT entry_id INTO target_entry FROM catalog_corrections WHERE id=NEW.correction_id AND owner_id=NEW.owner_id;
 IF target_entry IS NULL THEN RAISE EXCEPTION 'CATALOG_CORRECTION_SUPPLEMENT_OWNER'; END IF;
 PERFORM id FROM catalog_entries WHERE id=target_entry FOR UPDATE;
 SELECT * INTO k FROM catalog_correction_cases WHERE correction_id=NEW.correction_id FOR UPDATE;
 IF k.state<>'NEEDS_INFO' OR k.version<>NEW.expected_version THEN RAISE EXCEPTION 'CATALOG_CORRECTION_SUPPLEMENT_CONFLICT'; END IF;
 NEW.created_at=greatest(clock_timestamp(),k.updated_at);RETURN NEW;
END; $$;
CREATE TRIGGER catalog_correction_supplement_guard BEFORE INSERT ON catalog_correction_supplements FOR EACH ROW EXECUTE FUNCTION lumi_catalog_correction_supplement_guard();

CREATE OR REPLACE FUNCTION lumi_catalog_correction_case_guard() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'CATALOG_CORRECTION_IMMUTABLE'; END IF;
 IF NEW.correction_id<>OLD.correction_id OR NEW.version<>OLD.version+1 OR NEW.updated_at<OLD.updated_at THEN RAISE EXCEPTION 'CATALOG_CORRECTION_CASE_CONFLICT'; END IF;
 IF NOT EXISTS(SELECT 1 FROM catalog_correction_decisions d WHERE d.correction_id=OLD.correction_id AND d.expected_version=OLD.version AND d.state=NEW.state AND d.public_result=NEW.public_result AND d.created_at=NEW.updated_at)
 AND NOT (OLD.state='NEEDS_INFO' AND NEW.state=OLD.state AND NEW.public_result IS NOT DISTINCT FROM OLD.public_result AND OLD.version=2 AND EXISTS(
  SELECT 1 FROM catalog_correction_supplements s WHERE s.correction_id=OLD.correction_id AND s.expected_version=OLD.version AND s.created_at=NEW.updated_at
 )) THEN RAISE EXCEPTION 'CATALOG_CORRECTION_CASE_CONFLICT'; END IF;
 RETURN NEW;
END; $$;
CREATE FUNCTION lumi_catalog_correction_supplement_apply() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 UPDATE catalog_correction_cases SET version=version+1,updated_at=NEW.created_at WHERE correction_id=NEW.correction_id;
 RETURN NEW;
END; $$;
CREATE TRIGGER catalog_correction_supplement_apply AFTER INSERT ON catalog_correction_supplements FOR EACH ROW EXECUTE FUNCTION lumi_catalog_correction_supplement_apply();

ALTER TABLE catalog_correction_decisions DROP CONSTRAINT catalog_correction_decisions_expected_version_check;
ALTER TABLE catalog_correction_decisions ADD CONSTRAINT catalog_correction_decisions_expected_version_check CHECK(expected_version BETWEEN 1 AND 3);
COMMIT;
