BEGIN;
-- No real gameplay rules are seeded. These rows exist only after source verification.
CREATE TABLE gameplay_rule_locks (
 gameplay_id VARCHAR(64) PRIMARY KEY CHECK(gameplay_id ~ '^[a-z][a-z0-9_-]{0,63}$')
);
CREATE TABLE gameplay_rulesets (
 id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
 gameplay_id VARCHAR(64) NOT NULL REFERENCES gameplay_rule_locks(gameplay_id) ON DELETE RESTRICT,
 version INTEGER NOT NULL CHECK(version BETWEEN 1 AND 2147483646),
 definition JSONB NOT NULL CHECK(jsonb_typeof(definition)='object'),
 evidence JSONB NOT NULL CHECK(jsonb_typeof(evidence)='object'),
 published_at TIMESTAMPTZ(6) NOT NULL DEFAULT clock_timestamp(),
 UNIQUE(gameplay_id,version),
 CHECK((definition ?& ARRAY['schemaVersion','gameplayId','gameVersion','slots','maxCopiesPerEntry','buildFields']
  AND definition->>'schemaVersion'='1' AND definition->>'gameplayId'=gameplay_id
  AND jsonb_typeof(definition->'gameVersion') IN ('string','null')
  AND jsonb_typeof(definition->'slots')='array' AND jsonb_array_length(definition->'slots') BETWEEN 1 AND 64
  AND jsonb_typeof(definition->'buildFields')='array' AND jsonb_array_length(definition->'buildFields')<=32
  AND jsonb_typeof(definition->'maxCopiesPerEntry')='number'
  AND (definition->>'maxCopiesPerEntry')::integer BETWEEN 1 AND jsonb_array_length(definition->'slots')) IS TRUE),
 CHECK((evidence ?& ARRAY['sourceUrl','checkedAt','verifiedBy','reviewedBy','reason']
  AND evidence->>'sourceUrl' ~ '^https://[^[:space:]]+$'
  AND evidence->>'verifiedBy' ~ '^[a-z0-9][a-z0-9_.-]{2,47}$'
  AND evidence->>'reviewedBy' ~ '^[a-z0-9][a-z0-9_.-]{2,47}$'
  AND evidence->>'verifiedBy'<>evidence->>'reviewedBy'
  AND length(btrim(evidence->>'reason')) BETWEEN 1 AND 2000
  AND (evidence->>'checkedAt')::timestamptz<=published_at) IS TRUE)
);
CREATE FUNCTION lumi_ruleset_immutable() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 RAISE EXCEPTION 'RULESET_IMMUTABLE';
END; $$;
CREATE TRIGGER gameplay_ruleset_immutable BEFORE UPDATE OR DELETE ON gameplay_rulesets FOR EACH ROW EXECUTE FUNCTION lumi_ruleset_immutable();
CREATE TRIGGER gameplay_rule_lock_immutable BEFORE UPDATE OR DELETE ON gameplay_rule_locks FOR EACH ROW EXECUTE FUNCTION lumi_ruleset_immutable();
CREATE FUNCTION lumi_ruleset_publish_guard() RETURNS trigger LANGUAGE plpgsql AS $$ DECLARE previous_version INTEGER; BEGIN
 PERFORM gameplay_id FROM gameplay_rule_locks WHERE gameplay_id=NEW.gameplay_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'RULESET_UNAVAILABLE'; END IF;
 SELECT version INTO previous_version FROM gameplay_rulesets WHERE gameplay_id=NEW.gameplay_id ORDER BY version DESC LIMIT 1;
 IF NEW.version<>COALESCE(previous_version,0)+1 THEN RAISE EXCEPTION 'RULESET_CONFLICT'; END IF;
 IF (SELECT count(*) FROM jsonb_object_keys(NEW.definition))<>6
  OR (SELECT count(*) FROM jsonb_object_keys(NEW.evidence))<>5
  OR EXISTS(SELECT 1 FROM jsonb_array_elements(NEW.definition->'slots') slot
   WHERE NOT (jsonb_typeof(slot)='object' AND slot ?& ARRAY['key','label','required','allowedCharacters']
    AND slot->>'key' ~ '^[a-z][a-z0-9_-]{0,63}$' AND length(btrim(slot->>'label')) BETWEEN 1 AND 200
    AND jsonb_typeof(slot->'required')='boolean' AND jsonb_typeof(slot->'allowedCharacters')='array'
    AND jsonb_array_length(slot->'allowedCharacters') BETWEEN 1 AND 5000) IS TRUE)
  OR (SELECT count(*)<>count(DISTINCT slot->>'key') FROM jsonb_array_elements(NEW.definition->'slots') slot)
 THEN RAISE EXCEPTION 'RULESET_INVALID_SCHEMA'; END IF;
 RETURN NEW;
END; $$;
CREATE TRIGGER gameplay_ruleset_publish_guard BEFORE INSERT ON gameplay_rulesets FOR EACH ROW EXECUTE FUNCTION lumi_ruleset_publish_guard();
COMMIT;
