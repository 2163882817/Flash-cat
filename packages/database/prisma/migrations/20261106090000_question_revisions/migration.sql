BEGIN;
-- Preserve historical migrations and immutable facts; lift only the first-revision checks.
DO $$ DECLARE c RECORD; BEGIN
 FOR c IN SELECT conrelid::regclass AS tbl,conname FROM pg_constraint WHERE contype='c' AND conrelid IN ('posts'::regclass,'post_revisions'::regclass,'post_review_cases'::regclass,'post_publications'::regclass,'post_report_cases'::regclass) AND (pg_get_constraintdef(oid) LIKE '%revision = 1%' OR pg_get_constraintdef(oid) LIKE '%revision_no = 1%') LOOP
  EXECUTE format('ALTER TABLE %s DROP CONSTRAINT %I',c.tbl,c.conname);
 END LOOP;
END $$;
ALTER TABLE posts ADD CONSTRAINT posts_revision_positive CHECK(revision>0);
ALTER TABLE post_revisions ADD CONSTRAINT revision_no_positive CHECK(revision_no>0);
ALTER TABLE post_review_cases ADD CONSTRAINT review_revision_positive CHECK(revision_no>0);
ALTER TABLE post_publications ADD CONSTRAINT publication_revision_positive CHECK(revision_no>0);
ALTER TABLE post_report_cases ADD CONSTRAINT report_revision_positive CHECK(revision_no>0);
ALTER TABLE post_review_cases DROP CONSTRAINT post_review_cases_post_id_key;
ALTER TABLE post_review_cases ADD CONSTRAINT post_review_case_revision UNIQUE(post_id,revision_no);
ALTER TABLE posts ADD COLUMN published_revision INTEGER;
ALTER TABLE posts ADD CONSTRAINT posts_published_revision FOREIGN KEY(id,published_revision) REFERENCES post_revisions(post_id,revision_no) DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE posts ADD CONSTRAINT post_head_order CHECK(published_revision IS NULL OR (published_revision>0 AND published_revision<=revision));
-- Publication/event identity includes the immutable revision, not just the local case version.
DO $$ DECLARE c RECORD; BEGIN
 FOR c IN SELECT conname FROM pg_constraint WHERE conrelid='post_publications'::regclass AND contype='f' AND confrelid='outbox_events'::regclass LOOP EXECUTE format('ALTER TABLE post_publications DROP CONSTRAINT %I',c.conname); END LOOP;
 FOR c IN SELECT conname FROM pg_constraint WHERE conrelid='outbox_events'::regclass AND contype='u' LOOP EXECUTE format('ALTER TABLE outbox_events DROP CONSTRAINT %I',c.conname); END LOOP;
END $$;
ALTER TABLE outbox_events ADD COLUMN revision_no INTEGER NOT NULL DEFAULT 1 CHECK(revision_no>0);
ALTER TABLE outbox_events ADD CONSTRAINT outbox_revision_fk FOREIGN KEY(post_id,revision_no) REFERENCES post_revisions(post_id,revision_no);
ALTER TABLE outbox_events ADD CONSTRAINT outbox_revision_version UNIQUE(post_id,revision_no,review_version);
ALTER TABLE outbox_events ADD CONSTRAINT outbox_event_revision UNIQUE(id,post_id,revision_no,review_version);
ALTER TABLE post_publications DROP CONSTRAINT post_publications_pkey;
ALTER TABLE post_publications ADD PRIMARY KEY(post_id,revision_no,review_version);
ALTER TABLE post_publications ADD CONSTRAINT publication_event_revision FOREIGN KEY(event_id,post_id,revision_no,review_version) REFERENCES outbox_events(id,post_id,revision_no,review_version);
CREATE OR REPLACE FUNCTION lumi_outbox_guard() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'OUTBOX_IMMUTABLE'; END IF;
 IF ROW(NEW.id,NEW.post_id,NEW.revision_no,NEW.review_version,NEW.event_type,NEW.created_at) IS DISTINCT FROM ROW(OLD.id,OLD.post_id,OLD.revision_no,OLD.review_version,OLD.event_type,OLD.created_at) OR OLD.state<>'PENDING' THEN RAISE EXCEPTION 'OUTBOX_IMMUTABLE'; END IF; RETURN NEW;
END; $$;
CREATE OR REPLACE FUNCTION lumi_check_publication() RETURNS trigger LANGUAGE plpgsql AS $$ DECLARE target UUID; BEGIN
 IF TG_TABLE_NAME='posts' THEN target=NEW.id; ELSE target=NEW.post_id; END IF;
 IF EXISTS(SELECT 1 FROM posts WHERE id=target AND status='PUBLISHED') AND NOT EXISTS(
  SELECT 1 FROM posts p JOIN post_review_cases c ON c.post_id=p.id AND c.revision_no=p.published_revision
  JOIN post_publications pub ON pub.post_id=p.id AND pub.revision_no=c.revision_no AND pub.review_version=c.version
  WHERE p.id=target AND c.state='APPROVED' AND NOT EXISTS(SELECT 1 FROM question_images m WHERE m.post_id=p.id AND m.status<>'READY')
 ) THEN RAISE EXCEPTION 'PUBLICATION_FACT_REQUIRED'; END IF; RETURN NULL;
END; $$;
UPDATE posts SET published_revision=revision WHERE status='PUBLISHED';
CREATE FUNCTION lumi_guard_post_heads() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF NEW.revision<>OLD.revision THEN
  IF NEW.revision<>OLD.revision+1 OR OLD.status NOT IN ('PUBLISHED','REJECTED') OR NOT EXISTS(SELECT 1 FROM post_review_cases WHERE post_id=OLD.id AND revision_no=OLD.revision AND state IN ('APPROVED','REJECTED')) THEN RAISE EXCEPTION 'POST_REVISION_CONFLICT'; END IF;
 END IF; RETURN NEW;
END; $$;
CREATE TRIGGER post_heads_guard BEFORE UPDATE ON posts FOR EACH ROW EXECUTE FUNCTION lumi_guard_post_heads();
CREATE OR REPLACE FUNCTION lumi_open_post_review_case() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF TG_OP='INSERT' THEN IF NEW.status='PENDING_REVIEW' THEN INSERT INTO post_review_cases(post_id,revision_no) VALUES(NEW.id,NEW.revision); END IF;
 ELSIF NEW.revision<>OLD.revision THEN INSERT INTO post_review_cases(post_id,revision_no) VALUES(NEW.id,NEW.revision); END IF; RETURN NEW;
END; $$;
CREATE TRIGGER post_revision_case_create AFTER UPDATE OF revision ON posts FOR EACH ROW EXECUTE FUNCTION lumi_open_post_review_case();
CREATE TABLE question_revision_keys (
 author_id UUID NOT NULL REFERENCES users(id), post_id UUID NOT NULL, key VARCHAR(128) NOT NULL,
 request_hash VARCHAR(64) NOT NULL CHECK(request_hash ~ '^[a-f0-9]{64}$'), revision_no INTEGER NOT NULL,
 created_at TIMESTAMPTZ(6) NOT NULL DEFAULT clock_timestamp(), expires_at TIMESTAMPTZ(6) NOT NULL,
 PRIMARY KEY(author_id,post_id,key), FOREIGN KEY(post_id,revision_no) REFERENCES post_revisions(post_id,revision_no),
 CHECK(expires_at=created_at+interval '24 hours'), CHECK(key ~ '^[A-Za-z0-9][A-Za-z0-9._:-]{15,127}$')
);
COMMIT;
