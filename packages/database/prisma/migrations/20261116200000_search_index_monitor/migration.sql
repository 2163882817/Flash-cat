BEGIN;
ALTER TABLE search_index_objects ADD COLUMN pending_since TIMESTAMPTZ(6);
-- Existing backlog age starts at deployment; its historical enqueue time is unknown.
UPDATE search_index_objects SET pending_since=clock_timestamp() WHERE generation>applied_generation;
CREATE OR REPLACE FUNCTION lumi_enqueue_search(search_kind TEXT,object_id UUID,urgency SMALLINT DEFAULT 0) RETURNS void LANGUAGE plpgsql AS $$ BEGIN
 INSERT INTO search_index_objects(kind,target_id,priority,pending_since) VALUES(search_kind,object_id,urgency,clock_timestamp())
 ON CONFLICT(kind,target_id) DO UPDATE SET generation=search_index_objects.generation+1,
 priority=greatest(search_index_objects.priority,EXCLUDED.priority),attempts=0,next_attempt_at=clock_timestamp(),last_error=NULL,
 pending_since=coalesce(search_index_objects.pending_since,clock_timestamp());
END; $$;
COMMIT;
