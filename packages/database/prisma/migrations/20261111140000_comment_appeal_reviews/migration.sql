BEGIN;
ALTER TABLE comment_appeals ADD COLUMN version INTEGER NOT NULL DEFAULT 1 CHECK(version BETWEEN 1 AND 2147483646);
CREATE INDEX comment_appeals_review_queue ON comment_appeals(status,sequence);
CREATE TABLE comment_appeal_reviews (
 appeal_id UUID PRIMARY KEY REFERENCES comment_appeals(id) ON DELETE RESTRICT,
 comment_id UUID NOT NULL REFERENCES comments(id) ON DELETE RESTRICT,
 reviewer_admin_id UUID NOT NULL REFERENCES admin_accounts(id) ON DELETE RESTRICT,
 reviewer_user_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
 action VARCHAR(8) NOT NULL CHECK(action IN ('uphold','overturn')),
 reason VARCHAR(500) NOT NULL CHECK(char_length(btrim(reason)) BETWEEN 1 AND 500),
 effect VARCHAR(24) NOT NULL CHECK(effect IN ('UNCHANGED','RETURNED_TO_REVIEW','UNCHANGED_LATER_STATE')),
 request_hash VARCHAR(64) NOT NULL CHECK(request_hash ~ '^[a-f0-9]{64}$'),
 expected_appeal_version INTEGER NOT NULL CHECK(expected_appeal_version BETWEEN 1 AND 2147483645),
 expected_comment_version INTEGER NOT NULL CHECK(expected_comment_version BETWEEN 1 AND 2147483646),
 restored_comment_version INTEGER,
 request_id VARCHAR(64),created_at TIMESTAMPTZ(6) NOT NULL DEFAULT clock_timestamp(),
 CHECK((action='uphold')=(effect='UNCHANGED')),
 CHECK((effect='RETURNED_TO_REVIEW')=(restored_comment_version IS NOT NULL)),
 CHECK(restored_comment_version IS NULL OR restored_comment_version=expected_comment_version+1),
 FOREIGN KEY(comment_id,restored_comment_version) REFERENCES comment_review_events(comment_id,version) DEFERRABLE INITIALLY DEFERRED
);
CREATE FUNCTION lumi_comment_appeal_review_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE a comment_appeals%ROWTYPE; c comments%ROWTYPE;
BEGIN
 IF TG_OP<>'INSERT' THEN RAISE EXCEPTION 'COMMENT_APPEAL_REVIEW_IMMUTABLE'; END IF;
 SELECT * INTO a FROM comment_appeals WHERE id=NEW.appeal_id;
 SELECT * INTO c FROM comments WHERE id=a.comment_id;
 IF NEW.comment_id IS DISTINCT FROM a.comment_id OR a.version<>NEW.expected_appeal_version OR c.version<>NEW.expected_comment_version
  OR a.status NOT IN ('SUBMITTED','PROCESSING') OR a.author_id=NEW.reviewer_user_id
  OR NOT EXISTS(SELECT 1 FROM admin_accounts WHERE id=NEW.reviewer_admin_id AND user_id=NEW.reviewer_user_id)
  OR EXISTS(SELECT 1 FROM comment_review_events WHERE comment_id=a.comment_id AND version<=a.decision_version AND admin_id IS NOT NULL AND (admin_id=NEW.reviewer_admin_id OR actor_user_id=NEW.reviewer_user_id))
 THEN RAISE EXCEPTION 'COMMENT_APPEAL_REVIEW_INDEPENDENCE'; END IF;
 IF NEW.action='overturn' AND (NEW.effect='RETURNED_TO_REVIEW') IS DISTINCT FROM (c.version=a.decision_version AND c.status IN ('REJECTED','HIDDEN'))
 THEN RAISE EXCEPTION 'COMMENT_APPEAL_REVIEW_EFFECT'; END IF;
 RETURN NEW;
END; $$;
CREATE TRIGGER comment_appeal_review_guard BEFORE INSERT OR UPDATE OR DELETE ON comment_appeal_reviews FOR EACH ROW EXECUTE FUNCTION lumi_comment_appeal_review_guard();
CREATE FUNCTION lumi_comment_appeal_outcome_required() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE a comment_appeals%ROWTYPE; r comment_appeal_reviews%ROWTYPE;
BEGIN
 IF TG_TABLE_NAME='comment_appeals' THEN SELECT * INTO a FROM comment_appeals WHERE id=NEW.id;
 ELSE SELECT * INTO a FROM comment_appeals WHERE id=NEW.appeal_id; END IF;
 SELECT * INTO r FROM comment_appeal_reviews WHERE appeal_id=a.id;
 IF NOT FOUND OR a.version<>r.expected_appeal_version+1
  OR a.status<>(CASE WHEN r.action='uphold' THEN 'UPHELD' ELSE 'OVERTURNED' END)
  OR a.result IS DISTINCT FROM (r.reason||E'\n'||CASE r.effect WHEN 'UNCHANGED' THEN '保留当前评论状态。' WHEN 'RETURNED_TO_REVIEW' THEN '评论已回到待审核，尚未公开。' ELSE '评论已有后续处理，保留当前状态。' END)
 THEN RAISE EXCEPTION 'COMMENT_APPEAL_OUTCOME_REQUIRED'; END IF;
 IF r.effect='RETURNED_TO_REVIEW' AND NOT EXISTS(SELECT 1 FROM comment_review_events WHERE comment_id=r.comment_id AND version=r.restored_comment_version AND action='restore' AND to_state='PENDING_REVIEW' AND admin_id=r.reviewer_admin_id AND actor_user_id=r.reviewer_user_id AND reason=r.reason)
 THEN RAISE EXCEPTION 'COMMENT_APPEAL_RESTORE_EVENT_REQUIRED'; END IF;
 RETURN NULL;
