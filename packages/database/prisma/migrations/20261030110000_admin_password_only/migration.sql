BEGIN;
-- Explicit product change: retain accounts/password hashes and replace the
-- former second-factor session timestamp with recent password verification.
DROP TRIGGER admin_accounts_guard ON admin_accounts;
DROP FUNCTION lumi_guard_admin_account();
DROP TRIGGER admin_sessions_guard ON admin_sessions;
DROP FUNCTION lumi_guard_admin_session();
DROP TRIGGER credentials_revoke_admin ON admin_accounts;

ALTER TABLE admin_accounts DROP COLUMN totp_secret_encrypted;
ALTER TABLE admin_accounts DROP COLUMN totp_last_counter;
ALTER TABLE admin_sessions RENAME COLUMN mfa_verified_at TO password_verified_at;

CREATE FUNCTION lumi_guard_admin_account() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF (NEW.id,NEW.user_id,NEW.login_name,NEW.created_at) IS DISTINCT FROM (OLD.id,OLD.user_id,OLD.login_name,OLD.created_at)
 OR NEW.credential_version<OLD.credential_version
 OR (NEW.password_hash IS DISTINCT FROM OLD.password_hash AND NEW.credential_version<>OLD.credential_version+1) THEN
 RAISE EXCEPTION USING ERRCODE='P0001',MESSAGE='ADMIN_ACCOUNT_IMMUTABLE'; END IF;
 RETURN NEW;
END; $$;
CREATE TRIGGER admin_accounts_guard BEFORE UPDATE ON admin_accounts FOR EACH ROW EXECUTE FUNCTION lumi_guard_admin_account();
CREATE TRIGGER credentials_revoke_admin AFTER UPDATE OF password_hash,enabled,credential_version ON admin_accounts FOR EACH ROW EXECUTE FUNCTION lumi_revoke_admin_credentials();

CREATE FUNCTION lumi_guard_admin_session() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF (NEW.id,NEW.admin_id,NEW.token_hash,NEW.credential_version,NEW.created_at,NEW.expires_at)
 IS DISTINCT FROM (OLD.id,OLD.admin_id,OLD.token_hash,OLD.credential_version,OLD.created_at,OLD.expires_at)
 OR NEW.last_seen_at<OLD.last_seen_at OR NEW.password_verified_at<OLD.password_verified_at
 OR (OLD.revoked_at IS NOT NULL AND NEW.revoked_at IS DISTINCT FROM OLD.revoked_at) THEN
 RAISE EXCEPTION USING ERRCODE='P0001',MESSAGE='ADMIN_SESSION_IMMUTABLE'; END IF;
 RETURN NEW;
END; $$;
CREATE TRIGGER admin_sessions_guard BEFORE UPDATE ON admin_sessions FOR EACH ROW EXECUTE FUNCTION lumi_guard_admin_session();
UPDATE admin_sessions SET revoked_at=greatest(clock_timestamp(),created_at) WHERE revoked_at IS NULL;
COMMIT;
