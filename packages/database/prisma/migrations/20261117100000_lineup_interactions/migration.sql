CREATE TABLE lineup_interactions (
    owner_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    lineup_id uuid NOT NULL REFERENCES lineups(id) ON DELETE RESTRICT,
    bookmarked boolean NOT NULL DEFAULT false,
    bookmark_version integer NOT NULL DEFAULT 0 CHECK (bookmark_version >= 0 AND (NOT bookmarked OR bookmark_version > 0)),
    helpful boolean NOT NULL DEFAULT false,
    PRIMARY KEY (owner_id, lineup_id)
);

CREATE INDEX lineup_helpful_by_target ON lineup_interactions(lineup_id, owner_id) WHERE helpful;
