BEGIN;

ALTER TABLE account_deletion_requests ADD COLUMN completed_at TIMESTAMPTZ(6);
ALTER TABLE account_deletion_requests DROP CONSTRAINT account_deletion_requests_status_check;
ALTER TABLE account_deletion_requests ADD CONSTRAINT account_deletion_requests_status_check CHECK(status IN ('PENDING','WITHDRAWN','COMPLETED'));
ALTER TABLE account_deletion_requests DROP CONSTRAINT account_deletion_outcome;
ALTER TABLE account_deletion_requests ADD CONSTRAINT account_deletion_outcome CHECK(
  (status='PENDING' AND withdrawn_at IS NULL AND completed_at IS NULL)
  OR (status='WITHDRAWN' AND withdrawn_at>=requested_at AND withdrawn_at<withdraw_until AND completed_at IS NULL)
  OR (status='COMPLETED' AND withdrawn_at IS NULL AND completed_at>=withdraw_until)
);

CREATE OR REPLACE FUNCTION lumi_guard_account_deletion() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
BEGIN
 IF TG_OP='DELETE' THEN
  RAISE EXCEPTION USING ERRCODE='P0001',MESSAGE='ACCOUNT_DELETION_IMMUTABLE';
 END IF;
 IF OLD.status<>'PENDING' OR NEW.status NOT IN ('WITHDRAWN','COMPLETED') OR
    ROW(NEW.id,NEW.user_id,NEW.requested_at,NEW.withdraw_until) IS DISTINCT FROM ROW(OLD.id,OLD.user_id,OLD.requested_at,OLD.withdraw_until) THEN
  RAISE EXCEPTION USING ERRCODE='P0001',MESSAGE='ACCOUNT_DELETION_IMMUTABLE';
 END IF;
 RETURN NEW;
END; $$;

CREATE TABLE account_deletion_ledger (
 id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
 user_id UUID NOT NULL UNIQUE,
 request_id UUID NOT NULL REFERENCES account_deletion_requests(id) ON DELETE RESTRICT,
 finalized_at TIMESTAMPTZ(6) NOT NULL DEFAULT clock_timestamp(),
 replayed_at TIMESTAMPTZ(6),
 summary JSONB NOT NULL CHECK(jsonb_typeof(summary)='object')
);

CREATE FUNCTION lumi_guard_deletion_ledger() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'DELETION_LEDGER_IMMUTABLE'; END IF;
 IF (NEW.id,NEW.user_id,NEW.request_id,NEW.finalized_at) IS DISTINCT FROM (OLD.id,OLD.user_id,OLD.request_id,OLD.finalized_at) THEN
  RAISE EXCEPTION 'DELETION_LEDGER_IMMUTABLE';
 END IF;
 RETURN NEW;
END; $$;
CREATE TRIGGER deletion_ledger_guard BEFORE UPDATE OR DELETE ON account_deletion_ledger FOR EACH ROW EXECUTE FUNCTION lumi_guard_deletion_ledger();

CREATE TABLE user_data_exports (
 id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
 user_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
 payload_json JSONB NOT NULL CHECK(jsonb_typeof(payload_json)='object'),
 created_at TIMESTAMPTZ(6) NOT NULL DEFAULT clock_timestamp(),
 expires_at TIMESTAMPTZ(6) NOT NULL,
 downloaded_at TIMESTAMPTZ(6),
 CHECK(expires_at=created_at+interval '24 hours')
);
CREATE INDEX user_data_exports_owner ON user_data_exports(user_id,created_at DESC);

COMMIT;
