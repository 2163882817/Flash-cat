BEGIN;
CREATE TABLE post_drafts (
 id UUID PRIMARY KEY,owner_id UUID NOT NULL REFERENCES users(id),
 post_id UUID REFERENCES posts(id),kind VARCHAR(8) NOT NULL CHECK(kind IN ('CREATE','REVISION')),
 revision INTEGER NOT NULL DEFAULT 1 CHECK(revision BETWEEN 1 AND 2147483646),
 status VARCHAR(9) NOT NULL DEFAULT 'ACTIVE' CHECK(status IN ('ACTIVE','SUBMITTED','DELETED')),
 payload JSONB NOT NULL CHECK(jsonb_typeof(payload)='object'),
 last_operation UUID NOT NULL,request_hash VARCHAR(64) NOT NULL CHECK(request_hash ~ '^[a-f0-9]{64}$'),
 created_at TIMESTAMPTZ(6) NOT NULL DEFAULT clock_timestamp(),updated_at TIMESTAMPTZ(6) NOT NULL,
 expires_at TIMESTAMPTZ(6) NOT NULL,
 CHECK((kind='CREATE' AND post_id IS NULL) OR (kind='REVISION' AND post_id IS NOT NULL)),
 CHECK(expires_at=updated_at+interval '90 days'),UNIQUE(id,owner_id)
);
CREATE INDEX post_drafts_owner ON post_drafts(owner_id,id) WHERE status='ACTIVE';
CREATE INDEX post_drafts_expiry ON post_drafts(expires_at);
CREATE TABLE post_draft_images (
 draft_id UUID NOT NULL REFERENCES post_drafts(id) ON DELETE CASCADE,
 media_id UUID NOT NULL REFERENCES question_images(id) ON DELETE RESTRICT,
 PRIMARY KEY(draft_id,media_id)
);
CREATE INDEX post_draft_media ON post_draft_images(media_id);
COMMIT;
