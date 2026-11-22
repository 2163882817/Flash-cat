BEGIN;
CREATE TABLE reply_notification_events(id UUID PRIMARY KEY DEFAULT gen_random_uuid(),comment_id UUID NOT NULL REFERENCES comments(id),post_id UUID NOT NULL REFERENCES posts(id),actor_id UUID NOT NULL REFERENCES users(id),recipient_id UUID NOT NULL REFERENCES users(id),comment_version INTEGER NOT NULL,invalidated BOOLEAN NOT NULL DEFAULT false,state VARCHAR(12) NOT NULL DEFAULT 'PENDING' CHECK(state IN ('PENDING','DONE','SKIPPED')),attempts INTEGER NOT NULL DEFAULT 0,next_attempt_at TIMESTAMPTZ(6) NOT NULL DEFAULT clock_timestamp(),last_error VARCHAR(32),UNIQUE(comment_id,recipient_id),CHECK(actor_id<>recipient_id));
CREATE TABLE inbox_notifications(id UUID PRIMARY KEY DEFAULT gen_random_uuid(),event_id UUID NOT NULL UNIQUE REFERENCES reply_notification_events(id),owner_id UUID NOT NULL REFERENCES users(id),sequence BIGSERIAL NOT NULL UNIQUE,created_at TIMESTAMPTZ(6) NOT NULL DEFAULT clock_timestamp(),read_at TIMESTAMPTZ(6));
CREATE INDEX inbox_notifications_owner ON inbox_notifications(owner_id,sequence DESC);
CREATE INDEX reply_notification_pending ON reply_notification_events(next_attempt_at,id) WHERE state='PENDING';
CREATE FUNCTION lumi_enqueue_reply_notification() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF NEW.to_state='PUBLISHED' AND NEW.action='approve' THEN
 INSERT INTO reply_notification_events(comment_id,post_id,actor_id,recipient_id,comment_version)
 SELECT c.id,c.post_id,c.author_id,COALESCE(parent.author_id,p.author_id),NEW.version FROM comments c JOIN posts p ON p.id=c.post_id LEFT JOIN comments parent ON parent.id=c.parent_id
 JOIN users actor ON actor.id=c.author_id JOIN users recipient ON recipient.id=COALESCE(parent.author_id,p.author_id)
 WHERE c.id=NEW.comment_id AND c.status='PUBLISHED' AND actor.status='ACTIVE' AND actor.deleted_at IS NULL AND recipient.status='ACTIVE' AND recipient.deleted_at IS NULL AND NOT recipient.notifications_suspended AND c.author_id<>recipient.id
 AND NOT EXISTS(SELECT 1 FROM blocks b WHERE (b.blocker_id=recipient.id AND b.blocked_id IN (c.author_id,p.author_id)) OR (b.blocked_id=recipient.id AND b.blocker_id IN (c.author_id,p.author_id)))
 ON CONFLICT(comment_id,recipient_id) DO NOTHING;
 END IF;RETURN NEW;END $$;
CREATE TRIGGER enqueue_reply_notification AFTER INSERT ON comment_review_events FOR EACH ROW EXECUTE FUNCTION lumi_enqueue_reply_notification();
CREATE FUNCTION lumi_invalidate_reply_notification() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF TG_TABLE_NAME='blocks' THEN
 UPDATE reply_notification_events e SET invalidated=true,state=CASE WHEN e.state='PENDING' THEN 'SKIPPED' ELSE e.state END FROM posts p WHERE e.post_id=p.id AND NOT e.invalidated AND ((e.recipient_id=NEW.blocker_id AND NEW.blocked_id IN (e.actor_id,p.author_id)) OR (e.recipient_id=NEW.blocked_id AND NEW.blocker_id IN (e.actor_id,p.author_id)));
 ELSE
 IF NEW.status<>'ACTIVE' OR NEW.deleted_at IS NOT NULL OR NEW.notifications_suspended THEN UPDATE reply_notification_events e SET invalidated=true,state=CASE WHEN e.state='PENDING' THEN 'SKIPPED' ELSE e.state END WHERE NOT e.invalidated AND (e.recipient_id=NEW.id OR ((NEW.status<>'ACTIVE' OR NEW.deleted_at IS NOT NULL) AND (e.actor_id=NEW.id OR EXISTS(SELECT 1 FROM posts p WHERE p.id=e.post_id AND p.author_id=NEW.id))));END IF;
 END IF;RETURN NEW;END $$;
