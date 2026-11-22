BEGIN;
CREATE TABLE comment_appeals (
 id UUID PRIMARY KEY DEFAULT gen_random_uuid(), sequence BIGINT GENERATED ALWAYS AS IDENTITY UNIQUE,
 comment_id UUID NOT NULL REFERENCES comments(id) ON DELETE RESTRICT,
 author_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
 decision_version INTEGER NOT NULL CHECK(decision_version BETWEEN 2 AND 2147483646),
 reason TEXT NOT NULL CHECK(char_length(btrim(reason)) BETWEEN 1 AND 1000),
 decision_reason VARCHAR(500) NOT NULL CHECK(char_length(btrim(decision_reason)) BETWEEN 1 AND 500),
 status VARCHAR(16) NOT NULL DEFAULT 'SUBMITTED' CHECK(status IN ('SUBMITTED','PROCESSING','UPHELD','OVERTURNED')),
 result TEXT CHECK(char_length(btrim(result)) BETWEEN 1 AND 1000),
 created_at TIMESTAMPTZ(6) NOT NULL DEFAULT clock_timestamp(), updated_at TIMESTAMPTZ(6) NOT NULL DEFAULT clock_timestamp(),
 UNIQUE(comment_id,decision_version),
 FOREIGN KEY(comment_id,decision_version) REFERENCES comment_review_events(comment_id,version) ON DELETE RESTRICT,
 CHECK((status IN ('UPHELD','OVERTURNED'))=(result IS NOT NULL))
);
CREATE INDEX comment_appeals_owner ON comment_appeals(author_id,sequence);
CREATE FUNCTION lumi_comment_appeal_guard() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'COMMENT_APPEAL_HISTORY_IMMUTABLE'; END IF;
 IF TG_OP='INSERT' THEN
  IF NEW.status<>'SUBMITTED' OR NEW.result IS NOT NULL OR NOT EXISTS(
   SELECT 1 FROM comments c JOIN comment_review_events e ON e.comment_id=c.id AND e.version=NEW.decision_version
   WHERE c.id=NEW.comment_id AND c.author_id=NEW.author_id AND c.version=NEW.decision_version
   AND c.status IN ('REJECTED','HIDDEN') AND e.to_state=c.status AND e.action IN ('reject','hide') AND e.reason=NEW.decision_reason
  ) THEN RAISE EXCEPTION 'COMMENT_APPEAL_DECISION_CONFLICT'; END IF;
 ELSE
  IF (NEW.id,NEW.sequence,NEW.comment_id,NEW.author_id,NEW.decision_version,NEW.reason,NEW.decision_reason,NEW.created_at)
   IS DISTINCT FROM (OLD.id,OLD.sequence,OLD.comment_id,OLD.author_id,OLD.decision_version,OLD.reason,OLD.decision_reason,OLD.created_at)
  THEN RAISE EXCEPTION 'COMMENT_APPEAL_HISTORY_IMMUTABLE'; END IF;
 END IF;
 RETURN NEW;
END; $$;
CREATE TRIGGER comment_appeal_guard BEFORE INSERT OR UPDATE OR DELETE ON comment_appeals FOR EACH ROW EXECUTE FUNCTION lumi_comment_appeal_guard();
COMMIT;
