BEGIN;
CREATE TABLE avatar_images (
 id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
 owner_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
 purpose VARCHAR(16) NOT NULL CHECK(purpose='PROFILE_AVATAR'),
 declared_type VARCHAR(16) NOT NULL CHECK(declared_type IN ('image/jpeg','image/png','image/webp')),
 declared_bytes INTEGER NOT NULL CHECK(declared_bytes BETWEEN 1 AND 10485760),
 token_hash VARCHAR(64) NOT NULL CHECK(token_hash ~ '^[a-f0-9]{64}$'),
 status VARCHAR(16) NOT NULL DEFAULT 'PENDING_UPLOAD' CHECK(status IN ('PENDING_UPLOAD','PROCESSING','REJECTED','FAILED')),
 source_bytes BYTEA, display_bytes BYTEA, thumbnail_bytes BYTEA,
 width INTEGER, height INTEGER, actual_type VARCHAR(16),
 created_at TIMESTAMPTZ(6) NOT NULL DEFAULT clock_timestamp(),
 expires_at TIMESTAMPTZ(6) NOT NULL DEFAULT clock_timestamp()+interval '10 minutes',
 cleanup_at TIMESTAMPTZ(6) NOT NULL DEFAULT clock_timestamp()+interval '24 hours',
 UNIQUE(id,owner_id),
 CHECK(source_bytes IS NULL OR octet_length(source_bytes)=declared_bytes),
 CHECK((width IS NULL AND height IS NULL AND display_bytes IS NULL AND thumbnail_bytes IS NULL AND actual_type IS NULL)
  OR (status='PROCESSING' AND width>0 AND height>0 AND width::bigint*height<=40000000
    AND width IS NOT NULL AND height IS NOT NULL AND display_bytes IS NOT NULL AND thumbnail_bytes IS NOT NULL AND actual_type IS NOT NULL AND actual_type=declared_type))
);
CREATE INDEX avatar_images_owner_created ON avatar_images(owner_id,created_at);
ALTER TABLE profile_revisions ADD CONSTRAINT profile_revision_avatar_owner
 FOREIGN KEY(avatar_media_id,user_id) REFERENCES avatar_images(id,owner_id) ON DELETE RESTRICT NOT VALID;
ALTER TABLE profile_publications ADD CONSTRAINT profile_publication_avatar_owner
 FOREIGN KEY(avatar_media_id,user_id) REFERENCES avatar_images(id,owner_id) ON DELETE RESTRICT NOT VALID;
CREATE FUNCTION lumi_guard_avatar_image() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP='DELETE' THEN
  IF EXISTS(SELECT 1 FROM profile_revisions WHERE avatar_media_id=OLD.id)
   OR EXISTS(SELECT 1 FROM profile_publications WHERE avatar_media_id=OLD.id)
  THEN RAISE EXCEPTION 'AVATAR_IMAGE_REFERENCED'; END IF;
  RETURN OLD;
 END IF;
 IF TG_OP='UPDATE' AND (
  ROW(NEW.id,NEW.owner_id,NEW.purpose,NEW.declared_type,NEW.declared_bytes,NEW.token_hash,NEW.created_at,NEW.expires_at,NEW.cleanup_at)
   IS DISTINCT FROM ROW(OLD.id,OLD.owner_id,OLD.purpose,OLD.declared_type,OLD.declared_bytes,OLD.token_hash,OLD.created_at,OLD.expires_at,OLD.cleanup_at)
  OR (OLD.width IS NOT NULL AND ROW(NEW.status,NEW.display_bytes,NEW.thumbnail_bytes,NEW.width,NEW.height,NEW.actual_type,NEW.source_bytes)
   IS DISTINCT FROM ROW(OLD.status,OLD.display_bytes,OLD.thumbnail_bytes,OLD.width,OLD.height,OLD.actual_type,OLD.source_bytes)))
 THEN RAISE EXCEPTION 'AVATAR_IMAGE_IMMUTABLE'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER avatar_image_guard BEFORE UPDATE OR DELETE ON avatar_images FOR EACH ROW EXECUTE FUNCTION lumi_guard_avatar_image();
CREATE FUNCTION lumi_check_profile_avatar() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.avatar_media_id IS NOT NULL AND NOT EXISTS(
  SELECT 1 FROM avatar_images image WHERE image.id=NEW.avatar_media_id AND image.owner_id=NEW.user_id
   AND image.purpose='PROFILE_AVATAR' AND image.width IS NOT NULL AND image.display_bytes IS NOT NULL
   AND (image.cleanup_at>clock_timestamp() OR EXISTS(SELECT 1 FROM profile_revisions revision WHERE revision.avatar_media_id=image.id AND revision.user_id=NEW.user_id))
 ) THEN RAISE EXCEPTION 'PROFILE_AVATAR_INVALID'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER profile_revision_avatar BEFORE INSERT ON profile_revisions FOR EACH ROW EXECUTE FUNCTION lumi_check_profile_avatar();
CREATE TRIGGER profile_publication_avatar BEFORE INSERT ON profile_publications FOR EACH ROW EXECUTE FUNCTION lumi_check_profile_avatar();
COMMIT;
