BEGIN;

-- Conditional checks preserve future non-phone providers; sms_cn data is never auto-rewritten.
ALTER TABLE login_identities ADD CONSTRAINT phone_identity_envelope CHECK (
  provider <> 'sms_cn' OR (
    char_length(encrypted_identifier) <= 91 AND encrypted_identifier !~ '[^A-Za-z0-9._-]' AND
    encrypted_identifier ~ '^lumi[.]p1[.](local|staging|production)[.][a-z0-9][a-z0-9_-]{0,15}[.][A-Za-z0-9_-]{16}[.][A-Za-z0-9_-]{14}[AEIMQUYcgkosw048][.][A-Za-z0-9_-]{21}[AQgw]$'));
ALTER TABLE login_identities ADD CONSTRAINT phone_identity_lookup CHECK (
  provider <> 'sms_cn' OR (
    char_length(identifier_hmac) <= 95 AND identifier_hmac !~ '[^a-z0-9._-]' AND
    identifier_hmac ~ '^p1[.](local|staging|production)[.][a-z0-9][a-z0-9_-]{0,15}[.][0-9a-f]{64}$'));
ALTER TABLE login_identities ADD CONSTRAINT phone_identity_namespace CHECK (
  provider <> 'sms_cn' OR split_part(encrypted_identifier,'.',3) = split_part(identifier_hmac,'.',2));
CREATE UNIQUE INDEX login_identities_one_phone_per_user ON login_identities(user_id) WHERE provider='sms_cn';

CREATE FUNCTION guard_phone_identity_write() RETURNS trigger
LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog, public AS $$
DECLARE account_status public."UserStatus"; deleted_time timestamptz;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF (OLD.provider='sms_cn' OR NEW.provider='sms_cn') AND
       ROW(NEW.id,NEW.user_id,NEW.provider,NEW.encrypted_identifier,NEW.identifier_hmac,NEW.created_at)
       IS DISTINCT FROM ROW(OLD.id,OLD.user_id,OLD.provider,OLD.encrypted_identifier,OLD.identifier_hmac,OLD.created_at) THEN
      RAISE EXCEPTION USING ERRCODE='P0001', MESSAGE='PHONE_IDENTITY_IMMUTABLE';
    END IF;
  ELSIF NEW.provider='sms_cn' THEN
    IF current_setting('transaction_isolation') <> 'read committed' THEN
      RAISE EXCEPTION USING ERRCODE='P0001', MESSAGE='PHONE_IDENTITY_ISOLATION_UNSUPPORTED';
    END IF;
    SELECT status,deleted_at INTO account_status,deleted_time FROM public.users WHERE id=NEW.user_id FOR UPDATE;
    IF NOT FOUND OR account_status <> 'ACTIVE' OR deleted_time IS NOT NULL THEN
      RAISE EXCEPTION USING ERRCODE='P0001', MESSAGE='PHONE_IDENTITY_USER_UNAVAILABLE';
    END IF;
    NEW.created_at := statement_timestamp();
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER login_identities_phone_guard BEFORE INSERT OR UPDATE ON login_identities
FOR EACH ROW EXECUTE FUNCTION guard_phone_identity_write();

COMMIT;
