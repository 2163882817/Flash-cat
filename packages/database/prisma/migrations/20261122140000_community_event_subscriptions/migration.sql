BEGIN;

ALTER TABLE community_events ADD COLUMN cancelled_at timestamptz, ADD COLUMN cancellation_reason text;
ALTER TABLE community_events ADD CONSTRAINT community_events_cancellation_fields CHECK (
  (cancelled_at IS NULL AND cancellation_reason IS NULL)
  OR (cancelled_at IS NOT NULL AND publication IS NOT NULL AND cancellation_reason IS NOT NULL
    AND char_length(btrim(cancellation_reason)) BETWEEN 1 AND 500)
);

CREATE TABLE community_event_subscriptions (
  event_id uuid NOT NULL REFERENCES community_events(id) ON DELETE RESTRICT,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  reminder text CHECK (reminder IN ('BEFORE_START','BEFORE_END')),
  event_version integer NOT NULL CHECK (event_version>0),
  target_at timestamptz,
  version integer NOT NULL CHECK (version>0),
  PRIMARY KEY (event_id,user_id),
  CHECK (reminder IS NOT NULL OR target_at IS NULL)
);
CREATE INDEX community_event_subscriptions_schedule_idx ON community_event_subscriptions(target_at,event_id,user_id)
  WHERE reminder IS NOT NULL AND target_at IS NOT NULL;

CREATE FUNCTION lumi_event_reminder_target(publication jsonb, reminder text)
RETURNS timestamptz LANGUAGE sql STABLE AS $$
  SELECT CASE reminder WHEN 'BEFORE_START' THEN (publication->>'startsAt')::timestamptz
    WHEN 'BEFORE_END' THEN (publication->>'endsAt')::timestamptz END;
$$;

CREATE TABLE community_event_notifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id uuid NOT NULL REFERENCES community_events(id) ON DELETE RESTRICT,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  event_version integer NOT NULL CHECK (event_version>0),
  kind text NOT NULL CHECK (kind IN ('EVENT_START_REMINDER','EVENT_END_REMINDER','EVENT_CANCELLED')),
  UNIQUE(event_id,user_id,kind)
);

ALTER TABLE notification_preferences ADD COLUMN event_enabled boolean NOT NULL DEFAULT true;
CREATE OR REPLACE FUNCTION lumi_notification_preferences_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'NOTIFICATION_PREFERENCES_IMMUTABLE_OWNER'; END IF;
 IF TG_OP='INSERT' THEN
  IF NEW.version<>1 THEN RAISE EXCEPTION 'NOTIFICATION_PREFERENCES_VERSION'; END IF;
 ELSE
  IF NEW.owner_id<>OLD.owner_id OR NEW.version::bigint<>OLD.version::bigint+1
   OR ROW(NEW.reply_enabled,NEW.accepted_enabled,NEW.event_enabled)
     IS NOT DISTINCT FROM ROW(OLD.reply_enabled,OLD.accepted_enabled,OLD.event_enabled)
  THEN RAISE EXCEPTION 'NOTIFICATION_PREFERENCES_VERSION'; END IF;
 END IF;
 NEW.updated_at=clock_timestamp();
 RETURN NEW;
END $$;

ALTER TABLE inbox_notifications ADD COLUMN community_event_notification_id uuid UNIQUE REFERENCES community_event_notifications(id) ON DELETE RESTRICT;
ALTER TABLE inbox_notifications DROP CONSTRAINT inbox_notification_event_kind;
ALTER TABLE inbox_notifications ADD CONSTRAINT inbox_notification_event_kind
  CHECK (num_nonnulls(event_id,recruitment_event_id,community_event_notification_id)=1);
CREATE OR REPLACE FUNCTION lumi_inbox_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP='INSERT' THEN
    IF NEW.event_id IS NOT NULL THEN
      IF NOT EXISTS(SELECT 1 FROM reply_notification_events
        WHERE id=NEW.event_id AND recipient_id=NEW.owner_id AND NOT invalidated)
      THEN RAISE EXCEPTION 'INBOX_OWNER_MISMATCH'; END IF;
    ELSIF NEW.recruitment_event_id IS NOT NULL THEN
      IF NOT EXISTS(SELECT 1 FROM recruitment_notification_events WHERE id=NEW.recruitment_event_id AND recipient_id=NEW.owner_id)
      THEN RAISE EXCEPTION 'INBOX_OWNER_MISMATCH'; END IF;
    ELSIF NOT EXISTS(SELECT 1 FROM community_event_notifications
      WHERE id=NEW.community_event_notification_id AND user_id=NEW.owner_id)
    THEN RAISE EXCEPTION 'INBOX_OWNER_MISMATCH'; END IF;
    RETURN NEW;
  END IF;
  IF TG_OP='DELETE' OR
    ROW(NEW.id,NEW.event_id,NEW.recruitment_event_id,NEW.community_event_notification_id,NEW.owner_id,NEW.sequence,NEW.created_at)
      IS DISTINCT FROM ROW(OLD.id,OLD.event_id,OLD.recruitment_event_id,OLD.community_event_notification_id,OLD.owner_id,OLD.sequence,OLD.created_at)
    OR (OLD.read_at IS NOT NULL AND NEW.read_at IS DISTINCT FROM OLD.read_at)
  THEN RAISE EXCEPTION 'INBOX_IMMUTABLE'; END IF;
  RETURN NEW;
END $$;

ALTER TABLE admin_audit_events DROP CONSTRAINT admin_audit_events_action_check;
ALTER TABLE admin_audit_events ADD CONSTRAINT admin_audit_events_action_check CHECK(action IN (
  'ADMIN_PROVISIONED','ADMIN_LOGIN','ADMIN_REAUTH','ADMIN_LOGOUT','ADMIN_ACCESS_DENIED',
  'PROFILE_REVIEW_APPROVED','PROFILE_REVIEW_REJECTED','POST_REVIEW_APPROVED','POST_REVIEW_REJECTED',
  'POST_REVIEW_HIDDEN','POST_REVIEW_RESTORED','REPORT_CASE_UPDATED','RECOMMENDATION_UPDATED',
  'COMMENT_REVIEWED','COMMENT_REPORT_UPDATED','COMMENT_APPEAL_REVIEWED','CATALOG_EDIT_SUBMITTED',
  'CATALOG_EDIT_REVIEWED','CATALOG_PUBLISHED','CATALOG_CORRECTION_DECIDED','LINEUP_REVIEWED',
  'RECRUITMENT_MESSAGE_REVIEWED','COMMUNITY_EVENT_DRAFT_SAVED','COMMUNITY_EVENT_PUBLISHED','COMMUNITY_EVENT_CANCELLED'
));

COMMIT;
