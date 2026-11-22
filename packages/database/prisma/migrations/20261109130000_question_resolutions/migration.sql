BEGIN;
CREATE TABLE question_resolutions (
 post_id UUID PRIMARY KEY REFERENCES posts(id),version INTEGER NOT NULL CHECK(version BETWEEN 1 AND 2147483646),resolved BOOLEAN NOT NULL,accepted_comment_id UUID,
 FOREIGN KEY(accepted_comment_id,post_id) REFERENCES comments(id,post_id),CHECK(accepted_comment_id IS NULL OR resolved)
);
CREATE TABLE question_resolution_events (
 id UUID PRIMARY KEY DEFAULT gen_random_uuid(),post_id UUID NOT NULL REFERENCES posts(id),version INTEGER NOT NULL,
 action VARCHAR(24) NOT NULL CHECK(action IN ('ACCEPT','CLEAR','RESOLVE','RESOLVE_SELF','INVALIDATE')),
 resolved BOOLEAN NOT NULL,accepted_comment_id UUID REFERENCES comments(id),actor_id UUID REFERENCES users(id),created_at TIMESTAMPTZ(6) NOT NULL DEFAULT clock_timestamp(),UNIQUE(post_id,version)
);
CREATE TABLE question_resolution_keys (
 owner_id UUID NOT NULL REFERENCES users(id),key VARCHAR(128) NOT NULL,post_id UUID NOT NULL REFERENCES posts(id),request_hash VARCHAR(64) NOT NULL,expires_at TIMESTAMPTZ(6) NOT NULL,PRIMARY KEY(owner_id,key)
);
CREATE TRIGGER resolution_event_immutable BEFORE UPDATE OR DELETE ON question_resolution_events FOR EACH ROW EXECUTE FUNCTION lumi_publication_immutable();
CREATE FUNCTION lumi_resolution_guard() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'RESOLUTION_HISTORY_REQUIRED'; END IF;
 IF NOT EXISTS(SELECT 1 FROM posts WHERE id=NEW.post_id AND type='QUESTION') THEN RAISE EXCEPTION 'RESOLUTION_QUESTION_REQUIRED'; END IF;
 IF TG_OP='INSERT' THEN IF NEW.version<>1 THEN RAISE EXCEPTION 'RESOLUTION_VERSION'; END IF;
 ELSE IF NEW.post_id<>OLD.post_id OR NEW.version<>OLD.version+1 THEN RAISE EXCEPTION 'RESOLUTION_VERSION'; END IF;END IF;
 RETURN NEW;
END; $$;
CREATE TRIGGER resolution_guard BEFORE INSERT OR UPDATE OR DELETE ON question_resolutions FOR EACH ROW EXECUTE FUNCTION lumi_resolution_guard();
CREATE FUNCTION lumi_resolution_event_required() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM question_resolution_events WHERE post_id=NEW.post_id AND version=NEW.version AND resolved=NEW.resolved AND accepted_comment_id IS NOT DISTINCT FROM NEW.accepted_comment_id) THEN RAISE EXCEPTION 'RESOLUTION_EVENT_REQUIRED'; END IF;RETURN NULL;
END; $$;
CREATE CONSTRAINT TRIGGER resolution_event_required AFTER INSERT OR UPDATE ON question_resolutions DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION lumi_resolution_event_required();
CREATE FUNCTION lumi_resolution_invalidate() RETURNS trigger LANGUAGE plpgsql AS $$ DECLARE ids UUID[];r question_resolutions%ROWTYPE;BEGIN
 IF TG_TABLE_NAME='comments' THEN
  IF NEW.status='PUBLISHED' THEN RETURN NEW; END IF;SELECT array_agg(post_id) INTO ids FROM question_resolutions WHERE accepted_comment_id=NEW.id;
 ELSIF TG_TABLE_NAME='users' THEN
  IF NEW.status='ACTIVE' AND NEW.deleted_at IS NULL THEN RETURN NEW;END IF;
  SELECT array_agg(q.post_id) INTO ids FROM question_resolutions q JOIN posts p ON p.id=q.post_id LEFT JOIN comments c ON c.id=q.accepted_comment_id WHERE p.author_id=NEW.id OR c.author_id=NEW.id;
 ELSIF TG_TABLE_NAME='posts' THEN
  IF NEW.status='PUBLISHED' AND NEW.published_revision IS NOT NULL THEN RETURN NEW;END IF;ids=ARRAY[NEW.id];
 ELSE
  SELECT array_agg(q.post_id) INTO ids FROM question_resolutions q JOIN posts p ON p.id=q.post_id JOIN comments c ON c.id=q.accepted_comment_id WHERE (p.author_id=NEW.blocker_id AND c.author_id=NEW.blocked_id) OR (p.author_id=NEW.blocked_id AND c.author_id=NEW.blocker_id);
 END IF;
 FOR r IN SELECT * FROM question_resolutions WHERE post_id=ANY(ids) AND resolved ORDER BY post_id FOR UPDATE LOOP
  UPDATE question_resolutions SET version=version+1,resolved=false,accepted_comment_id=NULL WHERE post_id=r.post_id;
  INSERT INTO question_resolution_events(post_id,version,action,resolved,accepted_comment_id) VALUES(r.post_id,r.version+1,'INVALIDATE',false,NULL);
 END LOOP;RETURN NEW;
END; $$;
CREATE TRIGGER resolution_comment_invalidated AFTER UPDATE OF status ON comments FOR EACH ROW EXECUTE FUNCTION lumi_resolution_invalidate();
CREATE TRIGGER resolution_user_invalidated AFTER UPDATE OF status,deleted_at ON users FOR EACH ROW EXECUTE FUNCTION lumi_resolution_invalidate();
CREATE TRIGGER resolution_post_invalidated AFTER UPDATE OF status,published_revision ON posts FOR EACH ROW EXECUTE FUNCTION lumi_resolution_invalidate();
CREATE TRIGGER resolution_block_invalidated AFTER INSERT ON blocks FOR EACH ROW EXECUTE FUNCTION lumi_resolution_invalidate();
COMMIT;
