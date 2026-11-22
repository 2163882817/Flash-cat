BEGIN;
CREATE TABLE posts (
 id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
 author_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
 type VARCHAR(16) NOT NULL DEFAULT 'QUESTION' CHECK(type='QUESTION'),
 status VARCHAR(16) NOT NULL DEFAULT 'PENDING_REVIEW' CHECK(status IN ('PENDING_REVIEW','REJECTED','PUBLISHED','HIDDEN','DELETED')),
 revision INTEGER NOT NULL DEFAULT 1 CHECK(revision=1),
 created_at TIMESTAMPTZ(6) NOT NULL DEFAULT clock_timestamp(),
 updated_at TIMESTAMPTZ(6) NOT NULL DEFAULT clock_timestamp(),
 UNIQUE(id,revision),
 CHECK(id NOT IN ('123e4567-e89b-42d3-a456-426614174000'::uuid,'123e4567-e89b-42d3-a456-426614174001'::uuid,'123e4567-e89b-42d3-a456-426614174002'::uuid,'123e4567-e89b-42d3-a456-426614174003'::uuid))
);
CREATE INDEX posts_owner_pending ON posts(author_id,id) WHERE status='PENDING_REVIEW';
CREATE TABLE post_revisions (
 id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
 post_id UUID NOT NULL REFERENCES posts(id) ON DELETE RESTRICT,
 revision_no INTEGER NOT NULL DEFAULT 1 CHECK(revision_no=1),
 title VARCHAR(60) NOT NULL CHECK(char_length(btrim(title)) BETWEEN 1 AND 60),
 plain_text TEXT NOT NULL CHECK(char_length(btrim(plain_text)) BETWEEN 10 AND 10000),
 body_json JSONB NOT NULL,
 version_label VARCHAR(60) NOT NULL CHECK(char_length(btrim(version_label)) BETWEEN 1 AND 60),
 created_at TIMESTAMPTZ(6) NOT NULL DEFAULT clock_timestamp(),
 UNIQUE(post_id,revision_no),
 CHECK(body_json=jsonb_build_object('type','plain-text','text',plain_text))
);
-- A committed post always has its exact immutable first revision.
ALTER TABLE posts ADD CONSTRAINT posts_current_revision FOREIGN KEY(id,revision)
 REFERENCES post_revisions(post_id,revision_no) DEFERRABLE INITIALLY DEFERRED;
CREATE FUNCTION lumi_guard_post_revision() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION USING ERRCODE='P0001',MESSAGE='POST_REVISION_IMMUTABLE'; END; $$;
CREATE TRIGGER post_revisions_immutable BEFORE UPDATE OR DELETE ON post_revisions FOR EACH ROW EXECUTE FUNCTION lumi_guard_post_revision();
CREATE FUNCTION lumi_guard_post_owner() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF ROW(NEW.id,NEW.author_id,NEW.type,NEW.created_at) IS DISTINCT FROM ROW(OLD.id,OLD.author_id,OLD.type,OLD.created_at) THEN
  RAISE EXCEPTION USING ERRCODE='P0001',MESSAGE='POST_OWNER_IMMUTABLE';
 END IF; RETURN NEW;
END; $$;
CREATE TRIGGER posts_owner_immutable BEFORE UPDATE ON posts FOR EACH ROW EXECUTE FUNCTION lumi_guard_post_owner();
CREATE TABLE post_submission_keys (
 author_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
 key VARCHAR(128) NOT NULL,
 request_hash VARCHAR(64) NOT NULL CHECK(request_hash ~ '^[a-f0-9]{64}$'),
 post_id UUID NOT NULL REFERENCES posts(id) ON DELETE RESTRICT,
 created_at TIMESTAMPTZ(6) NOT NULL DEFAULT clock_timestamp(),
 expires_at TIMESTAMPTZ(6) NOT NULL,
 PRIMARY KEY(author_id,key),
 CHECK(expires_at=created_at+interval '24 hours'),
 CHECK(key ~ '^[A-Za-z0-9][A-Za-z0-9._:-]{15,127}$')
);
COMMIT;
