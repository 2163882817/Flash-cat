BEGIN;
CREATE TABLE analytics_client_events (
 actor_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
 event_id UUID NOT NULL,
 kind VARCHAR(16) NOT NULL CHECK(kind IN ('FEED_VIEWED','POST_VIEWED')),
 post_id UUID REFERENCES posts(id) ON DELETE RESTRICT,
 outcome VARCHAR(8) NOT NULL CHECK(outcome IN ('RECORDED','EXCLUDED')),
 occurred_at TIMESTAMPTZ(6) NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(actor_id,event_id),CHECK((kind='POST_VIEWED')=(post_id IS NOT NULL))
);
CREATE INDEX analytics_client_actor_rate ON analytics_client_events(actor_id,occurred_at);
CREATE FUNCTION lumi_client_event_immutable() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 RAISE EXCEPTION 'CLIENT_EVENT_IMMUTABLE';
END; $$;
CREATE TRIGGER analytics_client_immutable BEFORE UPDATE OR DELETE ON analytics_client_events FOR EACH ROW EXECUTE FUNCTION lumi_client_event_immutable();
CREATE VIEW analytics_current_client_events AS
 SELECT e.*,(e.occurred_at AT TIME ZONE 'Asia/Shanghai')::date AS business_day
 FROM analytics_client_events e JOIN users actor ON actor.id=e.actor_id
 WHERE e.outcome='RECORDED' AND actor.status='ACTIVE' AND actor.deleted_at IS NULL
 AND NOT EXISTS(SELECT 1 FROM analytics_account_exclusions x WHERE x.user_id=e.actor_id)
 AND (e.kind='FEED_VIEWED' OR EXISTS(
  SELECT 1 FROM analytics_eligible_posts eligible JOIN posts p ON p.id=eligible.id WHERE p.id=e.post_id
  AND NOT EXISTS(SELECT 1 FROM analytics_account_exclusions x WHERE x.user_id=p.author_id)
  AND NOT EXISTS(SELECT 1 FROM blocks b WHERE (b.blocker_id=e.actor_id AND b.blocked_id=p.author_id) OR (b.blocked_id=e.actor_id AND b.blocker_id=p.author_id))
 ));
COMMIT;