CREATE TRIGGER invalidate_reply_block AFTER INSERT ON blocks FOR EACH ROW EXECUTE FUNCTION lumi_invalidate_reply_notification();
CREATE TRIGGER invalidate_reply_user AFTER UPDATE OF status,deleted_at,notifications_suspended ON users FOR EACH ROW EXECUTE FUNCTION lumi_invalidate_reply_notification();
CREATE FUNCTION lumi_reply_event_guard() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF TG_OP='INSERT' THEN IF NOT EXISTS(SELECT 1 FROM comments c JOIN posts p ON p.id=c.post_id LEFT JOIN comments parent ON parent.id=c.parent_id JOIN comment_review_events review ON review.comment_id=c.id AND review.version=NEW.comment_version AND review.action='approve' AND review.to_state='PUBLISHED' WHERE c.id=NEW.comment_id AND c.post_id=NEW.post_id AND c.author_id=NEW.actor_id AND COALESCE(parent.author_id,p.author_id)=NEW.recipient_id) THEN RAISE EXCEPTION 'REPLY_EVENT_TARGET_MISMATCH';END IF;RETURN NEW;END IF;
 IF TG_OP='DELETE' OR ROW(NEW.id,NEW.comment_id,NEW.post_id,NEW.actor_id,NEW.recipient_id,NEW.comment_version) IS DISTINCT FROM ROW(OLD.id,OLD.comment_id,OLD.post_id,OLD.actor_id,OLD.recipient_id,OLD.comment_version) OR (OLD.invalidated AND NOT NEW.invalidated) THEN RAISE EXCEPTION 'REPLY_EVENT_IMMUTABLE';END IF;RETURN NEW;END $$;
CREATE TRIGGER reply_event_guard BEFORE INSERT OR UPDATE OR DELETE ON reply_notification_events FOR EACH ROW EXECUTE FUNCTION lumi_reply_event_guard();
CREATE FUNCTION lumi_inbox_guard() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF TG_OP='INSERT' THEN IF NOT EXISTS(SELECT 1 FROM reply_notification_events WHERE id=NEW.event_id AND recipient_id=NEW.owner_id AND NOT invalidated) THEN RAISE EXCEPTION 'INBOX_OWNER_MISMATCH';END IF;
 ELSIF TG_OP='DELETE' OR ROW(NEW.id,NEW.event_id,NEW.owner_id,NEW.sequence,NEW.created_at) IS DISTINCT FROM ROW(OLD.id,OLD.event_id,OLD.owner_id,OLD.sequence,OLD.created_at) OR (OLD.read_at IS NOT NULL AND NEW.read_at IS DISTINCT FROM OLD.read_at) THEN RAISE EXCEPTION 'INBOX_IMMUTABLE';END IF;RETURN NEW;END $$;
CREATE TRIGGER inbox_guard BEFORE INSERT OR UPDATE OR DELETE ON inbox_notifications FOR EACH ROW EXECUTE FUNCTION lumi_inbox_guard();
CREATE FUNCTION lumi_invalidate_reply_post() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF NEW.status<>'PUBLISHED' OR NEW.published_revision IS DISTINCT FROM OLD.published_revision THEN UPDATE reply_notification_events SET invalidated=true,state=CASE WHEN state='PENDING' THEN 'SKIPPED' ELSE state END WHERE post_id=NEW.id AND NOT invalidated;END IF;RETURN NEW;END $$;
CREATE TRIGGER invalidate_reply_post AFTER UPDATE OF status,published_revision ON posts FOR EACH ROW EXECUTE FUNCTION lumi_invalidate_reply_post();
COMMIT;
