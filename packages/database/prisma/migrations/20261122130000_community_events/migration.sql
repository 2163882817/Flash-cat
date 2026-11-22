BEGIN;

CREATE TABLE community_events (
  id uuid PRIMARY KEY,
  draft jsonb NOT NULL CHECK (jsonb_typeof(draft)='object'),
  version integer NOT NULL DEFAULT 1 CHECK (version>0),
  publication jsonb CHECK (jsonb_typeof(publication)='object'),
  published_version integer,
  published_at timestamptz,
  CHECK (
    (publication IS NULL AND published_version IS NULL AND published_at IS NULL)
    OR (publication IS NOT NULL AND published_version IS NOT NULL AND published_at IS NOT NULL
      AND published_version BETWEEN 1 AND version)
  )
);
CREATE INDEX community_events_public_idx ON community_events(id) WHERE publication IS NOT NULL;

ALTER TABLE admin_audit_events DROP CONSTRAINT admin_audit_events_action_check;
ALTER TABLE admin_audit_events ADD CONSTRAINT admin_audit_events_action_check CHECK(action IN (
  'ADMIN_PROVISIONED','ADMIN_LOGIN','ADMIN_REAUTH','ADMIN_LOGOUT','ADMIN_ACCESS_DENIED',
  'PROFILE_REVIEW_APPROVED','PROFILE_REVIEW_REJECTED','POST_REVIEW_APPROVED','POST_REVIEW_REJECTED',
  'POST_REVIEW_HIDDEN','POST_REVIEW_RESTORED','REPORT_CASE_UPDATED','RECOMMENDATION_UPDATED',
  'COMMENT_REVIEWED','COMMENT_REPORT_UPDATED','COMMENT_APPEAL_REVIEWED','CATALOG_EDIT_SUBMITTED',
  'CATALOG_EDIT_REVIEWED','CATALOG_PUBLISHED','CATALOG_CORRECTION_DECIDED','LINEUP_REVIEWED',
  'RECRUITMENT_MESSAGE_REVIEWED','COMMUNITY_EVENT_DRAFT_SAVED','COMMUNITY_EVENT_PUBLISHED'
));

COMMIT;
