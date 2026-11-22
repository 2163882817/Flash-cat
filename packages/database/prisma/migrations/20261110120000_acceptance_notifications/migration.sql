BEGIN;
ALTER TABLE reply_notification_events ADD COLUMN kind VARCHAR(12) NOT NULL DEFAULT 'REPLY' CHECK(kind IN ('REPLY','ACCEPTED'));
ALTER TABLE reply_notification_events ADD COLUMN resolution_event_id UUID UNIQUE REFERENCES question_resolution_events(id);
ALTER TABLE reply_notification_events ADD CONSTRAINT notification_event_kind CHECK((kind='REPLY' AND resolution_event_id IS NULL) OR (kind='ACCEPTED' AND resolution_event_id IS NOT NULL));
ALTER TABLE reply_notification_events DROP CONSTRAINT reply_notification_events_comment_id_recipient_id_key;
CREATE UNIQUE INDEX reply_notification_comment_recipient ON reply_notification_events(comment_id,recipient_id) WHERE kind='REPLY';
CREATE OR REPLACE FUNCTION lumi_enqueue_reply_notification() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF NEW.to_state='PUBLISHED' AND NEW.action='approve' THEN
 INSERT INTO reply_notification_events(comment_id,post_id,actor_id,recipient_id,comment_version)
 SELECT c.id,c.post_id,c.author_id,COALESCE(parent.author_id,p.author_id),NEW.version FROM comments c JOIN posts p ON p.id=c.post_id LEFT JOIN comments parent ON parent.id=c.parent_id
 JOIN users actor ON actor.id=c.author_id JOIN users recipient ON recipient.id=COALESCE(parent.author_id,p.author_id)
 WHERE c.id=NEW.comment_id AND c.status='PUBLISHED' AND actor.status='ACTIVE' AND actor.deleted_at IS NULL AND recipient.status='ACTIVE' AND recipient.deleted_at IS NULL AND NOT recipient.notifications_suspended AND c.author_id<>recipient.id
 AND NOT EXISTS(SELECT 1 FROM blocks b WHERE (b.blocker_id=recipient.id AND b.blocked_id IN (c.author_id,p.author_id)) OR (b.blocked_id=recipient.id AND b.blocker_id IN (c.author_id,p.author_id)))
 ON CONFLICT(comment_id,recipient_id) WHERE kind='REPLY' DO NOTHING;
 END IF;RETURN NEW;END $$;
CREATE OR REPLACE FUNCTION lumi_reply_event_guard() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF TG_OP='INSERT' THEN IF NEW.kind='ACCEPTED' THEN IF NOT EXISTS(SELECT 1 FROM question_resolution_events audit JOIN question_resolutions q ON q.post_id=audit.post_id AND q.version=audit.version JOIN posts p ON p.id=q.post_id JOIN comments c ON c.id=q.accepted_comment_id WHERE audit.id=NEW.resolution_event_id AND audit.action='ACCEPT' AND audit.resolved AND audit.accepted_comment_id=c.id AND audit.actor_id=p.author_id AND q.resolved AND p.type='QUESTION' AND c.status='PUBLISHED' AND c.id=NEW.comment_id AND c.post_id=NEW.post_id AND c.author_id=NEW.recipient_id AND p.author_id=NEW.actor_id AND c.version=NEW.comment_version) THEN RAISE EXCEPTION 'ACCEPTANCE_EVENT_TARGET_MISMATCH';END IF;RETURN NEW;END IF;IF NOT EXISTS(SELECT 1 FROM comments c JOIN posts p ON p.id=c.post_id LEFT JOIN comments parent ON parent.id=c.parent_id JOIN comment_review_events review ON review.comment_id=c.id AND review.version=NEW.comment_version AND review.action='approve' AND review.to_state='PUBLISHED' WHERE c.id=NEW.comment_id AND c.post_id=NEW.post_id AND c.author_id=NEW.actor_id AND COALESCE(parent.author_id,p.author_id)=NEW.recipient_id) THEN RAISE EXCEPTION 'REPLY_EVENT_TARGET_MISMATCH';END IF;RETURN NEW;END IF;
 IF TG_OP='DELETE' OR ROW(NEW.id,NEW.comment_id,NEW.post_id,NEW.actor_id,NEW.recipient_id,NEW.comment_version,NEW.kind,NEW.resolution_event_id) IS DISTINCT FROM ROW(OLD.id,OLD.comment_id,OLD.post_id,OLD.actor_id,OLD.recipient_id,OLD.comment_version,OLD.kind,OLD.resolution_event_id) OR (OLD.invalidated AND NOT NEW.invalidated) THEN RAISE EXCEPTION 'REPLY_EVENT_IMMUTABLE';END IF;RETURN NEW;END $$;

CREATE FUNCTION lumi_invalidate_acceptance_notification() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 UPDATE reply_notification_events SET invalidated=true,state=CASE WHEN state='PENDING' THEN 'SKIPPED' ELSE state END WHERE post_id=NEW.post_id AND kind='ACCEPTED' AND NOT invalidated;RETURN NEW;END $$;
CREATE TRIGGER invalidate_acceptance_notification AFTER UPDATE ON question_resolutions FOR EACH ROW EXECUTE FUNCTION lumi_invalidate_acceptance_notification();
CREATE FUNCTION lumi_enqueue_acceptance_notification() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF NEW.action='ACCEPT' AND NEW.resolved AND NEW.accepted_comment_id IS NOT NULL THEN
 INSERT INTO reply_notification_events(kind,resolution_event_id,comment_id,post_id,actor_id,recipient_id,comment_version)
 SELECT 'ACCEPTED',NEW.id,c.id,c.post_id,NEW.actor_id,c.author_id,c.version FROM comments c JOIN posts p ON p.id=c.post_id JOIN users recipient ON recipient.id=c.author_id JOIN users actor ON actor.id=NEW.actor_id
 WHERE c.id=NEW.accepted_comment_id AND c.post_id=NEW.post_id AND p.author_id=NEW.actor_id AND p.type='QUESTION' AND c.status='PUBLISHED' AND c.author_id<>NEW.actor_id AND actor.status='ACTIVE' AND actor.deleted_at IS NULL AND recipient.status='ACTIVE' AND recipient.deleted_at IS NULL AND NOT recipient.notifications_suspended
 AND NOT EXISTS(SELECT 1 FROM blocks b WHERE (b.blocker_id=c.author_id AND b.blocked_id=NEW.actor_id) OR (b.blocked_id=c.author_id AND b.blocker_id=NEW.actor_id))
 ON CONFLICT(resolution_event_id) DO NOTHING;
 END IF;RETURN NEW;END $$;
CREATE TRIGGER enqueue_acceptance_notification AFTER INSERT ON question_resolution_events FOR EACH ROW EXECUTE FUNCTION lumi_enqueue_acceptance_notification();
COMMIT;
