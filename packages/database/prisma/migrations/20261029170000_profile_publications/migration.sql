BEGIN;

ALTER TABLE profiles ADD COLUMN interest_ids UUID[] NOT NULL DEFAULT '{}';
CREATE TABLE profile_publications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES profiles(user_id) ON DELETE CASCADE ON UPDATE RESTRICT,
  nickname VARCHAR(20) NOT NULL,
  avatar_media_id UUID,
  bio TEXT NOT NULL DEFAULT '',
  interest_ids UUID[] NOT NULL DEFAULT '{}',
  created_at TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT profile_publications_user_id_id_key UNIQUE(user_id,id),
  CONSTRAINT profile_publications_nickname CHECK(char_length(nickname) BETWEEN 2 AND 20),
  CONSTRAINT profile_publications_bio CHECK(char_length(bio)<=200)
);

-- Only the generated, empty system profile is safe to publish without a review.
-- Preserve all other existing values and never approve unknown legacy revisions.
INSERT INTO profile_publications(user_id,nickname)
  SELECT user_id,nickname FROM profiles WHERE public_revision_id IS NULL
  AND nickname='营地冒险家' AND avatar_media_id IS NULL AND bio='' AND cardinality(interest_ids)=0;
UPDATE profiles p SET public_revision_id=r.id FROM profile_publications r
  WHERE p.user_id=r.user_id AND p.public_revision_id IS NULL;
ALTER TABLE profiles ADD CONSTRAINT profiles_public_publication_fkey
  FOREIGN KEY(user_id,public_revision_id) REFERENCES profile_publications(user_id,id)
  ON DELETE RESTRICT ON UPDATE RESTRICT;

CREATE FUNCTION lumi_seed_default_profile_publication() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE published_id uuid;
BEGIN
  IF NEW.public_revision_id IS NULL AND NEW.nickname='营地冒险家' AND NEW.avatar_media_id IS NULL
     AND NEW.bio='' AND cardinality(NEW.interest_ids)=0 THEN
    INSERT INTO public.profile_publications(user_id,nickname) VALUES(NEW.user_id,NEW.nickname) RETURNING id INTO published_id;
    UPDATE public.profiles SET public_revision_id=published_id WHERE user_id=NEW.user_id AND public_revision_id IS NULL;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER profiles_seed_default_publication AFTER INSERT ON profiles
FOR EACH ROW EXECUTE FUNCTION lumi_seed_default_profile_publication();

CREATE FUNCTION lumi_guard_profile_publication() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
BEGIN
  RAISE EXCEPTION USING ERRCODE='P0001',MESSAGE='PROFILE_PUBLICATION_IMMUTABLE';
END;
$$;
CREATE TRIGGER profile_publications_immutable BEFORE UPDATE ON profile_publications
FOR EACH ROW EXECUTE FUNCTION lumi_guard_profile_publication();

COMMIT;
