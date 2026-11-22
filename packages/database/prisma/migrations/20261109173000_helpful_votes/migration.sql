BEGIN;
CREATE TABLE helpful_votes (
 kind VARCHAR(8) NOT NULL CHECK(kind IN ('GUIDE','ANSWER')),target_id UUID NOT NULL,post_id UUID NOT NULL REFERENCES posts(id),answer_id UUID,owner_id UUID NOT NULL REFERENCES users(id),active BOOLEAN NOT NULL,version INTEGER NOT NULL CHECK(version BETWEEN 1 AND 2147483646),
 PRIMARY KEY(kind,target_id,owner_id),FOREIGN KEY(answer_id,post_id) REFERENCES comments(id,post_id),CHECK((kind='GUIDE' AND answer_id IS NULL AND target_id=post_id) OR (kind='ANSWER' AND answer_id=target_id AND answer_id IS NOT NULL))
);
CREATE INDEX helpful_votes_count ON helpful_votes(kind,target_id) WHERE active;
CREATE TABLE helpful_keys(owner_id UUID NOT NULL REFERENCES users(id),key VARCHAR(128) NOT NULL,request_hash VARCHAR(64) NOT NULL,expires_at TIMESTAMPTZ(6) NOT NULL,PRIMARY KEY(owner_id,key));
CREATE FUNCTION lumi_helpful_invalidate() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF TG_TABLE_NAME='blocks' THEN
 UPDATE helpful_votes v SET active=false,version=LEAST(v.version+1,2147483646) FROM posts p WHERE v.post_id=p.id AND v.active AND (
 (v.owner_id=NEW.blocker_id AND (p.author_id=NEW.blocked_id OR EXISTS(SELECT 1 FROM comments c WHERE c.id=v.answer_id AND c.author_id=NEW.blocked_id))) OR
 (v.owner_id=NEW.blocked_id AND (p.author_id=NEW.blocker_id OR EXISTS(SELECT 1 FROM comments c WHERE c.id=v.answer_id AND c.author_id=NEW.blocker_id))));
 ELSIF TG_TABLE_NAME='users' THEN
 IF NEW.status<>'ACTIVE' OR NEW.deleted_at IS NOT NULL THEN UPDATE helpful_votes v SET active=false,version=LEAST(v.version+1,2147483646) WHERE v.active AND (v.owner_id=NEW.id OR EXISTS(SELECT 1 FROM posts p WHERE p.id=v.post_id AND p.author_id=NEW.id) OR EXISTS(SELECT 1 FROM comments c WHERE c.id=v.answer_id AND c.author_id=NEW.id));END IF;
 ELSIF TG_TABLE_NAME='comments' THEN
 IF NEW.status<>'PUBLISHED' THEN UPDATE helpful_votes SET active=false,version=LEAST(version+1,2147483646) WHERE answer_id=NEW.id AND active;END IF;
 ELSIF TG_TABLE_NAME='posts' THEN
 IF NEW.status<>'PUBLISHED' OR NEW.published_revision IS DISTINCT FROM OLD.published_revision THEN UPDATE helpful_votes SET active=false,version=LEAST(version+1,2147483646) WHERE post_id=NEW.id AND active;END IF;
 END IF;RETURN NEW;END $$;
CREATE TRIGGER helpful_block AFTER INSERT ON blocks FOR EACH ROW EXECUTE FUNCTION lumi_helpful_invalidate();
CREATE TRIGGER helpful_user AFTER UPDATE OF status,deleted_at ON users FOR EACH ROW EXECUTE FUNCTION lumi_helpful_invalidate();
CREATE TRIGGER helpful_comment AFTER UPDATE OF status ON comments FOR EACH ROW EXECUTE FUNCTION lumi_helpful_invalidate();
CREATE TRIGGER helpful_post AFTER UPDATE OF status,published_revision ON posts FOR EACH ROW EXECUTE FUNCTION lumi_helpful_invalidate();
COMMIT;
