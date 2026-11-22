BEGIN;
CREATE TABLE post_bookmarks(post_id UUID NOT NULL REFERENCES posts(id),owner_id UUID NOT NULL REFERENCES users(id),saved BOOLEAN NOT NULL,version INTEGER NOT NULL CHECK(version BETWEEN 1 AND 2147483646),sequence BIGSERIAL NOT NULL UNIQUE,saved_at TIMESTAMPTZ(6) NOT NULL DEFAULT clock_timestamp(),PRIMARY KEY(post_id,owner_id));
CREATE INDEX post_bookmarks_owner ON post_bookmarks(owner_id,sequence DESC) WHERE saved;
CREATE TABLE post_bookmark_keys(owner_id UUID NOT NULL REFERENCES users(id),key VARCHAR(128) NOT NULL,request_hash VARCHAR(64) NOT NULL,expires_at TIMESTAMPTZ(6) NOT NULL,PRIMARY KEY(owner_id,key));
COMMIT;