END; $$;
CREATE CONSTRAINT TRIGGER comment_appeal_outcome_required AFTER UPDATE ON comment_appeals DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION lumi_comment_appeal_outcome_required();
CREATE CONSTRAINT TRIGGER comment_appeal_review_outcome_required AFTER INSERT ON comment_appeal_reviews DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION lumi_comment_appeal_outcome_required();
CREATE FUNCTION lumi_comment_appeal_version_guard() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF TG_OP='INSERT' THEN IF NEW.version<>1 THEN RAISE EXCEPTION 'COMMENT_APPEAL_VERSION'; END IF;
 ELSIF OLD.status NOT IN ('SUBMITTED','PROCESSING') OR NEW.version<>OLD.version+1 OR NEW.status NOT IN ('UPHELD','OVERTURNED') THEN RAISE EXCEPTION 'COMMENT_APPEAL_FINAL'; END IF;
 RETURN NEW;
END; $$;
CREATE TRIGGER comment_appeal_version_guard BEFORE INSERT OR UPDATE ON comment_appeals FOR EACH ROW EXECUTE FUNCTION lumi_comment_appeal_version_guard();
ALTER TABLE admin_audit_events DROP CONSTRAINT admin_audit_events_action_check;
ALTER TABLE admin_audit_events ADD CONSTRAINT admin_audit_events_action_check CHECK(action IN ('ADMIN_PROVISIONED','ADMIN_LOGIN','ADMIN_REAUTH','ADMIN_LOGOUT','ADMIN_ACCESS_DENIED','PROFILE_REVIEW_APPROVED','PROFILE_REVIEW_REJECTED','POST_REVIEW_APPROVED','POST_REVIEW_REJECTED','POST_REVIEW_HIDDEN','POST_REVIEW_RESTORED','REPORT_CASE_UPDATED','RECOMMENDATION_UPDATED','COMMENT_REVIEWED','COMMENT_REPORT_UPDATED','COMMENT_APPEAL_REVIEWED'));
CREATE OR REPLACE FUNCTION lumi_comment_guard() RETURNS trigger LANGUAGE plpgsql AS $$ DECLARE parent_root UUID; BEGIN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'COMMENT_HISTORY_IMMUTABLE'; END IF;
 IF TG_OP='INSERT' THEN
  IF NEW.status<>'PENDING_REVIEW' OR NEW.version<>1 OR NEW.published_at IS NOT NULL THEN RAISE EXCEPTION 'COMMENT_INITIAL_STATE'; END IF;
  IF NEW.parent_id IS NOT NULL THEN
   SELECT COALESCE(root_id,id) INTO parent_root FROM comments WHERE id=NEW.parent_id AND post_id=NEW.post_id;
   IF parent_root IS DISTINCT FROM NEW.root_id OR NOT EXISTS(SELECT 1 FROM comments WHERE id=NEW.root_id AND parent_id IS NULL) THEN RAISE EXCEPTION 'COMMENT_REPLY_RELATION'; END IF;
  END IF;
 ELSE
  IF (NEW.id,NEW.sequence,NEW.post_id,NEW.author_id,NEW.parent_id,NEW.root_id,NEW.revision_no,NEW.created_at) IS DISTINCT FROM (OLD.id,OLD.sequence,OLD.post_id,OLD.author_id,OLD.parent_id,OLD.root_id,OLD.revision_no,OLD.created_at)
    OR NEW.version<>OLD.version+1 OR OLD.status='WITHDRAWN' OR NOT (
    (NEW.status IN ('PUBLISHED','REJECTED') AND OLD.status='PENDING_REVIEW') OR
    (NEW.status='HIDDEN' AND OLD.status<>'HIDDEN') OR
    (NEW.status='PENDING_REVIEW' AND OLD.status IN ('HIDDEN','REJECTED')) OR NEW.status='WITHDRAWN') THEN RAISE EXCEPTION 'COMMENT_STATE_CONFLICT'; END IF;
  IF OLD.published_at IS NOT NULL AND NEW.published_at IS DISTINCT FROM OLD.published_at THEN RAISE EXCEPTION 'COMMENT_PUBLICATION_IMMUTABLE'; END IF;
 END IF;
 RETURN NEW;
END; $$;
CREATE OR REPLACE FUNCTION lumi_comment_event_required() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM comment_review_events WHERE comment_id=NEW.id AND version=NEW.version AND from_state=OLD.status AND to_state=NEW.status) THEN RAISE EXCEPTION 'COMMENT_EVENT_REQUIRED'; END IF;
 IF OLD.status='REJECTED' AND NEW.status='PENDING_REVIEW' AND NOT EXISTS(SELECT 1 FROM comment_appeal_reviews WHERE comment_id=NEW.id AND restored_comment_version=NEW.version AND action='overturn' AND effect='RETURNED_TO_REVIEW') THEN RAISE EXCEPTION 'COMMENT_APPEAL_RESTORE_REQUIRED'; END IF;
 RETURN NULL;
END; $$;
COMMIT;
