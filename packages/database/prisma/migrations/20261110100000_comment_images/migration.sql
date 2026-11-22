BEGIN;
CREATE TABLE comment_images (
 id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
 owner_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
 purpose VARCHAR(16) NOT NULL CHECK(purpose='COMMENT_IMAGE'),
 declared_type VARCHAR(16) NOT NULL CHECK(declared_type IN ('image/jpeg','image/png','image/webp')),
 declared_bytes INTEGER NOT NULL CHECK(declared_bytes BETWEEN 1 AND 10485760),
 token_hash VARCHAR(64) NOT NULL CHECK(token_hash ~ '^[a-f0-9]{64}$'),
 status VARCHAR(16) NOT NULL DEFAULT 'PENDING_UPLOAD' CHECK(status IN ('PENDING_UPLOAD','PROCESSING','REJECTED','FAILED')),
 source_bytes BYTEA,
 display_bytes BYTEA,
 thumbnail_bytes BYTEA,
 width INTEGER,
 height INTEGER,
 actual_type VARCHAR(16),
 created_at TIMESTAMPTZ(6) NOT NULL DEFAULT clock_timestamp(),
 expires_at TIMESTAMPTZ(6) NOT NULL DEFAULT clock_timestamp()+interval '10 minutes',
 cleanup_at TIMESTAMPTZ(6) NOT NULL DEFAULT clock_timestamp()+interval '24 hours',
 comment_id UUID REFERENCES comments(id) ON DELETE RESTRICT,
 position INTEGER CHECK(position BETWEEN 0 AND 2),
 UNIQUE(comment_id,position),
 UNIQUE(id,owner_id),
 CHECK((comment_id IS NULL)=(position IS NULL)),
 CHECK(source_bytes IS NULL OR octet_length(source_bytes)=declared_bytes),
 CHECK((width IS NULL AND height IS NULL AND display_bytes IS NULL AND thumbnail_bytes IS NULL AND actual_type IS NULL)
  OR (status='PROCESSING' AND width IS NOT NULL AND height IS NOT NULL AND width>0 AND height>0 AND width::bigint*height<=40000000 AND display_bytes IS NOT NULL AND thumbnail_bytes IS NOT NULL AND actual_type IS NOT NULL AND actual_type IN ('image/jpeg','image/png','image/webp'))),
 CHECK(comment_id IS NULL OR (status='PROCESSING' AND display_bytes IS NOT NULL))
);
CREATE INDEX comment_images_owner_created ON comment_images(owner_id,created_at);
CREATE FUNCTION lumi_guard_comment_image() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP='DELETE' THEN
  IF OLD.comment_id IS NOT NULL THEN RAISE EXCEPTION 'COMMENT_IMAGE_IMMUTABLE'; END IF;
  RETURN OLD;
 END IF;
 IF TG_OP='UPDATE' AND (ROW(NEW.id,NEW.owner_id,NEW.purpose,NEW.declared_type,NEW.declared_bytes,NEW.token_hash,NEW.created_at,NEW.expires_at,NEW.cleanup_at)
  IS DISTINCT FROM ROW(OLD.id,OLD.owner_id,OLD.purpose,OLD.declared_type,OLD.declared_bytes,OLD.token_hash,OLD.created_at,OLD.expires_at,OLD.cleanup_at)
  OR (OLD.comment_id IS NOT NULL AND ROW(NEW.comment_id,NEW.position,NEW.status,NEW.display_bytes,NEW.thumbnail_bytes,NEW.width,NEW.height,NEW.actual_type)
  IS DISTINCT FROM ROW(OLD.comment_id,OLD.position,OLD.status,OLD.display_bytes,OLD.thumbnail_bytes,OLD.width,OLD.height,OLD.actual_type))) THEN
  RAISE EXCEPTION 'COMMENT_IMAGE_IMMUTABLE';
 END IF;
 IF NEW.comment_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM comments WHERE id=NEW.comment_id AND author_id=NEW.owner_id AND status='PENDING_REVIEW') THEN
  RAISE EXCEPTION 'COMMENT_IMAGE_OWNER_MISMATCH';
 END IF;
 RETURN NEW;
END; $$;
CREATE TRIGGER comment_image_guard BEFORE INSERT OR UPDATE OR DELETE ON comment_images FOR EACH ROW EXECUTE FUNCTION lumi_guard_comment_image();
COMMIT;
