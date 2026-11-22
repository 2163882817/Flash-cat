BEGIN;
ALTER TABLE question_images DROP CONSTRAINT question_images_post_id_key;
ALTER TABLE question_images ADD COLUMN position INTEGER NOT NULL DEFAULT 0 CHECK(position BETWEEN 0 AND 8);
ALTER TABLE question_images ADD CONSTRAINT question_images_post_position UNIQUE(post_id,position);
CREATE FUNCTION lumi_guard_image_position() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF TG_OP='UPDATE' AND OLD.post_id IS NOT NULL AND NEW.position<>OLD.position THEN RAISE EXCEPTION 'QUESTION_IMAGE_IMMUTABLE'; END IF;
 IF NEW.post_id IS NOT NULL AND (TG_OP='INSERT' OR OLD.post_id IS NULL) AND NOT EXISTS(SELECT 1 FROM posts WHERE id=NEW.post_id AND status='PENDING_REVIEW' AND revision=1 AND published_revision IS NULL) THEN RAISE EXCEPTION 'POST_MEDIA_FROZEN'; END IF;
 RETURN NEW;
END; $$;
CREATE TRIGGER question_image_position_guard BEFORE INSERT OR UPDATE ON question_images FOR EACH ROW EXECUTE FUNCTION lumi_guard_image_position();
ALTER TABLE post_revisions ADD COLUMN doc_schema_version INTEGER NOT NULL DEFAULT 0;
ALTER TABLE post_revisions DROP CONSTRAINT post_revisions_check;
ALTER TABLE post_revisions ADD CONSTRAINT post_document_version CHECK(COALESCE(
 (doc_schema_version=0 AND body_json=jsonb_build_object('type','plain-text','text',plain_text))
 OR (doc_schema_version=1 AND jsonb_typeof(body_json)='object' AND body_json->>'version'='1' AND jsonb_typeof(body_json->'blocks')='array' AND jsonb_array_length(body_json->'blocks')<=500),false));
COMMIT;
