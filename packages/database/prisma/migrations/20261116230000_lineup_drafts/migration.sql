CREATE TABLE lineup_drafts (
    id uuid PRIMARY KEY,
    owner_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    ruleset_id uuid NOT NULL REFERENCES gameplay_rulesets(id) ON DELETE RESTRICT,
    version integer NOT NULL DEFAULT 1 CHECK (version BETWEEN 1 AND 2147483646),
    payload jsonb NOT NULL CHECK (jsonb_typeof(payload) = 'object' AND payload->>'rulesetId' IS NOT DISTINCT FROM ruleset_id::text),
    catalog_publications jsonb NOT NULL CHECK (jsonb_typeof(catalog_publications) = 'object'),
    updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE INDEX lineup_drafts_owner_updated ON lineup_drafts(owner_id, updated_at DESC);
