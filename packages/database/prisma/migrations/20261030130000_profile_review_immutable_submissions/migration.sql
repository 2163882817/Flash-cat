BEGIN;

-- A revision ID identifies exactly the content an administrator reviewed.
-- Replacing a pending submission withdraws the old row and inserts a new ID.
CREATE OR REPLACE FUNCTION lumi_guard_profile_revision() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF OLD.status <> 'PENDING_REVIEW' THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'PROFILE_REVISION_ALREADY_DECIDED';
  END IF;
  IF ROW(NEW.id,NEW.user_id,NEW.nickname,NEW.avatar_media_id,NEW.bio,NEW.interest_ids,NEW.misleading,NEW.created_at)
     IS DISTINCT FROM ROW(OLD.id,OLD.user_id,OLD.nickname,OLD.avatar_media_id,OLD.bio,OLD.interest_ids,OLD.misleading,OLD.created_at) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'PROFILE_REVISION_IMMUTABLE_SUBMISSION';
  END IF;
  RETURN NEW;
END;
$$;

COMMIT;
