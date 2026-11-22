BEGIN;
ALTER TABLE catalog_edit_submissions ADD CONSTRAINT catalog_submission_entry_id UNIQUE(entry_id,id);
CREATE TABLE catalog_publications (
 id UUID PRIMARY KEY DEFAULT gen_random_uuid(), entry_id UUID NOT NULL REFERENCES catalog_entries(id) ON DELETE RESTRICT,
 submission_id UUID NOT NULL UNIQUE, review_id UUID NOT NULL UNIQUE REFERENCES catalog_edit_reviews(id) ON DELETE RESTRICT,
 previous_publication_id UUID, admin_id UUID NOT NULL REFERENCES admin_accounts(id) ON DELETE RESTRICT,
 reason TEXT NOT NULL CHECK(char_length(reason) BETWEEN 1 AND 1000), request_hash VARCHAR(64) NOT NULL CHECK(request_hash ~ '^[a-f0-9]{64}$'),
 created_at TIMESTAMPTZ(6) NOT NULL DEFAULT clock_timestamp(),
 UNIQUE(entry_id,id), FOREIGN KEY(entry_id,submission_id) REFERENCES catalog_edit_submissions(entry_id,id) ON DELETE RESTRICT,
 FOREIGN KEY(entry_id,previous_publication_id) REFERENCES catalog_publications(entry_id,id) ON DELETE RESTRICT
);
ALTER TABLE catalog_entries ADD COLUMN published_publication_id UUID;
CREATE TABLE catalog_publication_events (
 publication_id UUID PRIMARY KEY REFERENCES catalog_publications(id) ON DELETE RESTRICT,
 event_type VARCHAR(32) NOT NULL DEFAULT 'CATALOG_PUBLISHED' CHECK(event_type='CATALOG_PUBLISHED'),
 created_at TIMESTAMPTZ(6) NOT NULL DEFAULT clock_timestamp()
);
CREATE TRIGGER catalog_publication_event_immutable BEFORE UPDATE OR DELETE ON catalog_publication_events FOR EACH ROW EXECUTE FUNCTION lumi_catalog_immutable();
ALTER TABLE catalog_entries ADD CONSTRAINT catalog_publication_same_entry FOREIGN KEY(id,published_publication_id) REFERENCES catalog_publications(entry_id,id) ON DELETE RESTRICT;
DROP TRIGGER catalog_entry_immutable ON catalog_entries;
CREATE FUNCTION lumi_catalog_entry_identity_guard() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'CATALOG_IMMUTABLE'; END IF;
 IF (to_jsonb(NEW)-'published_publication_id') IS DISTINCT FROM (to_jsonb(OLD)-'published_publication_id')
 THEN RAISE EXCEPTION 'CATALOG_IMMUTABLE'; END IF; RETURN NEW;
END; $$;
CREATE TRIGGER catalog_entry_immutable BEFORE UPDATE OR DELETE ON catalog_entries FOR EACH ROW EXECUTE FUNCTION lumi_catalog_entry_identity_guard();
CREATE TRIGGER catalog_publication_immutable BEFORE UPDATE OR DELETE ON catalog_publications FOR EACH ROW EXECUTE FUNCTION lumi_catalog_immutable();
CREATE FUNCTION lumi_catalog_publish_guard() RETURNS trigger LANGUAGE plpgsql AS $$ DECLARE item catalog_edit_submissions%ROWTYPE; current_id UUID; BEGIN
 SELECT published_publication_id INTO current_id FROM catalog_entries WHERE id=NEW.entry_id FOR UPDATE;
 SELECT * INTO item FROM catalog_edit_submissions WHERE id=NEW.submission_id AND entry_id=NEW.entry_id;
 IF item.id IS NULL OR item.version<>(SELECT max(version) FROM catalog_edit_submissions WHERE entry_id=NEW.entry_id)
 OR item.base_revision_no<>(SELECT max(revision_no) FROM catalog_revisions WHERE entry_id=NEW.entry_id)
 OR NEW.previous_publication_id IS DISTINCT FROM current_id
 OR NOT EXISTS(SELECT 1 FROM catalog_edit_reviews WHERE id=NEW.review_id AND submission_id=item.id AND action='approve')
 THEN RAISE EXCEPTION 'CATALOG_PUBLISH_CONFLICT'; END IF;
 RETURN NEW;
END; $$;
CREATE TRIGGER catalog_publish_guard BEFORE INSERT ON catalog_publications FOR EACH ROW EXECUTE FUNCTION lumi_catalog_publish_guard();
CREATE FUNCTION lumi_catalog_pointer_guard() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF NEW.published_publication_id IS DISTINCT FROM OLD.published_publication_id THEN
  IF NEW.published_publication_id IS NULL OR NOT EXISTS(SELECT 1 FROM catalog_publications p
   JOIN catalog_edit_submissions s ON s.id=p.submission_id JOIN catalog_edit_reviews r ON r.id=p.review_id
   WHERE p.id=NEW.published_publication_id AND p.entry_id=NEW.id AND p.previous_publication_id IS NOT DISTINCT FROM OLD.published_publication_id
   AND r.submission_id=s.id AND r.action='approve'
   AND s.version=(SELECT max(version) FROM catalog_edit_submissions WHERE entry_id=NEW.id)
   AND s.base_revision_no=(SELECT max(revision_no) FROM catalog_revisions WHERE entry_id=NEW.id))
  THEN RAISE EXCEPTION 'CATALOG_POINTER_CONFLICT'; END IF;
 END IF; RETURN NEW;
END; $$;
CREATE TRIGGER catalog_pointer_guard BEFORE UPDATE OF published_publication_id ON catalog_entries FOR EACH ROW EXECUTE FUNCTION lumi_catalog_pointer_guard();
CREATE FUNCTION lumi_catalog_publish_pointer() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 UPDATE catalog_entries SET published_publication_id=NEW.id WHERE id=NEW.entry_id;
 INSERT INTO catalog_publication_events(publication_id) VALUES(NEW.id);
 RETURN NEW;
END; $$;
CREATE TRIGGER catalog_publish_pointer AFTER INSERT ON catalog_publications FOR EACH ROW EXECUTE FUNCTION lumi_catalog_publish_pointer();
ALTER TABLE admin_audit_events DROP CONSTRAINT admin_audit_events_action_check;
ALTER TABLE admin_audit_events ADD CONSTRAINT admin_audit_events_action_check CHECK(action IN ('ADMIN_PROVISIONED','ADMIN_LOGIN','ADMIN_REAUTH','ADMIN_LOGOUT','ADMIN_ACCESS_DENIED','PROFILE_REVIEW_APPROVED','PROFILE_REVIEW_REJECTED','POST_REVIEW_APPROVED','POST_REVIEW_REJECTED','POST_REVIEW_HIDDEN','POST_REVIEW_RESTORED','REPORT_CASE_UPDATED','RECOMMENDATION_UPDATED','COMMENT_REVIEWED','COMMENT_REPORT_UPDATED','COMMENT_APPEAL_REVIEWED','CATALOG_EDIT_SUBMITTED','CATALOG_EDIT_REVIEWED','CATALOG_PUBLISHED'));
COMMIT;
