CREATE TABLE recruitment_application_requests (
  operator_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  action text NOT NULL CHECK (action IN ('apply','withdraw','leave','approve','reject')),
  request_key text NOT NULL,
  request_fingerprint text NOT NULL,
  application_id uuid NOT NULL,
  version integer NOT NULL,
  expires_at timestamptz NOT NULL,
  PRIMARY KEY (operator_id, action, request_key),
  FOREIGN KEY (application_id, version) REFERENCES application_events(application_id, version) ON DELETE CASCADE
);
