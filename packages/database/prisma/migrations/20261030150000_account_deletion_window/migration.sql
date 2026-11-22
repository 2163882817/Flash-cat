BEGIN;

-- Account-level delivery gate, separate from future channel preferences.
ALTER TABLE users ADD COLUMN notifications_suspended BOOLEAN NOT NULL DEFAULT FALSE;

ALTER TABLE auth_email_challenges DROP CONSTRAINT email_challenge_purpose;
ALTER TABLE auth_email_challenges ADD CONSTRAINT email_challenge_purpose CHECK(purpose IN ('REGISTER','LOGIN','DELETE','RESTORE'));

CREATE TABLE account_deletion_requests (
 id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
 user_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
 requested_at TIMESTAMPTZ(6) NOT NULL DEFAULT clock_timestamp(),
 withdraw_until TIMESTAMPTZ(6) NOT NULL,
 withdrawn_at TIMESTAMPTZ(6),
 status VARCHAR(10) NOT NULL DEFAULT 'PENDING' CHECK(status IN ('PENDING','WITHDRAWN')),
 CONSTRAINT account_deletion_window CHECK(isfinite(requested_at) AND isfinite(withdraw_until) AND withdraw_until=requested_at+interval '7 days'),
 CONSTRAINT account_deletion_outcome CHECK((status='PENDING' AND withdrawn_at IS NULL) OR (status='WITHDRAWN' AND withdrawn_at>=requested_at AND withdrawn_at<withdraw_until))
);
CREATE UNIQUE INDEX account_deletion_one_pending ON account_deletion_requests(user_id) WHERE status='PENDING';
CREATE INDEX account_deletion_deadline ON account_deletion_requests(withdraw_until) WHERE status='PENDING';

CREATE FUNCTION lumi_guard_account_deletion() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
BEGIN
 IF TG_OP='DELETE' THEN
  RAISE EXCEPTION USING ERRCODE='P0001',MESSAGE='ACCOUNT_DELETION_IMMUTABLE';
 END IF;
 IF OLD.status<>'PENDING' OR NEW.status<>'WITHDRAWN' OR
    ROW(NEW.id,NEW.user_id,NEW.requested_at,NEW.withdraw_until) IS DISTINCT FROM ROW(OLD.id,OLD.user_id,OLD.requested_at,OLD.withdraw_until) THEN
  RAISE EXCEPTION USING ERRCODE='P0001',MESSAGE='ACCOUNT_DELETION_IMMUTABLE';
 END IF;
 RETURN NEW;
END; $$;
CREATE TRIGGER account_deletion_guard BEFORE UPDATE OR DELETE ON account_deletion_requests
FOR EACH ROW EXECUTE FUNCTION lumi_guard_account_deletion();

COMMIT;
