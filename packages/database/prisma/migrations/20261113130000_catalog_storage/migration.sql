BEGIN;
-- Imported evidence is a candidate source, never an approved public revision.
CREATE TABLE catalog_imports (
 id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
 snapshot_sha256 VARCHAR(64) NOT NULL UNIQUE CHECK(snapshot_sha256 ~ '^[a-f0-9]{64}$'),
 source_url TEXT NOT NULL, catalog_revision BIGINT NOT NULL CHECK(catalog_revision>0),
 checked_at TIMESTAMPTZ(6) NOT NULL, entry_count INTEGER NOT NULL CHECK(entry_count BETWEEN 1 AND 5000),
 snapshot JSONB NOT NULL CHECK(jsonb_typeof(snapshot)='object'),
 created_at TIMESTAMPTZ(6) NOT NULL DEFAULT clock_timestamp(),
 CHECK(snapshot ?& ARRAY['schemaVersion','sourceUrl','catalogRevision','checkedAt','entries','assets'] AND snapshot->>'schemaVersion'='1'
  AND jsonb_typeof(snapshot->'entries')='array' AND snapshot->>'sourceUrl'=source_url AND (snapshot->>'catalogRevision')::bigint=catalog_revision
  AND (snapshot->>'checkedAt')::timestamptz=checked_at AND jsonb_array_length(snapshot->'entries')=entry_count)
);
CREATE TABLE catalog_entries (
 id UUID PRIMARY KEY DEFAULT gen_random_uuid(), provider VARCHAR(16) NOT NULL CHECK(provider='BWIKI'),
 source_page_id BIGINT NOT NULL CHECK(source_page_id>0), created_at TIMESTAMPTZ(6) NOT NULL DEFAULT clock_timestamp(),
 UNIQUE(provider,source_page_id)
);
CREATE TABLE catalog_aliases (
 alias VARCHAR(64) PRIMARY KEY CHECK(alias ~ '^(wiki-[1-9][0-9]*|fire|leaf|jelly|capy|shark)$'),
 entry_id UUID NOT NULL REFERENCES catalog_entries(id) ON DELETE RESTRICT,
 created_at TIMESTAMPTZ(6) NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX catalog_alias_entry ON catalog_aliases(entry_id);
CREATE TABLE catalog_revisions (
 id UUID PRIMARY KEY DEFAULT gen_random_uuid(), entry_id UUID NOT NULL REFERENCES catalog_entries(id) ON DELETE RESTRICT,
 revision_no INTEGER NOT NULL CHECK(revision_no BETWEEN 1 AND 2147483646),
 import_id UUID NOT NULL REFERENCES catalog_imports(id) ON DELETE RESTRICT,
 source_revision BIGINT NOT NULL CHECK(source_revision>0), source_updated_at TIMESTAMPTZ(6),
 source_url TEXT NOT NULL, checked_at TIMESTAMPTZ(6) NOT NULL,
 content_sha256 VARCHAR(64) NOT NULL CHECK(content_sha256 ~ '^[a-f0-9]{64}$'),
 payload JSONB NOT NULL CHECK(jsonb_typeof(payload)='object'),
 status VARCHAR(8) NOT NULL DEFAULT 'IMPORTED' CHECK(status='IMPORTED'),
 created_at TIMESTAMPTZ(6) NOT NULL DEFAULT clock_timestamp(), UNIQUE(entry_id,revision_no), UNIQUE(entry_id,import_id)
);
CREATE FUNCTION lumi_catalog_immutable() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 RAISE EXCEPTION 'CATALOG_IMMUTABLE';
END; $$;
CREATE TRIGGER catalog_import_immutable BEFORE UPDATE OR DELETE ON catalog_imports FOR EACH ROW EXECUTE FUNCTION lumi_catalog_immutable();
CREATE TRIGGER catalog_entry_immutable BEFORE UPDATE OR DELETE ON catalog_entries FOR EACH ROW EXECUTE FUNCTION lumi_catalog_immutable();
CREATE TRIGGER catalog_alias_immutable BEFORE UPDATE OR DELETE ON catalog_aliases FOR EACH ROW EXECUTE FUNCTION lumi_catalog_immutable();
CREATE TRIGGER catalog_revision_immutable BEFORE UPDATE OR DELETE ON catalog_revisions FOR EACH ROW EXECUTE FUNCTION lumi_catalog_immutable();
CREATE FUNCTION lumi_catalog_revision_guard() RETURNS trigger LANGUAGE plpgsql AS $$ DECLARE
 page BIGINT; previous catalog_revisions%ROWTYPE;
 BEGIN
 SELECT source_page_id INTO page FROM catalog_entries WHERE id=NEW.entry_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'CATALOG_SOURCE_REQUIRED'; END IF;
 IF NOT EXISTS(SELECT 1 FROM catalog_imports batch, jsonb_array_elements(batch.snapshot->'entries') item
  WHERE batch.id=NEW.import_id AND batch.checked_at=NEW.checked_at AND item=NEW.payload
   AND (item->>'pageId')::bigint=page AND (item->>'revision')::bigint=NEW.source_revision AND item->>'sourceUrl'=NEW.source_url
   AND (item->>'sourceUpdatedAt')::timestamptz IS NOT DISTINCT FROM NEW.source_updated_at)
  THEN RAISE EXCEPTION 'CATALOG_SOURCE_REQUIRED'; END IF;
 SELECT * INTO previous FROM catalog_revisions WHERE entry_id=NEW.entry_id ORDER BY revision_no DESC LIMIT 1;
 IF NEW.revision_no<>COALESCE(previous.revision_no,0)+1 THEN RAISE EXCEPTION 'CATALOG_REVISION_CONFLICT'; END IF;
 IF previous.id IS NOT NULL AND (NEW.checked_at<previous.checked_at OR NEW.source_revision<previous.source_revision)
  THEN RAISE EXCEPTION 'CATALOG_STALE_SOURCE'; END IF;
 RETURN NEW;
END; $$;
CREATE TRIGGER catalog_revision_guard BEFORE INSERT ON catalog_revisions FOR EACH ROW EXECUTE FUNCTION lumi_catalog_revision_guard();
CREATE FUNCTION lumi_catalog_alias_guard() RETURNS trigger LANGUAGE plpgsql AS $$ DECLARE page BIGINT; BEGIN
 SELECT source_page_id INTO page FROM catalog_entries WHERE id=NEW.entry_id;
 IF NEW.alias<>('wiki-'||page::text) AND NOT (
  (NEW.alias='fire' AND page=652) OR (NEW.alias='leaf' AND page=658) OR (NEW.alias='jelly' AND page=1587)
  OR (NEW.alias='shark' AND page=1670) OR (NEW.alias='capy' AND page=555)) THEN RAISE EXCEPTION 'CATALOG_ALIAS_CONFLICT'; END IF;
 RETURN NEW;
END; $$;
CREATE TRIGGER catalog_alias_guard BEFORE INSERT ON catalog_aliases FOR EACH ROW EXECUTE FUNCTION lumi_catalog_alias_guard();
COMMIT;
