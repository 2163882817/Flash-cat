BEGIN;

DROP INDEX sessions_family_id_idx;
CREATE UNIQUE INDEX sessions_family_id_key ON sessions(family_id);
CREATE TABLE session_refresh_tokens (
  id UUID NOT NULL DEFAULT gen_random_uuid(),
  session_id UUID NOT NULL,
  refresh_hash VARCHAR(64) NOT NULL,
  previous_token_id UUID,
  created_at TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  consumed_at TIMESTAMPTZ(6),
  CONSTRAINT session_refresh_tokens_pkey PRIMARY KEY (id)
);
CREATE UNIQUE INDEX session_refresh_tokens_refresh_hash_key ON session_refresh_tokens(refresh_hash);
CREATE UNIQUE INDEX session_refresh_tokens_previous_token_id_key ON session_refresh_tokens(previous_token_id);
CREATE INDEX session_refresh_tokens_session_id_idx ON session_refresh_tokens(session_id);
ALTER TABLE session_refresh_tokens ADD CONSTRAINT session_refresh_tokens_session_id_fkey FOREIGN KEY (session_id)
  REFERENCES sessions(id) ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE session_refresh_tokens ADD CONSTRAINT session_refresh_tokens_previous_token_id_fkey FOREIGN KEY (previous_token_id)
  REFERENCES session_refresh_tokens(id) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- Custom rotation rules (not represented by Prisma schema).
ALTER TABLE session_refresh_tokens ADD CONSTRAINT session_refresh_tokens_digest CHECK (
  char_length(refresh_hash) = 64 AND refresh_hash !~ '[^0-9a-f]');
ALTER TABLE session_refresh_tokens ADD CONSTRAINT session_refresh_tokens_id_v4 CHECK (
  substr(id::text,15,1)='4' AND substr(id::text,20,1) IN ('8','9','a','b'));
ALTER TABLE session_refresh_tokens ADD CONSTRAINT session_refresh_tokens_not_self CHECK (previous_token_id IS DISTINCT FROM id);
ALTER TABLE session_refresh_tokens ADD CONSTRAINT session_refresh_tokens_time CHECK (
  isfinite(created_at) AND (consumed_at IS NULL OR (isfinite(consumed_at) AND consumed_at >= created_at)));
CREATE UNIQUE INDEX session_refresh_tokens_one_head ON session_refresh_tokens(session_id) WHERE consumed_at IS NULL;
CREATE UNIQUE INDEX session_refresh_tokens_one_root ON session_refresh_tokens(session_id) WHERE previous_token_id IS NULL;

-- Preserve initial digests and creation time, including revoked/expired sessions.
INSERT INTO session_refresh_tokens(session_id,refresh_hash,created_at)
  SELECT id,refresh_hash,created_at FROM sessions;

CREATE FUNCTION guard_refresh_token_write() RETURNS trigger
LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog, public AS $$
DECLARE owned public.sessions%ROWTYPE; previous public.session_refresh_tokens%ROWTYPE;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION USING ERRCODE='P0001', MESSAGE='SESSION_IMMUTABLE';
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF ROW(NEW.id,NEW.session_id,NEW.refresh_hash,NEW.previous_token_id,NEW.created_at)
       IS DISTINCT FROM ROW(OLD.id,OLD.session_id,OLD.refresh_hash,OLD.previous_token_id,OLD.created_at)
       OR (OLD.consumed_at IS NOT NULL AND NEW.consumed_at IS DISTINCT FROM OLD.consumed_at) THEN
      RAISE EXCEPTION USING ERRCODE='P0001', MESSAGE='SESSION_IMMUTABLE';
    END IF;
    IF OLD.consumed_at IS NULL AND NEW.consumed_at IS NOT NULL THEN
      NEW.consumed_at := greatest(clock_timestamp(),OLD.created_at);
    END IF;
    RETURN NEW;
  END IF;
  IF current_setting('transaction_isolation') <> 'read committed' THEN
    RAISE EXCEPTION USING ERRCODE='P0001', MESSAGE='SESSION_ISOLATION_UNSUPPORTED';
  END IF;
  PERFORM u.id FROM public.users u JOIN public.sessions s ON s.user_id=u.id
    WHERE s.id=NEW.session_id AND u.status='ACTIVE' AND u.deleted_at IS NULL FOR UPDATE OF u;
  IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='P0001', MESSAGE='SESSION_USER_UNAVAILABLE'; END IF;
  SELECT * INTO owned FROM public.sessions s WHERE s.id=NEW.session_id FOR UPDATE;
  IF NOT FOUND OR owned.revoked_at IS NOT NULL OR NEW.consumed_at IS NOT NULL THEN
    RAISE EXCEPTION USING ERRCODE='P0001', MESSAGE='SESSION_INVALID_WRITE';
  END IF;
  NEW.created_at := greatest(clock_timestamp(),owned.created_at);
  IF NEW.previous_token_id IS NULL THEN
    IF NEW.refresh_hash <> owned.refresh_hash THEN
      RAISE EXCEPTION USING ERRCODE='P0001', MESSAGE='SESSION_INVALID_WRITE';
    END IF;
  ELSE
    SELECT * INTO previous FROM public.session_refresh_tokens t WHERE t.id=NEW.previous_token_id FOR UPDATE;
    IF NOT FOUND OR previous.session_id <> owned.id OR previous.consumed_at IS NULL THEN
      RAISE EXCEPTION USING ERRCODE='P0001', MESSAGE='SESSION_INVALID_WRITE';
    END IF;
    NEW.created_at := greatest(NEW.created_at,previous.consumed_at);
  END IF;
  IF owned.expires_at <= NEW.created_at THEN
    RAISE EXCEPTION USING ERRCODE='P0001', MESSAGE='SESSION_INVALID_WRITE';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER refresh_tokens_guard_write BEFORE INSERT OR UPDATE OR DELETE ON session_refresh_tokens
