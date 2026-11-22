BEGIN;
CREATE TABLE catalog_bookmarks (
 entry_id UUID NOT NULL REFERENCES catalog_entries(id) ON DELETE RESTRICT,
 owner_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
 saved BOOLEAN NOT NULL,version INTEGER NOT NULL CHECK(version BETWEEN 1 AND 2147483646),
 sequence BIGSERIAL NOT NULL UNIQUE,saved_at TIMESTAMPTZ(6) NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(owner_id,entry_id)
);
CREATE INDEX catalog_bookmarks_owner_page ON catalog_bookmarks(owner_id,saved,sequence DESC);
CREATE TABLE catalog_bookmark_keys (
 owner_id UUID NOT NULL,key VARCHAR(128) NOT NULL,
 entry_id UUID NOT NULL,request_hash VARCHAR(64) NOT NULL CHECK(request_hash ~ '^[a-f0-9]{64}$'),
 created_at TIMESTAMPTZ(6) NOT NULL DEFAULT clock_timestamp(),expires_at TIMESTAMPTZ(6) NOT NULL,
 PRIMARY KEY(owner_id,key),FOREIGN KEY(owner_id,entry_id) REFERENCES catalog_bookmarks(owner_id,entry_id) ON DELETE RESTRICT,
 CHECK(expires_at>created_at AND expires_at<=created_at+interval '24 hours')
);
CREATE INDEX catalog_bookmark_key_rate ON catalog_bookmark_keys(owner_id,created_at);
CREATE FUNCTION lumi_catalog_bookmark_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE current_id UUID;
BEGIN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'CATALOG_BOOKMARK_VERSION_REQUIRED'; END IF;
 SELECT published_publication_id INTO current_id FROM catalog_entries WHERE id=NEW.entry_id FOR UPDATE;
 IF NEW.saved AND current_id IS NULL THEN RAISE EXCEPTION 'CATALOG_BOOKMARK_UNAVAILABLE'; END IF;
 IF TG_OP='INSERT' THEN
  IF NOT NEW.saved OR NEW.version<>1 THEN RAISE EXCEPTION 'CATALOG_BOOKMARK_VERSION_REQUIRED'; END IF;
 ELSE
  IF NEW.owner_id<>OLD.owner_id OR NEW.entry_id<>OLD.entry_id OR NEW.version<>OLD.version+1 OR NEW.saved=OLD.saved THEN RAISE EXCEPTION 'CATALOG_BOOKMARK_VERSION_REQUIRED'; END IF;
  IF NEW.saved THEN
   IF NEW.sequence<=OLD.sequence OR NEW.saved_at<OLD.saved_at THEN RAISE EXCEPTION 'CATALOG_BOOKMARK_ORDER_REQUIRED'; END IF;
  ELSIF NEW.sequence<>OLD.sequence OR NEW.saved_at<>OLD.saved_at THEN RAISE EXCEPTION 'CATALOG_BOOKMARK_ORDER_REQUIRED'; END IF;
 END IF;
 RETURN NEW;
END; $$;
CREATE TRIGGER catalog_bookmark_guard BEFORE INSERT OR UPDATE OR DELETE ON catalog_bookmarks FOR EACH ROW EXECUTE FUNCTION lumi_catalog_bookmark_guard();
CREATE FUNCTION lumi_catalog_bookmark_key_guard() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF TG_OP='UPDATE' OR OLD.expires_at>clock_timestamp() THEN RAISE EXCEPTION 'CATALOG_BOOKMARK_KEY_IMMUTABLE'; END IF;
 RETURN OLD;
END; $$;
CREATE TRIGGER catalog_bookmark_key_guard BEFORE UPDATE OR DELETE ON catalog_bookmark_keys FOR EACH ROW EXECUTE FUNCTION lumi_catalog_bookmark_key_guard();
COMMIT;
