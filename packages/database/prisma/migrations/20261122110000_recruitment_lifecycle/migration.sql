ALTER TABLE recruitments ADD COLUMN expired_at timestamptz;
ALTER TABLE recruitments ADD COLUMN accepted_count integer NOT NULL DEFAULT 0;
UPDATE recruitments r SET accepted_count=(SELECT count(*) FROM recruitment_applications a
  WHERE a.recruitment_id=r.id AND a.status='APPROVED');
ALTER TABLE recruitments ADD CONSTRAINT recruitments_accepted_count_bounds CHECK (accepted_count>=0 AND accepted_count<total_slots);
CREATE INDEX recruitments_expiration_idx ON recruitments(deadline_at,id) WHERE closed_at IS NULL AND expired_at IS NULL;

CREATE TABLE recruitment_notification_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  recruitment_id uuid NOT NULL REFERENCES recruitments(id) ON DELETE RESTRICT,
  actor_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  recipient_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  kind text NOT NULL CHECK (kind IN ('RECRUITMENT_APPROVED','RECRUITMENT_MEMBER_JOINED','RECRUITMENT_MEMBER_LEFT','RECRUITMENT_CLOSED')),
  source_version integer NOT NULL,
  application_id uuid,
  state text NOT NULL DEFAULT 'PENDING' CHECK (state IN ('PENDING','DONE','SKIPPED')),
  attempts integer NOT NULL DEFAULT 0,
  next_attempt_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  last_error text,
  CHECK ((kind='RECRUITMENT_CLOSED')=(application_id IS NULL)),
  FOREIGN KEY (application_id,source_version) REFERENCES application_events(application_id,version) ON DELETE RESTRICT
);
CREATE UNIQUE INDEX recruitment_notification_application_key ON recruitment_notification_events(application_id,source_version,kind,recipient_id) WHERE application_id IS NOT NULL;
CREATE UNIQUE INDEX recruitment_notification_close_key ON recruitment_notification_events(recruitment_id,source_version,kind,recipient_id) WHERE application_id IS NULL;
CREATE INDEX recruitment_notification_queue_idx ON recruitment_notification_events(next_attempt_at,id) WHERE state='PENDING';

ALTER TABLE inbox_notifications ALTER COLUMN event_id DROP NOT NULL;
ALTER TABLE inbox_notifications ADD COLUMN recruitment_event_id uuid UNIQUE REFERENCES recruitment_notification_events(id) ON DELETE RESTRICT;
ALTER TABLE inbox_notifications ADD CONSTRAINT inbox_notification_event_kind CHECK ((event_id IS NOT NULL)<>(recruitment_event_id IS NOT NULL));

CREATE OR REPLACE FUNCTION lumi_inbox_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP='INSERT' THEN
    IF NEW.event_id IS NOT NULL THEN
      IF NOT EXISTS(SELECT 1 FROM reply_notification_events
        WHERE id=NEW.event_id AND recipient_id=NEW.owner_id AND NOT invalidated)
      THEN RAISE EXCEPTION 'INBOX_OWNER_MISMATCH'; END IF;
    ELSIF NOT EXISTS(SELECT 1 FROM recruitment_notification_events
      WHERE id=NEW.recruitment_event_id AND recipient_id=NEW.owner_id)
    THEN RAISE EXCEPTION 'INBOX_OWNER_MISMATCH'; END IF;
    RETURN NEW;
  END IF;
  IF TG_OP='DELETE' OR
    ROW(NEW.id,NEW.event_id,NEW.recruitment_event_id,NEW.owner_id,NEW.sequence,NEW.created_at)
      IS DISTINCT FROM ROW(OLD.id,OLD.event_id,OLD.recruitment_event_id,OLD.owner_id,OLD.sequence,OLD.created_at)
    OR (OLD.read_at IS NOT NULL AND NEW.read_at IS DISTINCT FROM OLD.read_at)
  THEN RAISE EXCEPTION 'INBOX_IMMUTABLE'; END IF;
  RETURN NEW;
END $$;
