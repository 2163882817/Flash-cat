ALTER TABLE search_index_objects DROP CONSTRAINT search_index_objects_kind_check;
ALTER TABLE search_index_objects ADD CONSTRAINT search_index_objects_kind_check
CHECK (kind IN ('posts', 'catalog', 'lineups'));

CREATE INDEX lineups_author_search ON lineups(author_id, id);

CREATE FUNCTION lumi_search_lineup_approval() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    PERFORM lumi_enqueue_search('lineups',
        (SELECT lineup_id FROM lineup_revisions WHERE id = NEW.revision_id));
    RETURN NULL;
END; $$;

CREATE TRIGGER search_lineup_approval
AFTER INSERT ON lineup_review_decisions FOR EACH ROW
WHEN (NEW.state = 'APPROVED') EXECUTE FUNCTION lumi_search_lineup_approval();

CREATE FUNCTION lumi_search_lineup_author() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE item uuid;
BEGIN
    FOR item IN SELECT id FROM lineups l WHERE author_id = NEW.id AND EXISTS (
        SELECT 1 FROM lineup_revisions r JOIN lineup_review_decisions d ON d.revision_id = r.id
        WHERE r.lineup_id = l.id AND d.state = 'APPROVED'
    ) ORDER BY id LOOP
        PERFORM lumi_enqueue_search('lineups', item, 100::smallint);
    END LOOP;
    RETURN NULL;
END; $$;

CREATE TRIGGER search_lineup_author
AFTER UPDATE OF status, deleted_at ON users FOR EACH ROW
WHEN (OLD.status IS DISTINCT FROM NEW.status OR OLD.deleted_at IS DISTINCT FROM NEW.deleted_at)
EXECUTE FUNCTION lumi_search_lineup_author();

INSERT INTO search_index_objects(kind, target_id)
SELECT DISTINCT 'lineups', r.lineup_id FROM lineup_revisions r
JOIN lineup_review_decisions d ON d.revision_id = r.id AND d.state = 'APPROVED'
ON CONFLICT DO NOTHING;
