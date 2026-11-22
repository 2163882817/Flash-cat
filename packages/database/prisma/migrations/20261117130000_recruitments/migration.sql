CREATE TABLE recruitment_targets (
    code text PRIMARY KEY,
    label text NOT NULL
);
INSERT INTO recruitment_targets(code,label) VALUES
    ('ACTIVITY','活动协作'), ('FRIENDS','好友互动'), ('HOME','家园互访'), ('GUILD','公会招新'), ('OTHER','其他');

CREATE TABLE game_platforms (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    name text NOT NULL UNIQUE CHECK (char_length(btrim(name)) BETWEEN 1 AND 80),
    active boolean NOT NULL DEFAULT true
);

CREATE TABLE game_servers (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    platform_id uuid NOT NULL REFERENCES game_platforms(id) ON DELETE RESTRICT,
    name text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 80),
    active boolean NOT NULL DEFAULT true,
    UNIQUE (platform_id,name),
    UNIQUE (platform_id,id)
);

CREATE TABLE recruitment_crossplay (
    target text NOT NULL REFERENCES recruitment_targets(code) ON DELETE RESTRICT,
    platform_id uuid NOT NULL REFERENCES game_platforms(id) ON DELETE RESTRICT,
    source_url text NOT NULL CHECK (source_url LIKE 'https://%' AND char_length(source_url) <= 2048),
    verified_at timestamptz NOT NULL,
    PRIMARY KEY (target,platform_id)
);

CREATE TABLE recruitments (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    author_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    title text NOT NULL CHECK (char_length(btrim(title)) BETWEEN 2 AND 60),
    target text NOT NULL REFERENCES recruitment_targets(code) ON DELETE RESTRICT,
    platform_id uuid NOT NULL REFERENCES game_platforms(id) ON DELETE RESTRICT,
    scope text NOT NULL CHECK (scope IN ('SERVER','CROSS_SERVER','UNKNOWN')),
    server_id uuid,
    total_slots integer NOT NULL CHECK (total_slots BETWEEN 2 AND 100),
    deadline_at timestamptz NOT NULL,
    starts_at timestamptz,
    requirements text NOT NULL CHECK (char_length(btrim(requirements)) BETWEEN 1 AND 2000),
    created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
    idempotency_key text NOT NULL,
    request_hash text NOT NULL,
    UNIQUE (author_id,idempotency_key),
    FOREIGN KEY (platform_id,server_id) REFERENCES game_servers(platform_id,id) ON DELETE RESTRICT,
    CHECK ((scope = 'SERVER') = (server_id IS NOT NULL)),
    CHECK (deadline_at > created_at AND deadline_at <= created_at + interval '168 hours'),
    CHECK (starts_at IS NULL OR starts_at >= deadline_at)
);
