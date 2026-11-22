BEGIN;

-- Conditional checks preserve future non-email providers; email data is never auto-rewritten.
ALTER TABLE login_identities ADD CONSTRAINT email_identity_envelope CHECK (
  provider <> 'email' OR (
    char_length(encrypted_identifier) <= 415 AND encrypted_identifier !~ '[^A-Za-z0-9._-]' AND
    encrypted_identifier ~ '^lumi[.]e1[.](local|staging|production)[.][a-z0-9][a-z0-9_-]{0,15}[.][A-Za-z0-9_-]{16}[.][A-Za-z0-9_-]{2,255}[A-Za-z0-9_-]{0,84}[.][A-Za-z0-9_-]{21}[AQgw]$'));
ALTER TABLE login_identities ADD CONSTRAINT email_identity_lookup CHECK (
  provider <> 'email' OR (
    char_length(identifier_hmac) <= 95 AND identifier_hmac !~ '[^a-z0-9._-]' AND
    identifier_hmac ~ '^e1[.](local|staging|production)[.][a-z0-9][a-z0-9_-]{0,15}[.][0-9a-f]{64}$'));
ALTER TABLE login_identities ADD CONSTRAINT email_identity_namespace CHECK (
  provider <> 'email' OR split_part(encrypted_identifier,'.',3) = split_part(identifier_hmac,'.',2));
CREATE UNIQUE INDEX login_identities_one_email_per_user ON login_identities(user_id) WHERE provider='email';

CREATE FUNCTION guard_email_identity_write() RETURNS trigger
LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog, public AS $$
DECLARE account_status public."UserStatus"; deleted_time timestamptz;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF (OLD.provider='email' OR NEW.provider='email') AND
       ROW(NEW.id,NEW.user_id,NEW.provider,NEW.encrypted_identifier,NEW.identifier_hmac,NEW.created_at)
       IS DISTINCT FROM ROW(OLD.id,OLD.user_id,OLD.provider,OLD.encrypted_identifier,OLD.identifier_hmac,OLD.created_at) THEN
      RAISE EXCEPTION USING ERRCODE='P0001', MESSAGE='EMAIL_IDENTITY_IMMUTABLE';
    END IF;
  ELSIF NEW.provider='email' THEN
    IF current_setting('transaction_isolation') <> 'read committed' THEN
      RAISE EXCEPTION USING ERRCODE='P0001', MESSAGE='EMAIL_IDENTITY_ISOLATION_UNSUPPORTED';
    END IF;
    SELECT status,deleted_at INTO account_status,deleted_time FROM public.users WHERE id=NEW.user_id FOR UPDATE;
    IF NOT FOUND OR account_status <> 'ACTIVE' OR deleted_time IS NOT NULL THEN
      RAISE EXCEPTION USING ERRCODE='P0001', MESSAGE='EMAIL_IDENTITY_USER_UNAVAILABLE';
    END IF;
    NEW.created_at := statement_timestamp();
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER login_identities_email_guard BEFORE INSERT OR UPDATE ON login_identities
FOR EACH ROW EXECUTE FUNCTION guard_email_identity_write();

CREATE TABLE auth_email_challenges (
 id UUID PRIMARY KEY DEFAULT gen_random_uuid(), identifier_hmac TEXT NOT NULL, purpose VARCHAR(8) NOT NULL,
 code_hash VARCHAR(64) NOT NULL, created_at TIMESTAMPTZ(6) NOT NULL DEFAULT clock_timestamp(),
 expires_at TIMESTAMPTZ(6) NOT NULL, delivered_at TIMESTAMPTZ(6), consumed_at TIMESTAMPTZ(6), invalidated_at TIMESTAMPTZ(6),
 failed_attempts INTEGER NOT NULL DEFAULT 0,
 CONSTRAINT email_challenge_purpose CHECK(purpose IN ('REGISTER','LOGIN')),
 CONSTRAINT email_challenge_hash CHECK(char_length(code_hash)=64 AND code_hash !~ '[^0-9a-f]'),
 CONSTRAINT email_challenge_index CHECK(identifier_hmac ~ '^e1[.](local|staging|production)[.][a-z0-9][a-z0-9_-]{0,15}[.][0-9a-f]{64}$'
 AND identifier_hmac !~ '[^a-z0-9._-]'),
 CONSTRAINT email_challenge_attempts CHECK(failed_attempts BETWEEN 0 AND 5),
 CONSTRAINT email_challenge_lifetime CHECK(isfinite(created_at) AND isfinite(expires_at) AND expires_at>created_at AND expires_at<=created_at+interval '300 seconds')
);
CREATE INDEX auth_email_challenges_address_purpose_idx ON auth_email_challenges(identifier_hmac,purpose,created_at);
CREATE UNIQUE INDEX auth_email_challenges_active_idx ON auth_email_challenges(identifier_hmac,purpose) WHERE consumed_at IS NULL AND invalidated_at IS NULL;
CREATE TABLE auth_rate_events (
 id UUID PRIMARY KEY DEFAULT gen_random_uuid(), bucket VARCHAR(8) NOT NULL, bucket_key TEXT NOT NULL,
 created_at TIMESTAMPTZ(6) NOT NULL DEFAULT clock_timestamp(),
 CONSTRAINT auth_rate_bucket CHECK(bucket IN ('SOURCE','ADDRESS')),
 CONSTRAINT auth_rate_key CHECK(char_length(bucket_key) BETWEEN 1 AND 95 AND bucket_key !~ '[^a-z0-9._-]')
);
CREATE INDEX auth_rate_events_bucket_key_created_idx ON auth_rate_events(bucket,bucket_key,created_at);
COMMIT;
