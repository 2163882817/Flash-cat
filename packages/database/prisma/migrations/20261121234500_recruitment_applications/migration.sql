CREATE TABLE recruitment_applications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  recruitment_id uuid NOT NULL REFERENCES recruitments(id) ON DELETE RESTRICT,
  applicant_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  status text NOT NULL CHECK (status IN ('PENDING','APPROVED','REJECTED','WITHDRAWN','LEFT')),
  note text NOT NULL CHECK (char_length(btrim(note)) BETWEEN 1 AND 300),
  identity_grant text,
  version integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  updated_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  UNIQUE (recruitment_id, applicant_id)
);
CREATE INDEX recruitment_applications_status_idx ON recruitment_applications(recruitment_id, status);
CREATE TABLE application_events (
  application_id uuid NOT NULL REFERENCES recruitment_applications(id) ON DELETE RESTRICT,
  version integer NOT NULL,
  from_status text,
  to_status text NOT NULL,
  operator_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  PRIMARY KEY (application_id, version)
);
