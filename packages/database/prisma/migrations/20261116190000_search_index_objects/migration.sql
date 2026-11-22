BEGIN;
CREATE TABLE search_index_objects (
 kind TEXT NOT NULL CHECK(kind IN ('posts','catalog')),target_id UUID NOT NULL,
 generation INTEGER NOT NULL DEFAULT 1 CHECK(generation BETWEEN 1 AND 2147483646),
 applied_generation INTEGER NOT NULL DEFAULT 0 CHECK(applied_generation BETWEEN 0 AND generation),
 priority SMALLINT NOT NULL DEFAULT 0,attempts INTEGER NOT NULL DEFAULT 0 CHECK(attempts>=0),
 next_attempt_at TIMESTAMPTZ(6) NOT NULL DEFAULT clock_timestamp(),
 lease_token UUID,lease_until TIMESTAMPTZ(6),
 pending_task_uid BIGINT CHECK(pending_task_uid BETWEEN 0 AND 9007199254740991),
 pending_generation INTEGER,pending_phase TEXT CHECK(pending_phase IN ('UPSERT','DELETE')),pending_sink VARCHAR(64),
 last_completed_at TIMESTAMPTZ(6),last_error VARCHAR(64),
 PRIMARY KEY(kind,target_id),
 CHECK((lease_token IS NULL)=(lease_until IS NULL)),
 CHECK((pending_task_uid IS NULL)=(pending_generation IS NULL) AND (pending_task_uid IS NULL)=(pending_phase IS NULL) AND (pending_task_uid IS NULL)=(pending_sink IS NULL)),
 CHECK(pending_generation IS NULL OR pending_generation BETWEEN 1 AND generation)
);
CREATE INDEX search_index_due ON search_index_objects(priority DESC,next_attempt_at);
CREATE FUNCTION lumi_enqueue_search(search_kind TEXT,object_id UUID,urgency SMALLINT DEFAULT 0) RETURNS void LANGUAGE plpgsql AS $$ BEGIN
 INSERT INTO search_index_objects(kind,target_id,priority) VALUES(search_kind,object_id,urgency)
 ON CONFLICT(kind,target_id) DO UPDATE SET generation=search_index_objects.generation+1,
 priority=greatest(search_index_objects.priority,EXCLUDED.priority),attempts=0,next_attempt_at=clock_timestamp(),last_error=NULL;
END; $$;
CREATE FUNCTION lumi_search_post_event() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF TG_TABLE_NAME='posts' THEN
  IF TG_OP='DELETE' THEN PERFORM lumi_enqueue_search('posts',OLD.id,100::smallint);
  ELSE PERFORM lumi_enqueue_search('posts',NEW.id,(CASE WHEN NEW.status='PUBLISHED' THEN 0 ELSE 100 END)::smallint); END IF;
 ELSE
  IF TG_OP='DELETE' THEN
   IF OLD.post_id IS NOT NULL THEN PERFORM lumi_enqueue_search('posts',OLD.post_id,100::smallint); END IF;
  ELSE
   IF NEW.post_id IS NOT NULL THEN PERFORM lumi_enqueue_search('posts',NEW.post_id,100::smallint); END IF;
   IF TG_OP='UPDATE' THEN
    IF OLD.post_id IS NOT NULL AND OLD.post_id IS DISTINCT FROM NEW.post_id THEN PERFORM lumi_enqueue_search('posts',OLD.post_id,100::smallint); END IF;
   END IF;
  END IF;
 END IF;
 RETURN NULL;
END; $$;
CREATE TRIGGER search_post_event AFTER INSERT OR DELETE OR UPDATE OF status,published_revision,author_id ON posts FOR EACH ROW EXECUTE FUNCTION lumi_search_post_event();
CREATE TRIGGER search_review_event AFTER INSERT OR DELETE OR UPDATE OF state,version ON post_review_cases FOR EACH ROW EXECUTE FUNCTION lumi_search_post_event();
CREATE TRIGGER search_publication_event AFTER INSERT OR DELETE ON post_publications FOR EACH ROW EXECUTE FUNCTION lumi_search_post_event();
CREATE TRIGGER search_media_event AFTER INSERT OR UPDATE OR DELETE ON question_images FOR EACH ROW EXECUTE FUNCTION lumi_search_post_event();
CREATE FUNCTION lumi_search_author_event() RETURNS trigger LANGUAGE plpgsql AS $$ DECLARE item RECORD; BEGIN
 FOR item IN SELECT id FROM posts WHERE author_id=NEW.id ORDER BY id LOOP
  PERFORM lumi_enqueue_search('posts',item.id,100::smallint);
 END LOOP;
 RETURN NULL;
END; $$;
CREATE TRIGGER search_author_event AFTER UPDATE OF status,deleted_at ON users FOR EACH ROW WHEN (OLD.status IS DISTINCT FROM NEW.status OR OLD.deleted_at IS DISTINCT FROM NEW.deleted_at) EXECUTE FUNCTION lumi_search_author_event();
CREATE FUNCTION lumi_search_catalog_event() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF TG_TABLE_NAME='catalog_entries' THEN
  IF TG_OP='DELETE' THEN PERFORM lumi_enqueue_search('catalog',OLD.id,100::smallint);
  ELSE PERFORM lumi_enqueue_search('catalog',NEW.id,(CASE WHEN NEW.published_publication_id IS NULL THEN 100 ELSE 0 END)::smallint); END IF;
 ELSE
  IF TG_OP='DELETE' THEN PERFORM lumi_enqueue_search('catalog',OLD.entry_id,100::smallint);
  ELSE
   PERFORM lumi_enqueue_search('catalog',NEW.entry_id,0::smallint);
   IF TG_OP='UPDATE' AND OLD.entry_id IS DISTINCT FROM NEW.entry_id THEN PERFORM lumi_enqueue_search('catalog',OLD.entry_id,100::smallint); END IF;
  END IF;
 END IF;
 RETURN NULL;
END; $$;
CREATE TRIGGER search_catalog_event AFTER INSERT OR DELETE OR UPDATE OF published_publication_id ON catalog_entries FOR EACH ROW EXECUTE FUNCTION lumi_search_catalog_event();
CREATE TRIGGER search_alias_event AFTER INSERT OR UPDATE OR DELETE ON catalog_aliases FOR EACH ROW EXECUTE FUNCTION lumi_search_catalog_event();
-- Bootstrap known identities. Payload is always reread from current public roots.
INSERT INTO search_index_objects(kind,target_id) SELECT 'posts',id FROM posts;
INSERT INTO search_index_objects(kind,target_id) SELECT 'catalog',id FROM catalog_entries;
COMMIT;
