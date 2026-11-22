BEGIN;
ALTER TABLE boards ADD COLUMN catalogued BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE boards ADD COLUMN posting_enabled BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE boards ADD CONSTRAINT boards_catalogue_enabled CHECK(NOT posting_enabled OR catalogued);
CREATE TABLE post_taxonomy_tags (
 id UUID PRIMARY KEY DEFAULT gen_random_uuid(),slug VARCHAR(64) NOT NULL UNIQUE,
 name VARCHAR(30) NOT NULL CHECK(char_length(btrim(name)) BETWEEN 1 AND 30),
 enabled BOOLEAN NOT NULL DEFAULT true
);
INSERT INTO boards(id,slug,name,catalogued,posting_enabled) VALUES
 ('40000000-0000-4000-8000-000000000001','guide','攻略交流',true,true),
 ('40000000-0000-4000-8000-000000000002','question','提问求助',true,true),
 ('40000000-0000-4000-8000-000000000003','pet','噜咪分享',true,true),
 ('40000000-0000-4000-8000-000000000004','home','家园创作',true,true),
 ('40000000-0000-4000-8000-000000000005','chat','营地闲聊',true,true) ON CONFLICT DO NOTHING;
INSERT INTO post_taxonomy_tags(id,slug,name) VALUES
 ('50000000-0000-4000-8000-000000000001','beginner','新手入门'),
 ('50000000-0000-4000-8000-000000000002','exploration','探索'),
 ('50000000-0000-4000-8000-000000000003','training','培养'),
 ('50000000-0000-4000-8000-000000000004','lineup','配队'),
 ('50000000-0000-4000-8000-000000000005','home','家园'),
 ('50000000-0000-4000-8000-000000000006','event','活动') ON CONFLICT DO NOTHING;
ALTER TABLE post_revisions ADD COLUMN board_id UUID REFERENCES boards(id) ON DELETE RESTRICT;
ALTER TABLE post_revisions ADD COLUMN tag_ids UUID[] NOT NULL DEFAULT '{}' CHECK(cardinality(tag_ids)<=5 AND array_position(tag_ids,NULL) IS NULL);
CREATE TABLE post_revision_tags (
 post_id UUID NOT NULL,revision_no INTEGER NOT NULL,tag_id UUID NOT NULL REFERENCES post_taxonomy_tags(id) ON DELETE RESTRICT,
 PRIMARY KEY(post_id,revision_no,tag_id),
 FOREIGN KEY(post_id,revision_no) REFERENCES post_revisions(post_id,revision_no) ON DELETE RESTRICT
);
CREATE INDEX post_revision_tags_filter ON post_revision_tags(tag_id,post_id,revision_no);
CREATE INDEX post_revisions_board_filter ON post_revisions(board_id,post_id,revision_no);
CREATE FUNCTION lumi_revision_taxonomy_guard() RETURNS trigger LANGUAGE plpgsql AS $$ DECLARE expected UUID[]; BEGIN
 IF TG_TABLE_NAME='post_revision_tags' THEN
  IF TG_OP<>'INSERT' THEN RAISE EXCEPTION 'POST_TAG_HISTORY_IMMUTABLE'; END IF;
  SELECT tag_ids INTO expected FROM post_revisions WHERE post_id=NEW.post_id AND revision_no=NEW.revision_no;
 ELSE
  IF NEW.board_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM boards WHERE id=NEW.board_id AND catalogued) THEN RAISE EXCEPTION 'POST_BOARD_UNAVAILABLE'; END IF;
  expected=NEW.tag_ids;
 END IF;
 IF cardinality(expected)<>(SELECT count(*) FROM post_revision_tags WHERE post_id=NEW.post_id AND revision_no=NEW.revision_no)
 OR EXISTS(SELECT 1 FROM post_revision_tags WHERE post_id=NEW.post_id AND revision_no=NEW.revision_no AND NOT(tag_id=ANY(expected))) THEN RAISE EXCEPTION 'POST_TAG_SNAPSHOT_MISMATCH'; END IF;
 RETURN NULL;
END; $$;
CREATE CONSTRAINT TRIGGER revision_taxonomy_required AFTER INSERT ON post_revisions DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION lumi_revision_taxonomy_guard();
CREATE CONSTRAINT TRIGGER revision_tag_limit AFTER INSERT ON post_revision_tags DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION lumi_revision_taxonomy_guard();
CREATE FUNCTION lumi_revision_tag_immutable() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'POST_TAG_HISTORY_IMMUTABLE'; END; $$;
CREATE TRIGGER revision_tag_immutable BEFORE UPDATE OR DELETE ON post_revision_tags FOR EACH ROW EXECUTE FUNCTION lumi_revision_tag_immutable();
COMMIT;
