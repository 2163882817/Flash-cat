BEGIN;
CREATE TABLE admin_accounts (
 id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
 user_id UUID NOT NULL UNIQUE REFERENCES users(id) ON DELETE RESTRICT,
 login_name VARCHAR(48) NOT NULL UNIQUE CHECK(login_name ~ '^[a-z0-9][a-z0-9_.-]{2,47}$'),
 password_hash TEXT NOT NULL CHECK(password_hash ~ '^scrypt1\.[A-Za-z0-9_-]{22}\.[A-Za-z0-9_-]{43}$'),
 totp_secret_encrypted TEXT NOT NULL CHECK(totp_secret_encrypted LIKE 'a1.%'),
 totp_last_counter BIGINT NOT NULL DEFAULT -1 CHECK(totp_last_counter>=-1),
 credential_version INTEGER NOT NULL DEFAULT 1 CHECK(credential_version>=1),
 enabled BOOLEAN NOT NULL DEFAULT true,
 created_at TIMESTAMPTZ(6) NOT NULL DEFAULT clock_timestamp()
);
CREATE TABLE admin_sessions (
 id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
 admin_id UUID NOT NULL REFERENCES admin_accounts(id) ON DELETE RESTRICT,
 token_hash VARCHAR(64) NOT NULL UNIQUE CHECK(token_hash ~ '^[0-9a-f]{64}$'),
 credential_version INTEGER NOT NULL CHECK(credential_version>=1),
 created_at TIMESTAMPTZ(6) NOT NULL,
 expires_at TIMESTAMPTZ(6) NOT NULL,
 last_seen_at TIMESTAMPTZ(6) NOT NULL,
 mfa_verified_at TIMESTAMPTZ(6) NOT NULL,
 revoked_at TIMESTAMPTZ(6),
 CHECK(expires_at>created_at AND expires_at<=created_at+interval '8 hours'),
 CHECK(last_seen_at>=created_at AND last_seen_at<=expires_at),
 CHECK(mfa_verified_at>=created_at AND mfa_verified_at<=last_seen_at),
 CHECK(revoked_at IS NULL OR revoked_at>=created_at)
);
CREATE INDEX admin_sessions_account_idx ON admin_sessions(admin_id);
CREATE TABLE admin_auth_rate_events (
 id BIGSERIAL PRIMARY KEY,
 bucket VARCHAR(8) NOT NULL CHECK(bucket IN ('LOGIN','SOURCE')),
 bucket_key VARCHAR(64) NOT NULL CHECK(bucket_key ~ '^[0-9a-f]{64}$'),
 created_at TIMESTAMPTZ(6) NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX admin_auth_rate_bucket_idx ON admin_auth_rate_events(bucket,bucket_key,created_at);
CREATE TABLE admin_audit_events (
 id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
 event_sequence BIGSERIAL NOT NULL UNIQUE,
 admin_id UUID REFERENCES admin_accounts(id) ON DELETE RESTRICT,
 actor_user_id UUID REFERENCES users(id) ON DELETE RESTRICT,
 action VARCHAR(32) NOT NULL CHECK(action IN ('ADMIN_PROVISIONED','ADMIN_LOGIN','ADMIN_REAUTH','ADMIN_LOGOUT','ADMIN_ACCESS_DENIED')),
 outcome VARCHAR(8) NOT NULL CHECK(outcome IN ('SUCCESS','FAILURE','DENIED')),
 reason VARCHAR(500) NOT NULL CHECK(char_length(btrim(reason))>0),
 before_summary JSONB NOT NULL DEFAULT '{}' CHECK(jsonb_typeof(before_summary)='object'),
 after_summary JSONB NOT NULL DEFAULT '{}' CHECK(jsonb_typeof(after_summary)='object'),
 request_id VARCHAR(128),
 created_at TIMESTAMPTZ(6) NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX admin_audit_account_sequence_idx ON admin_audit_events(admin_id,event_sequence);
CREATE FUNCTION lumi_guard_admin_audit() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION USING ERRCODE='P0001',MESSAGE='ADMIN_AUDIT_IMMUTABLE'; END; $$;
CREATE TRIGGER admin_audit_immutable BEFORE UPDATE OR DELETE ON admin_audit_events FOR EACH ROW EXECUTE FUNCTION lumi_guard_admin_audit();
CREATE FUNCTION lumi_revoke_admin_for_user() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE subject uuid;
BEGIN
 IF TG_TABLE_NAME='users' THEN
   IF NEW.status='ACTIVE' AND NEW.deleted_at IS NULL THEN RETURN NEW; END IF;
   subject:=NEW.id;
 ELSIF TG_OP='DELETE' THEN subject:=OLD.user_id;
 ELSE subject:=NEW.user_id; END IF;
 UPDATE public.admin_sessions s SET revoked_at=greatest(clock_timestamp(),s.created_at)
 FROM public.admin_accounts a WHERE a.id=s.admin_id AND a.user_id=subject AND s.revoked_at IS NULL;
 IF TG_OP='DELETE' THEN RETURN OLD; END IF; RETURN NEW;
END; $$;
CREATE TRIGGER users_revoke_admin AFTER UPDATE OF status,deleted_at ON users FOR EACH ROW EXECUTE FUNCTION lumi_revoke_admin_for_user();
CREATE TRIGGER roles_revoke_admin AFTER INSERT OR UPDATE OR DELETE ON user_roles FOR EACH ROW EXECUTE FUNCTION lumi_revoke_admin_for_user();
CREATE FUNCTION lumi_revoke_admin_credentials() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
BEGIN
 UPDATE public.admin_sessions SET revoked_at=greatest(clock_timestamp(),created_at) WHERE admin_id=NEW.id AND revoked_at IS NULL;
 RETURN NEW;
END; $$;
CREATE TRIGGER credentials_revoke_admin AFTER UPDATE OF password_hash,totp_secret_encrypted,enabled,credential_version ON admin_accounts FOR EACH ROW EXECUTE FUNCTION lumi_revoke_admin_credentials();
CREATE FUNCTION lumi_guard_admin_account() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF (NEW.id,NEW.user_id,NEW.login_name,NEW.created_at) IS DISTINCT FROM (OLD.id,OLD.user_id,OLD.login_name,OLD.created_at)
 OR NEW.credential_version<OLD.credential_version
 OR ((NEW.password_hash,NEW.totp_secret_encrypted) IS DISTINCT FROM (OLD.password_hash,OLD.totp_secret_encrypted) AND NEW.credential_version<>OLD.credential_version+1)
 OR (NEW.totp_last_counter<OLD.totp_last_counter AND (NEW.totp_secret_encrypted=OLD.totp_secret_encrypted OR NEW.credential_version<=OLD.credential_version)) THEN
 RAISE EXCEPTION USING ERRCODE='P0001',MESSAGE='ADMIN_ACCOUNT_IMMUTABLE'; END IF;
 RETURN NEW;
END; $$;
CREATE TRIGGER admin_accounts_guard BEFORE UPDATE ON admin_accounts FOR EACH ROW EXECUTE FUNCTION lumi_guard_admin_account();
CREATE FUNCTION lumi_guard_admin_session() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF (NEW.id,NEW.admin_id,NEW.token_hash,NEW.credential_version,NEW.created_at,NEW.expires_at)
 IS DISTINCT FROM (OLD.id,OLD.admin_id,OLD.token_hash,OLD.credential_version,OLD.created_at,OLD.expires_at)
 OR NEW.last_seen_at<OLD.last_seen_at OR NEW.mfa_verified_at<OLD.mfa_verified_at
 OR (OLD.revoked_at IS NOT NULL AND NEW.revoked_at IS DISTINCT FROM OLD.revoked_at) THEN
 RAISE EXCEPTION USING ERRCODE='P0001',MESSAGE='ADMIN_SESSION_IMMUTABLE'; END IF;
 RETURN NEW;
END; $$;
CREATE TRIGGER admin_sessions_guard BEFORE UPDATE ON admin_sessions FOR EACH ROW EXECUTE FUNCTION lumi_guard_admin_session();
COMMIT;
