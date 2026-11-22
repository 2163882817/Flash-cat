CREATE TABLE recruitment_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  sequence bigint GENERATED ALWAYS AS IDENTITY UNIQUE,
  recruitment_id uuid NOT NULL REFERENCES recruitments(id) ON DELETE RESTRICT,
  author_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  status text NOT NULL DEFAULT 'PENDING_REVIEW' CHECK (status IN ('PENDING_REVIEW','PUBLISHED','REJECTED','HIDDEN')),
  body text NOT NULL CHECK (char_length(btrim(body)) BETWEEN 1 AND 500),
  version integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  request_key text NOT NULL,
  decision_reason text,
  created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  UNIQUE (recruitment_id, author_id, request_key)
);
CREATE INDEX recruitment_messages_thread_idx ON recruitment_messages(recruitment_id, sequence);
CREATE INDEX recruitment_messages_review_idx ON recruitment_messages(status, sequence);

ALTER TABLE admin_audit_events DROP CONSTRAINT admin_audit_events_action_check;
ALTER TABLE admin_audit_events ADD CONSTRAINT admin_audit_events_action_check CHECK(action IN (
  'ADMIN_PROVISIONED','ADMIN_LOGIN','ADMIN_REAUTH','ADMIN_LOGOUT','ADMIN_ACCESS_DENIED',
  'PROFILE_REVIEW_APPROVED','PROFILE_REVIEW_REJECTED','POST_REVIEW_APPROVED','POST_REVIEW_REJECTED',
  'POST_REVIEW_HIDDEN','POST_REVIEW_RESTORED','REPORT_CASE_UPDATED','RECOMMENDATION_UPDATED',
  'COMMENT_REVIEWED','COMMENT_REPORT_UPDATED','COMMENT_APPEAL_REVIEWED','CATALOG_EDIT_SUBMITTED',
  'CATALOG_EDIT_REVIEWED','CATALOG_PUBLISHED','CATALOG_CORRECTION_DECIDED','LINEUP_REVIEWED','RECRUITMENT_MESSAGE_REVIEWED'
));
