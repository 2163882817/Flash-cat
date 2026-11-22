ALTER TABLE lineup_drafts
    ADD COLUMN source_revision_id uuid REFERENCES lineup_revisions(id) ON DELETE RESTRICT,
    ADD COLUMN original_revision_id uuid REFERENCES lineup_revisions(id) ON DELETE RESTRICT,
    ADD CHECK ((source_revision_id IS NULL) = (original_revision_id IS NULL));

ALTER TABLE lineup_revisions
    ADD COLUMN source_revision_id uuid REFERENCES lineup_revisions(id) ON DELETE RESTRICT,
    ADD COLUMN original_revision_id uuid REFERENCES lineup_revisions(id) ON DELETE RESTRICT,
    ADD CHECK ((source_revision_id IS NULL) = (original_revision_id IS NULL));

CREATE FUNCTION lumi_lineup_draft_origin_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF ROW(NEW.source_revision_id, NEW.original_revision_id)
        IS DISTINCT FROM ROW(OLD.source_revision_id, OLD.original_revision_id) THEN
        RAISE EXCEPTION 'LINEUP_ORIGIN_IMMUTABLE';
    END IF;
    RETURN NEW;
END; $$;

CREATE TRIGGER lineup_draft_origin_immutable BEFORE UPDATE ON lineup_drafts
FOR EACH ROW EXECUTE FUNCTION lumi_lineup_draft_origin_guard();
