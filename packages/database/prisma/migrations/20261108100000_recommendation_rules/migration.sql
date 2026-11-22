BEGIN;
CREATE TABLE recommendation_revisions (
 revision INTEGER PRIMARY KEY CHECK(revision>=1),
 weights JSONB NOT NULL CHECK(jsonb_typeof(weights)='object' AND weights ?& ARRAY['completeness','featured','decayPerDay']
  AND jsonb_typeof(weights->'completeness')='number' AND (weights->>'completeness')::numeric BETWEEN 0 AND 100 AND (weights->>'completeness')::numeric=trunc((weights->>'completeness')::numeric)
  AND jsonb_typeof(weights->'featured')='number' AND (weights->>'featured')::numeric BETWEEN 0 AND 1000 AND (weights->>'featured')::numeric=trunc((weights->>'featured')::numeric)
  AND jsonb_typeof(weights->'decayPerDay')='number' AND (weights->>'decayPerDay')::numeric BETWEEN 1 AND 100 AND (weights->>'decayPerDay')::numeric=trunc((weights->>'decayPerDay')::numeric)),
 featured JSONB NOT NULL CHECK(jsonb_typeof(featured)='array' AND jsonb_array_length(featured)<=30),
 reason VARCHAR(200) NOT NULL CHECK(length(trim(reason)) BETWEEN 1 AND 200),
 admin_id UUID REFERENCES admin_accounts(id) ON DELETE RESTRICT,
 updated_at TIMESTAMPTZ(6) NOT NULL DEFAULT clock_timestamp(),
 CHECK((revision=1 AND admin_id IS NULL) OR (revision>1 AND admin_id IS NOT NULL))
);
CREATE TABLE recommendation_head (
 id INTEGER PRIMARY KEY CHECK(id=1),
 revision INTEGER NOT NULL REFERENCES recommendation_revisions(revision) ON DELETE RESTRICT
);
INSERT INTO recommendation_revisions(revision,weights,featured,reason) VALUES(1,'{"completeness":20,"featured":120,"decayPerDay":5}','[]','系统初始规则：使用条件完整度、精选与时间衰减');
INSERT INTO recommendation_head(id,revision) VALUES(1,1);
CREATE FUNCTION lumi_recommendation_revision_guard() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF TG_OP<>'INSERT' THEN RAISE EXCEPTION 'RECOMMENDATION_HISTORY_IMMUTABLE'; END IF;
 IF NEW.revision<>(SELECT revision+1 FROM recommendation_head WHERE id=1 FOR UPDATE) THEN RAISE EXCEPTION 'RECOMMENDATION_REVISION_CONFLICT'; END IF;
 RETURN NEW;
END; $$;
CREATE TRIGGER recommendation_revision_guard BEFORE INSERT OR UPDATE OR DELETE ON recommendation_revisions FOR EACH ROW EXECUTE FUNCTION lumi_recommendation_revision_guard();
CREATE FUNCTION lumi_recommendation_head_guard() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF TG_OP<>'UPDATE' OR NEW.id<>OLD.id OR NEW.revision<>OLD.revision+1 THEN RAISE EXCEPTION 'RECOMMENDATION_HEAD_CONFLICT'; END IF;
 RETURN NEW;
END; $$;
CREATE TRIGGER recommendation_head_guard BEFORE INSERT OR UPDATE OR DELETE ON recommendation_head FOR EACH ROW EXECUTE FUNCTION lumi_recommendation_head_guard();
ALTER TABLE admin_audit_events DROP CONSTRAINT admin_audit_events_action_check;
ALTER TABLE admin_audit_events ADD CONSTRAINT admin_audit_events_action_check CHECK(action IN ('ADMIN_PROVISIONED','ADMIN_LOGIN','ADMIN_REAUTH','ADMIN_LOGOUT','ADMIN_ACCESS_DENIED','PROFILE_REVIEW_APPROVED','PROFILE_REVIEW_REJECTED','POST_REVIEW_APPROVED','POST_REVIEW_REJECTED','POST_REVIEW_HIDDEN','POST_REVIEW_RESTORED','REPORT_CASE_UPDATED','RECOMMENDATION_UPDATED'));
COMMIT;
