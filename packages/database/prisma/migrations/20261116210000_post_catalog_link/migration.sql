BEGIN;
CREATE OR REPLACE FUNCTION lumi_check_post_template() RETURNS trigger LANGUAGE plpgsql AS $$ DECLARE kind VARCHAR(16); has_image BOOLEAN; n INTEGER; BEGIN
 SELECT type INTO kind FROM posts WHERE id=NEW.post_id;
 SELECT EXISTS(SELECT 1 FROM question_images WHERE post_id=NEW.post_id) INTO has_image;
 n=char_length(btrim(NEW.plain_text));
 IF (kind<>'GUIDE' AND n>10000) OR (kind IN ('GUIDE','QUESTION','HOME') AND char_length(btrim(NEW.title))<1)
 OR (kind='GUIDE' AND (NEW.version_label='版本未说明' OR n<100 OR jsonb_typeof(NEW.template_data->'gameplay') IS DISTINCT FROM 'string' OR char_length(btrim(NEW.template_data->>'gameplay')) NOT BETWEEN 1 AND 60))
 OR (kind='QUESTION' AND n<10)
 OR (kind IN ('PET','HOME') AND NOT has_image)
 OR (kind='PET' AND char_length(btrim(NEW.title))=0 AND n=0)
 OR (kind='CHAT' AND n<2 AND NOT has_image) THEN RAISE EXCEPTION 'POST_TEMPLATE_INVALID'; END IF;
 IF EXISTS(SELECT 1 FROM jsonb_object_keys(NEW.template_data) k WHERE k NOT IN ('gameplay','direction','catalogEntryId')) THEN RAISE EXCEPTION 'POST_TEMPLATE_FIELD_INVALID'; END IF;
 IF NEW.template_data ? 'gameplay' AND (kind NOT IN ('GUIDE','QUESTION') OR jsonb_typeof(NEW.template_data->'gameplay') IS DISTINCT FROM 'string' OR char_length(btrim(NEW.template_data->>'gameplay')) NOT BETWEEN 1 AND 60) THEN RAISE EXCEPTION 'POST_GAMEPLAY_INVALID'; END IF;
 IF NEW.template_data ? 'direction' AND (kind<>'HOME' OR jsonb_typeof(NEW.template_data->'direction') IS DISTINCT FROM 'string' OR NEW.template_data->>'direction' NOT IN ('LAYOUT','PRODUCTION','MIXED')) THEN RAISE EXCEPTION 'POST_DIRECTION_INVALID'; END IF;
 IF NEW.template_data ? 'catalogEntryId' AND (jsonb_typeof(NEW.template_data->'catalogEntryId') IS DISTINCT FROM 'string' OR NEW.template_data->>'catalogEntryId' !~ '^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$' OR NOT EXISTS(SELECT 1 FROM catalog_entries WHERE id=(NEW.template_data->>'catalogEntryId')::uuid)) THEN RAISE EXCEPTION 'POST_CATALOG_INVALID'; END IF;
 RETURN NULL;
END; $$;
-- Association belongs to an immutable reviewed revision, not the current name.
CREATE INDEX post_revisions_catalog_link ON post_revisions ((template_data->>'catalogEntryId'));
COMMIT;
