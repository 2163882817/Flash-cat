BEGIN;

CREATE TABLE post_like_notifications (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 post_id uuid NOT NULL REFERENCES posts(id),
 actor_id uuid NOT NULL REFERENCES users(id),
 recipient_id uuid NOT NULL REFERENCES users(id),
 bucket bigint NOT NULL,
 like_version integer NOT NULL,
 CHECK (actor_id<>recipient_id),
 UNIQUE (post_id,actor_id,bucket)
);
CREATE INDEX post_like_notifications_recipient_idx ON post_like_notifications(recipient_id,post_id,bucket);

CREATE TABLE post_review_notifications (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 case_id uuid NOT NULL REFERENCES post_review_cases(id),
 recipient_id uuid NOT NULL REFERENCES users(id),
 case_version integer NOT NULL,
 kind text NOT NULL CHECK (kind IN ('SYSTEM_POST_APPROVED','SYSTEM_POST_REJECTED')),
 UNIQUE (case_id,case_version)
);

ALTER TABLE notification_preferences
 ADD COLUMN like_enabled boolean NOT NULL DEFAULT true,
 ADD COLUMN recruitment_enabled boolean NOT NULL DEFAULT true,
 ADD COLUMN system_enabled boolean NOT NULL DEFAULT true,
 ADD COLUMN quiet_enabled boolean NOT NULL DEFAULT true,
 ADD COLUMN quiet_start text NOT NULL DEFAULT '22:00',
 ADD COLUMN quiet_end text NOT NULL DEFAULT '08:00',
 ADD COLUMN quiet_time_zone text NOT NULL DEFAULT 'Asia/Shanghai',
 ADD CONSTRAINT notification_quiet_times CHECK (
  quiet_start ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' AND quiet_end ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
  AND quiet_start<>quiet_end AND char_length(quiet_time_zone) BETWEEN 1 AND 64
 );
CREATE OR REPLACE FUNCTION lumi_notification_preferences_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'NOTIFICATION_PREFERENCES_IMMUTABLE_OWNER'; END IF;
 IF TG_OP='INSERT' THEN
  IF NEW.version<>1 THEN RAISE EXCEPTION 'NOTIFICATION_PREFERENCES_VERSION'; END IF;
 ELSE
  IF NEW.owner_id<>OLD.owner_id OR NEW.version::bigint<>OLD.version::bigint+1
   OR ROW(NEW.reply_enabled,NEW.accepted_enabled,NEW.event_enabled,NEW.like_enabled,NEW.recruitment_enabled,
     NEW.system_enabled,NEW.quiet_enabled,NEW.quiet_start,NEW.quiet_end,NEW.quiet_time_zone)
    IS NOT DISTINCT FROM ROW(OLD.reply_enabled,OLD.accepted_enabled,OLD.event_enabled,OLD.like_enabled,OLD.recruitment_enabled,
     OLD.system_enabled,OLD.quiet_enabled,OLD.quiet_start,OLD.quiet_end,OLD.quiet_time_zone)
  THEN RAISE EXCEPTION 'NOTIFICATION_PREFERENCES_VERSION'; END IF;
 END IF;
 NEW.updated_at=clock_timestamp();
 RETURN NEW;
END $$;

CREATE FUNCTION lumi_skip_disabled_recruitment_tasks() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NOT NEW.recruitment_enabled THEN
  UPDATE recruitment_notification_events SET state='SKIPPED',last_error=NULL
   WHERE recipient_id=NEW.owner_id AND state='PENDING';
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER skip_disabled_recruitment_tasks AFTER INSERT OR UPDATE OF recruitment_enabled ON notification_preferences
 FOR EACH ROW EXECUTE FUNCTION lumi_skip_disabled_recruitment_tasks();
CREATE FUNCTION lumi_skip_suppressed_recruitment_event() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF EXISTS(SELECT 1 FROM notification_preferences WHERE owner_id=NEW.recipient_id AND NOT recruitment_enabled)
 THEN NEW.state='SKIPPED'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER skip_suppressed_recruitment_event BEFORE INSERT ON recruitment_notification_events
 FOR EACH ROW EXECUTE FUNCTION lumi_skip_suppressed_recruitment_event();

ALTER TABLE inbox_notifications
 ADD COLUMN like_notification_id uuid UNIQUE REFERENCES post_like_notifications(id),
 ADD COLUMN review_notification_id uuid UNIQUE REFERENCES post_review_notifications(id);
ALTER TABLE inbox_notifications DROP CONSTRAINT inbox_notification_event_kind;
ALTER TABLE inbox_notifications ADD CONSTRAINT inbox_notification_event_kind CHECK (
 num_nonnulls(event_id,recruitment_event_id,community_event_notification_id,like_notification_id,review_notification_id)=1
);
CREATE OR REPLACE FUNCTION lumi_inbox_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP='INSERT' THEN
  IF NOT (
    EXISTS(SELECT 1 FROM reply_notification_events WHERE id=NEW.event_id AND recipient_id=NEW.owner_id AND NOT invalidated)
    OR EXISTS(SELECT 1 FROM recruitment_notification_events WHERE id=NEW.recruitment_event_id AND recipient_id=NEW.owner_id)
    OR EXISTS(SELECT 1 FROM community_event_notifications WHERE id=NEW.community_event_notification_id AND user_id=NEW.owner_id)
    OR EXISTS(SELECT 1 FROM post_like_notifications WHERE id=NEW.like_notification_id AND recipient_id=NEW.owner_id)
    OR EXISTS(SELECT 1 FROM post_review_notifications WHERE id=NEW.review_notification_id AND recipient_id=NEW.owner_id)
  ) THEN RAISE EXCEPTION 'INBOX_OWNER_MISMATCH'; END IF;
  RETURN NEW;
 END IF;
 IF TG_OP='DELETE' OR
  ROW(NEW.id,NEW.event_id,NEW.recruitment_event_id,NEW.community_event_notification_id,NEW.like_notification_id,
      NEW.review_notification_id,NEW.owner_id,NEW.sequence,NEW.created_at)
  IS DISTINCT FROM ROW(OLD.id,OLD.event_id,OLD.recruitment_event_id,OLD.community_event_notification_id,OLD.like_notification_id,
      OLD.review_notification_id,OLD.owner_id,OLD.sequence,OLD.created_at)
  OR (OLD.read_at IS NOT NULL AND NEW.read_at IS DISTINCT FROM OLD.read_at)
 THEN RAISE EXCEPTION 'INBOX_IMMUTABLE'; END IF;
 RETURN NEW;
END $$;

COMMIT;