FOR EACH ROW EXECUTE FUNCTION guard_refresh_token_write();

CREATE FUNCTION seed_session_refresh_token() RETURNS trigger
LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog, public AS $$
BEGIN
  INSERT INTO public.session_refresh_tokens(session_id,refresh_hash) VALUES (NEW.id,NEW.refresh_hash);
  RETURN NEW;
END;
$$;
CREATE TRIGGER sessions_seed_refresh_token AFTER INSERT ON sessions
FOR EACH ROW EXECUTE FUNCTION seed_session_refresh_token();

CREATE FUNCTION lumi_rotate_refresh_token(p_user_id uuid,p_session_id uuid,p_refresh_hash text,p_next_hash text)
RETURNS TABLE(outcome text,session_id uuid)
LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog, public AS $$
DECLARE owned public.sessions%ROWTYPE; presented public.session_refresh_tokens%ROWTYPE; account_status public."UserStatus"; deleted_time timestamptz;
BEGIN
  IF current_setting('transaction_isolation') <> 'read committed' THEN
    RAISE EXCEPTION USING ERRCODE='P0001', MESSAGE='SESSION_ISOLATION_UNSUPPORTED';
  END IF;
  IF p_user_id IS NULL OR p_session_id IS NULL OR p_refresh_hash IS NULL OR p_next_hash IS NULL
    OR char_length(p_refresh_hash) <> 64 OR p_refresh_hash ~ '[^0-9a-f]'
    OR char_length(p_next_hash) <> 64 OR p_next_hash ~ '[^0-9a-f]' OR p_refresh_hash=p_next_hash THEN
    RAISE EXCEPTION USING ERRCODE='P0001', MESSAGE='SESSION_INVALID_WRITE';
  END IF;
  SELECT status,deleted_at INTO account_status,deleted_time FROM public.users WHERE id=p_user_id FOR UPDATE;
  IF NOT FOUND OR account_status <> 'ACTIVE' OR deleted_time IS NOT NULL THEN
    RETURN QUERY SELECT 'REJECTED'::text,NULL::uuid; RETURN;
  END IF;
  SELECT * INTO owned FROM public.sessions s WHERE s.id=p_session_id AND s.user_id=p_user_id FOR UPDATE;
  IF NOT FOUND OR owned.revoked_at IS NOT NULL OR owned.expires_at <= clock_timestamp() THEN
    RETURN QUERY SELECT 'REJECTED'::text,NULL::uuid; RETURN;
  END IF;
  SELECT * INTO presented FROM public.session_refresh_tokens t
    WHERE t.session_id=owned.id AND t.refresh_hash=p_refresh_hash FOR UPDATE;
  IF NOT FOUND THEN RETURN QUERY SELECT 'REJECTED'::text,NULL::uuid; RETURN; END IF;
  IF presented.consumed_at IS NOT NULL THEN
    UPDATE public.sessions s SET revoked_at=clock_timestamp() WHERE s.id=owned.id AND s.revoked_at IS NULL;
    -- Return a value, not an exception: callers must commit this revocation before mapping an HTTP error.
    RETURN QUERY SELECT 'REPLAY_DETECTED'::text,NULL::uuid; RETURN;
  END IF;
  UPDATE public.session_refresh_tokens t SET consumed_at=clock_timestamp() WHERE t.id=presented.id;
  INSERT INTO public.session_refresh_tokens(session_id,refresh_hash,previous_token_id) VALUES (owned.id,p_next_hash,presented.id);
  RETURN QUERY SELECT 'ROTATED'::text,owned.id;
END;
$$;

COMMIT;
