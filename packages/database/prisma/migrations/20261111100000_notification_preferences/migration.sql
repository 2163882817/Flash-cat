BEGIN;
CREATE TABLE notification_preferences (
 owner_id UUID PRIMARY KEY REFERENCES users(id),
 reply_enabled BOOLEAN NOT NULL DEFAULT true,
 accepted_enabled BOOLEAN NOT NULL DEFAULT true,
 version INTEGER NOT NULL CHECK(version > 0),
 updated_at TIMESTAMPTZ(6) NOT NULL DEFAULT clock_timestamp()
);

CREATE FUNCTION lumi_notification_preferences_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'NOTIFICATION_PREFERENCES_IMMUTABLE_OWNER'; END IF;
 IF TG_OP='INSERT' THEN
  IF NEW.version<>1 THEN RAISE EXCEPTION 'NOTIFICATION_PREFERENCES_VERSION'; END IF;
 ELSE
  IF NEW.owner_id<>OLD.owner_id OR NEW.version::bigint<>OLD.version::bigint+1
   OR ROW(NEW.reply_enabled,NEW.accepted_enabled) IS NOT DISTINCT FROM ROW(OLD.reply_enabled,OLD.accepted_enabled)
  THEN RAISE EXCEPTION 'NOTIFICATION_PREFERENCES_VERSION'; END IF;
 END IF;
 NEW.updated_at=clock_timestamp();
 RETURN NEW;
END $$;
CREATE TRIGGER notification_preferences_guard BEFORE INSERT OR UPDATE OR DELETE ON notification_preferences
 FOR EACH ROW EXECUTE FUNCTION lumi_notification_preferences_guard();

CREATE FUNCTION lumi_skip_disabled_notification_tasks() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 UPDATE reply_notification_events SET state='SKIPPED'
 WHERE recipient_id=NEW.owner_id AND state='PENDING'
  AND ((kind='REPLY' AND NOT NEW.reply_enabled) OR (kind='ACCEPTED' AND NOT NEW.accepted_enabled));
 RETURN NEW;
END $$;
CREATE TRIGGER skip_disabled_notification_tasks AFTER INSERT OR UPDATE ON notification_preferences
 FOR EACH ROW EXECUTE FUNCTION lumi_skip_disabled_notification_tasks();

CREATE FUNCTION lumi_notification_event_preferences() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF EXISTS(SELECT 1 FROM notification_preferences preference WHERE preference.owner_id=NEW.recipient_id
  AND ((NEW.kind='REPLY' AND NOT preference.reply_enabled) OR (NEW.kind='ACCEPTED' AND NOT preference.accepted_enabled)))
 THEN NEW.state='SKIPPED'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER notification_event_preferences BEFORE INSERT ON reply_notification_events
 FOR EACH ROW EXECUTE FUNCTION lumi_notification_event_preferences();

CREATE FUNCTION lumi_inbox_preferences_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF EXISTS(SELECT 1 FROM notification_preferences preference JOIN reply_notification_events event ON event.recipient_id=preference.owner_id
  WHERE event.id=NEW.event_id AND ((event.kind='REPLY' AND NOT preference.reply_enabled) OR (event.kind='ACCEPTED' AND NOT preference.accepted_enabled)))
 THEN RAISE EXCEPTION 'NOTIFICATION_TYPE_DISABLED'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER inbox_preferences_guard BEFORE INSERT ON inbox_notifications
 FOR EACH ROW EXECUTE FUNCTION lumi_inbox_preferences_guard();
COMMIT;
