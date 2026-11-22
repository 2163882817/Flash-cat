BEGIN;

-- F08：后台审计记录资料审核决定；既有五类动作与历史行保持不变。
ALTER TABLE admin_audit_events DROP CONSTRAINT admin_audit_events_action_check;
ALTER TABLE admin_audit_events ADD CONSTRAINT admin_audit_events_action_check
  CHECK(action IN ('ADMIN_PROVISIONED','ADMIN_LOGIN','ADMIN_REAUTH','ADMIN_LOGOUT','ADMIN_ACCESS_DENIED',
                   'PROFILE_REVIEW_APPROVED','PROFILE_REVIEW_REJECTED'));

COMMIT;
