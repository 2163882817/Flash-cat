BEGIN;
CREATE TABLE post_likes (post_id UUID NOT NULL REFERENCES posts(id),owner_id UUID NOT NULL REFERENCES users(id),liked BOOLEAN NOT NULL,version INTEGER NOT NULL CHECK(version BETWEEN 1 AND 2147483646),PRIMARY KEY(post_id,owner_id));
CREATE INDEX post_likes_count ON post_likes(post_id) WHERE liked;
CREATE TABLE post_like_keys(owner_id UUID NOT NULL REFERENCES users(id),key VARCHAR(128) NOT NULL,request_hash VARCHAR(64) NOT NULL,expires_at TIMESTAMPTZ(6) NOT NULL,PRIMARY KEY(owner_id,key));
CREATE FUNCTION lumi_like_block() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 UPDATE post_likes l SET liked=false,version=LEAST(version+1,2147483646) FROM posts p WHERE l.post_id=p.id AND l.liked AND ((l.owner_id=NEW.blocker_id AND p.author_id=NEW.blocked_id) OR (l.owner_id=NEW.blocked_id AND p.author_id=NEW.blocker_id));RETURN NEW; END $$;
CREATE TRIGGER post_like_block AFTER INSERT ON blocks FOR EACH ROW EXECUTE FUNCTION lumi_like_block();
CREATE FUNCTION lumi_like_user() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF NEW.status<>'ACTIVE' OR NEW.deleted_at IS NOT NULL THEN UPDATE post_likes SET liked=false,version=LEAST(version+1,2147483646) WHERE (owner_id=NEW.id OR post_id IN (SELECT id FROM posts WHERE author_id=NEW.id)) AND liked; END IF;RETURN NEW; END $$;
CREATE TRIGGER post_like_user AFTER UPDATE OF status,deleted_at ON users FOR EACH ROW EXECUTE FUNCTION lumi_like_user();
COMMIT;
