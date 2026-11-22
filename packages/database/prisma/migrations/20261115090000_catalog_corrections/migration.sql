BEGIN;
CREATE TABLE catalog_corrections (
 id UUID PRIMARY KEY DEFAULT gen_random_uuid(),owner_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
 entry_id UUID NOT NULL,publication_id UUID NOT NULL,field VARCHAR(20) NOT NULL CHECK(field IN ('name','attributes','stage','category','acquisition','gameVersion','attack','defense','health','work')),
 proposed_value TEXT NOT NULL CHECK(char_length(proposed_value) BETWEEN 1 AND 4000),
 reason TEXT NOT NULL CHECK(char_length(reason) BETWEEN 1 AND 1000),evidence_url TEXT NOT NULL,
 request_hash VARCHAR(64) NOT NULL CHECK(request_hash ~ '^[a-f0-9]{64}$'),created_at TIMESTAMPTZ(6) NOT NULL DEFAULT clock_timestamp(),
 UNIQUE(owner_id,request_hash),UNIQUE(owner_id,id),
 FOREIGN KEY(entry_id,publication_id) REFERENCES catalog_publications(entry_id,id) ON DELETE RESTRICT
);
CREATE INDEX catalog_correction_owner_time ON catalog_corrections(owner_id,created_at);
CREATE TABLE catalog_correction_cases (
 correction_id UUID PRIMARY KEY REFERENCES catalog_corrections(id) ON DELETE RESTRICT,
 state VARCHAR(16) NOT NULL DEFAULT 'SUBMITTED' CHECK(state IN ('SUBMITTED','NEEDS_INFO','ACCEPTED','DECLINED','DUPLICATE')),
 public_result TEXT,version INTEGER NOT NULL DEFAULT 1 CHECK(version BETWEEN 1 AND 2147483646),
 updated_at TIMESTAMPTZ(6) NOT NULL DEFAULT clock_timestamp(),
 CHECK((state='SUBMITTED' AND public_result IS NULL) OR (state<>'SUBMITTED' AND char_length(public_result) BETWEEN 1 AND 2000 AND public_result IS NOT NULL))
);
CREATE TABLE catalog_correction_keys (
 owner_id UUID NOT NULL,key VARCHAR(128) NOT NULL,request_hash VARCHAR(64) NOT NULL CHECK(request_hash ~ '^[a-f0-9]{64}$'),correction_id UUID NOT NULL,created_at TIMESTAMPTZ(6) NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(owner_id,key),FOREIGN KEY(owner_id,correction_id) REFERENCES catalog_corrections(owner_id,id) ON DELETE RESTRICT
);
CREATE INDEX catalog_correction_key_rate ON catalog_correction_keys(owner_id,created_at);
CREATE TRIGGER catalog_correction_immutable BEFORE UPDATE OR DELETE ON catalog_corrections FOR EACH ROW EXECUTE FUNCTION lumi_catalog_immutable();
CREATE TRIGGER catalog_correction_key_immutable BEFORE UPDATE OR DELETE ON catalog_correction_keys FOR EACH ROW EXECUTE FUNCTION lumi_catalog_immutable();
CREATE FUNCTION lumi_catalog_correction_guard() RETURNS trigger LANGUAGE plpgsql AS $$ DECLARE current_id UUID; BEGIN
 SELECT published_publication_id INTO current_id FROM catalog_entries WHERE id=NEW.entry_id FOR UPDATE;
 IF current_id IS NULL OR NEW.publication_id IS DISTINCT FROM current_id THEN RAISE EXCEPTION 'CATALOG_CORRECTION_STALE'; END IF; RETURN NEW;
END; $$;
CREATE TRIGGER catalog_correction_guard BEFORE INSERT ON catalog_corrections FOR EACH ROW EXECUTE FUNCTION lumi_catalog_correction_guard();
CREATE FUNCTION lumi_catalog_correction_case_guard() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'CATALOG_CORRECTION_IMMUTABLE'; END IF;
 IF NEW.correction_id<>OLD.correction_id OR NEW.version<>OLD.version+1 OR NEW.updated_at<OLD.updated_at THEN RAISE EXCEPTION 'CATALOG_CORRECTION_CASE_CONFLICT'; END IF; RETURN NEW;
END; $$;
CREATE TRIGGER catalog_correction_case_guard BEFORE UPDATE OR DELETE ON catalog_correction_cases FOR EACH ROW EXECUTE FUNCTION lumi_catalog_correction_case_guard();
COMMIT;
