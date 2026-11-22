CREATE TABLE lineups (
    id uuid PRIMARY KEY,
    author_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT
);

CREATE TABLE lineup_revisions (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    lineup_id uuid NOT NULL REFERENCES lineups(id) ON DELETE RESTRICT,
    revision_no integer NOT NULL CHECK (revision_no > 0),
    draft_version integer NOT NULL CHECK (draft_version > 0),
    ruleset_id uuid NOT NULL REFERENCES gameplay_rulesets(id) ON DELETE RESTRICT,
    payload jsonb NOT NULL CHECK (jsonb_typeof(payload) = 'object' AND payload->>'rulesetId' IS NOT DISTINCT FROM ruleset_id::text),
    catalog_publications jsonb NOT NULL CHECK (jsonb_typeof(catalog_publications) = 'object'),
    submitted_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    UNIQUE (lineup_id, revision_no),
    UNIQUE (lineup_id, draft_version)
);

CREATE TABLE lineup_review_decisions (
    revision_id uuid PRIMARY KEY REFERENCES lineup_revisions(id) ON DELETE RESTRICT,
    admin_id uuid NOT NULL REFERENCES admin_accounts(id) ON DELETE RESTRICT,
    state varchar(8) NOT NULL CHECK (state IN ('APPROVED', 'REJECTED')),
    reason text NOT NULL CHECK (char_length(reason) BETWEEN 1 AND 500 AND btrim(reason) <> ''),
    decided_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE TRIGGER lineup_identity_immutable BEFORE UPDATE OR DELETE ON lineups
FOR EACH ROW EXECUTE FUNCTION lumi_publication_immutable();
CREATE TRIGGER lineup_revision_immutable BEFORE UPDATE OR DELETE ON lineup_revisions
FOR EACH ROW EXECUTE FUNCTION lumi_publication_immutable();
CREATE TRIGGER lineup_decision_immutable BEFORE UPDATE OR DELETE ON lineup_review_decisions
FOR EACH ROW EXECUTE FUNCTION lumi_publication_immutable();

CREATE FUNCTION lumi_lineup_revision_order() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE latest lineup_revisions%ROWTYPE;
BEGIN
    PERFORM 1 FROM lineups WHERE id = NEW.lineup_id FOR UPDATE;
    SELECT * INTO latest FROM lineup_revisions
    WHERE lineup_id = NEW.lineup_id ORDER BY revision_no DESC LIMIT 1;
    IF NEW.revision_no <> COALESCE(latest.revision_no, 0) + 1
       OR NEW.draft_version <= COALESCE(latest.draft_version, 0)
       OR (latest.id IS NOT NULL AND NOT EXISTS (
           SELECT 1 FROM lineup_review_decisions WHERE revision_id = latest.id
       )) THEN
        RAISE EXCEPTION 'LINEUP_REVISION_CONFLICT';
    END IF;
    RETURN NEW;
END; $$;

CREATE TRIGGER lineup_revision_order BEFORE INSERT ON lineup_revisions
FOR EACH ROW EXECUTE FUNCTION lumi_lineup_revision_order();

ALTER TABLE admin_audit_events DROP CONSTRAINT admin_audit_events_action_check;
ALTER TABLE admin_audit_events ADD CONSTRAINT admin_audit_events_action_check CHECK(action IN (
    'ADMIN_PROVISIONED','ADMIN_LOGIN','ADMIN_REAUTH','ADMIN_LOGOUT','ADMIN_ACCESS_DENIED',
    'PROFILE_REVIEW_APPROVED','PROFILE_REVIEW_REJECTED','POST_REVIEW_APPROVED','POST_REVIEW_REJECTED',
    'POST_REVIEW_HIDDEN','POST_REVIEW_RESTORED','REPORT_CASE_UPDATED','RECOMMENDATION_UPDATED',
    'COMMENT_REVIEWED','COMMENT_REPORT_UPDATED','COMMENT_APPEAL_REVIEWED','CATALOG_EDIT_SUBMITTED',
    'CATALOG_EDIT_REVIEWED','CATALOG_PUBLISHED','CATALOG_CORRECTION_DECIDED','LINEUP_REVIEWED'
));
