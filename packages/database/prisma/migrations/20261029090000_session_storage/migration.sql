BEGIN;

ALTER TABLE sessions ALTER COLUMN family_id SET DEFAULT gen_random_uuid();
ALTER TABLE sessions DROP CONSTRAINT sessions_user_id_fkey;
ALTER TABLE sessions ADD CONSTRAINT sessions_user_id_fkey FOREIGN KEY (user_id)
  REFERENCES users(id) ON DELETE RESTRICT ON UPDATE CASCADE;
CREATE INDEX sessions_user_id_device_id_idx ON sessions(user_id, device_id);

-- These constraints intentionally fail the migration on incompatible legacy data.
-- No silent rewriting of credentials, device identity or lifetime.
ALTER TABLE sessions ADD CONSTRAINT sessions_refresh_digest CHECK (
  char_length(refresh_hash) = 64 AND refresh_hash !~ '[^0-9a-f]');
ALTER TABLE sessions ADD CONSTRAINT sessions_device_uuid CHECK (
  char_length(device_id) = 36 AND device_id ~ '^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$');
ALTER TABLE sessions ADD CONSTRAINT sessions_ids_v4 CHECK (
  substr(id::text, 15, 1) = '4' AND substr(id::text, 20, 1) IN ('8','9','a','b') AND
  substr(family_id::text, 15, 1) = '4' AND substr(family_id::text, 20, 1) IN ('8','9','a','b'));
ALTER TABLE sessions ADD CONSTRAINT sessions_lifetime CHECK (
  isfinite(created_at) AND isfinite(expires_at) AND expires_at > created_at AND
  expires_at <= created_at + interval '2592000 seconds');
ALTER TABLE sessions ADD CONSTRAINT sessions_revocation_time CHECK (
  revoked_at IS NULL OR (isfinite(revoked_at) AND revoked_at >= created_at));

CREATE FUNCTION guard_session_write() RETURNS trigger
LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog, public AS $$
DECLARE account_status public."UserStatus"; deleted_time timestamptz;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF current_setting('transaction_isolation') <> 'read committed' THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'SESSION_ISOLATION_UNSUPPORTED';
    END IF;
    SELECT status, deleted_at INTO account_status, deleted_time FROM public.users
      WHERE id = NEW.user_id FOR UPDATE;
    IF NOT FOUND OR account_status <> 'ACTIVE' OR deleted_time IS NOT NULL THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'SESSION_USER_UNAVAILABLE';
    END IF;
    IF NEW.revoked_at IS NOT NULL THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'SESSION_INVALID_WRITE';
    END IF;
    NEW.created_at := statement_timestamp();
  ELSE
    IF ROW(NEW.id, NEW.user_id, NEW.device_id, NEW.family_id, NEW.refresh_hash, NEW.created_at, NEW.expires_at)
       IS DISTINCT FROM ROW(OLD.id, OLD.user_id, OLD.device_id, OLD.family_id, OLD.refresh_hash, OLD.created_at, OLD.expires_at)
       OR (OLD.revoked_at IS NOT NULL AND NEW.revoked_at IS DISTINCT FROM OLD.revoked_at) THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'SESSION_IMMUTABLE';
    END IF;
    IF OLD.revoked_at IS NULL AND NEW.revoked_at IS NOT NULL THEN
      NEW.revoked_at := greatest(statement_timestamp(), OLD.created_at);
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sessions_guard_write BEFORE INSERT OR UPDATE ON sessions
FOR EACH ROW EXECUTE FUNCTION guard_session_write();

-- All service revocations lock the user before sessions, matching INSERT and account updates.
CREATE FUNCTION lumi_revoke_sessions(p_user_id uuid, p_scope text, p_target uuid) RETURNS integer
LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog, public AS $$
DECLARE changed integer;
BEGIN
  IF current_setting('transaction_isolation') <> 'read committed' THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'SESSION_ISOLATION_UNSUPPORTED';
  END IF;
  IF p_user_id IS NULL OR p_scope IS NULL OR p_scope NOT IN ('SESSION','DEVICE','FAMILY','USER')
    OR (p_scope = 'USER' AND p_target IS NOT NULL) OR (p_scope <> 'USER' AND p_target IS NULL) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'SESSION_INVALID_WRITE';
  END IF;
  PERFORM id FROM public.users WHERE id = p_user_id FOR UPDATE;
  IF NOT FOUND THEN RETURN 0; END IF;
  UPDATE public.sessions SET revoked_at = statement_timestamp()
    WHERE user_id = p_user_id AND revoked_at IS NULL AND (
      p_scope = 'USER' OR (p_scope = 'SESSION' AND id = p_target) OR
      (p_scope = 'DEVICE' AND device_id = p_target::text) OR (p_scope = 'FAMILY' AND family_id = p_target));
  GET DIAGNOSTICS changed = ROW_COUNT;
  RETURN changed;
END;
$$;

CREATE FUNCTION revoke_unavailable_user_sessions() RETURNS trigger
LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog, public AS $$
BEGIN
  IF current_setting('transaction_isolation') <> 'read committed' THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'SESSION_ISOLATION_UNSUPPORTED';
  END IF;
  UPDATE public.sessions SET revoked_at = statement_timestamp()
    WHERE user_id = NEW.id AND revoked_at IS NULL;
  RETURN NEW;
END;
$$;
CREATE TRIGGER users_revoke_unavailable_sessions AFTER UPDATE OF status, deleted_at ON users
FOR EACH ROW WHEN (NEW.status <> 'ACTIVE' OR NEW.deleted_at IS NOT NULL)
EXECUTE FUNCTION revoke_unavailable_user_sessions();

CREATE FUNCTION lumi_read_usable_session(p_user_id uuid, p_session_id uuid) RETURNS SETOF public.sessions
LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog, public AS $$
BEGIN
  IF current_setting('transaction_isolation') <> 'read committed' THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'SESSION_ISOLATION_UNSUPPORTED';
  END IF;
  RETURN QUERY SELECT s.* FROM public.sessions s JOIN public.users u ON u.id = s.user_id
    WHERE s.user_id = p_user_id AND s.id = p_session_id AND s.revoked_at IS NULL
      AND s.expires_at > statement_timestamp() AND u.status = 'ACTIVE' AND u.deleted_at IS NULL;
END;
$$;

-- Existing unavailable accounts cannot retain sessions that would revive on restoration.
UPDATE sessions s SET revoked_at = statement_timestamp() FROM users u
  WHERE s.user_id = u.id AND s.revoked_at IS NULL AND (u.status <> 'ACTIVE' OR u.deleted_at IS NOT NULL);

COMMIT;
