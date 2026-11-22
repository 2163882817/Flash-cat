BEGIN;

ALTER TABLE recruitment_applications DROP CONSTRAINT recruitment_applications_status_check;
ALTER TABLE recruitment_applications ADD CONSTRAINT recruitment_applications_status_check
  CHECK (status IN ('PENDING','APPROVED','REJECTED','WITHDRAWN','LEFT','REMOVED'));
ALTER TABLE recruitment_application_requests DROP CONSTRAINT recruitment_application_requests_action_check;
ALTER TABLE recruitment_application_requests ADD CONSTRAINT recruitment_application_requests_action_check
  CHECK (action IN ('apply','withdraw','leave','approve','reject','remove','revokeGrant'));
CREATE INDEX recruitment_applications_active_applicant_idx ON recruitment_applications(applicant_id,recruitment_id)
  WHERE status IN ('PENDING','APPROVED');
ALTER TABLE recruitments ADD COLUMN host_identity_grant text,
  ADD COLUMN host_grant_version integer NOT NULL DEFAULT 0;

CREATE FUNCTION lumi_revoke_recruitment_access(account_id uuid, peer_id uuid, close_owned boolean DEFAULT false)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE
  recruitment record;
  application record;
  next_status text;
BEGIN
  -- Blocks and account changes already hold the affected user locks.
  -- Take recruitment locks in a stable order before changing seats or grants.
  FOR recruitment IN
    SELECT r.id,r.author_id,r.expired_at,r.deadline_at FROM recruitments r WHERE r.closed_at IS NULL AND (
      (peer_id IS NULL AND r.author_id=account_id AND (r.host_identity_grant IS NOT NULL OR
        (close_owned AND r.expired_at IS NULL AND r.deadline_at>statement_timestamp()))) OR EXISTS (
      SELECT 1 FROM recruitment_applications a
      WHERE a.recruitment_id=r.id AND a.status IN ('PENDING','APPROVED')
        AND CASE WHEN peer_id IS NULL THEN account_id IN (r.author_id,a.applicant_id)
          ELSE (r.author_id=account_id AND a.applicant_id=peer_id)
            OR (r.author_id=peer_id AND a.applicant_id=account_id) END
    )) ORDER BY r.id FOR UPDATE
  LOOP
    FOR application IN
      SELECT a.id,a.status FROM recruitment_applications a
      WHERE a.recruitment_id=recruitment.id AND a.status IN ('PENDING','APPROVED')
        AND CASE WHEN peer_id IS NULL THEN account_id IN (recruitment.author_id,a.applicant_id)
          ELSE (recruitment.author_id=account_id AND a.applicant_id=peer_id)
            OR (recruitment.author_id=peer_id AND a.applicant_id=account_id) END
      ORDER BY a.id
    LOOP
      next_status := CASE WHEN application.status='APPROVED' THEN 'REMOVED' ELSE 'WITHDRAWN' END;
      WITH revoked AS (
        UPDATE recruitment_applications SET status=next_status,version=version+1,
          identity_grant=NULL,updated_at=statement_timestamp()
        WHERE id=application.id RETURNING id,version
      ), event AS (
        INSERT INTO application_events(application_id,version,from_status,to_status,operator_id)
        SELECT id,version,application.status,next_status,account_id FROM revoked
        RETURNING application_id,version
      )
      -- Use the host as the notification actor so blocked or inactive members
      -- cannot be inferred from the event presented to the remaining team.
      INSERT INTO recruitment_notification_events(recruitment_id,actor_id,recipient_id,kind,application_id,source_version)
      SELECT recruitment.id,recruitment.author_id,recipient.id,'RECRUITMENT_MEMBER_LEFT',event.application_id,event.version
      FROM event CROSS JOIN (
        SELECT recruitment.author_id AS id UNION ALL
        SELECT applicant_id FROM recruitment_applications
        WHERE recruitment_id=recruitment.id AND status='APPROVED' AND id<>application.id
      ) recipient WHERE next_status='REMOVED' AND (recruitment.author_id<>account_id OR peer_id IS NOT NULL)
      ON CONFLICT DO NOTHING;
    END LOOP;
    UPDATE recruitments r SET accepted_count=(SELECT count(*) FROM recruitment_applications a
      WHERE a.recruitment_id=r.id AND a.status='APPROVED') WHERE r.id=recruitment.id;
    IF peer_id IS NULL AND recruitment.author_id=account_id THEN
      UPDATE recruitments SET host_identity_grant=NULL,host_grant_version=host_grant_version+1
        WHERE id=recruitment.id AND host_identity_grant IS NOT NULL;
      IF close_owned AND recruitment.expired_at IS NULL AND recruitment.deadline_at>statement_timestamp() THEN
        UPDATE recruitments SET closed_at=statement_timestamp(),close_reason='招募已结束',version=version+1
          WHERE id=recruitment.id;
      END IF;
    END IF;
  END LOOP;
END $$;

CREATE FUNCTION lumi_recruitment_block_revocation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM lumi_revoke_recruitment_access(NEW.blocker_id,NEW.blocked_id);
  RETURN NEW;
END $$;
CREATE TRIGGER recruitment_block_revocation AFTER INSERT ON blocks
  FOR EACH ROW EXECUTE FUNCTION lumi_recruitment_block_revocation();

CREATE FUNCTION lumi_recruitment_account_revocation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM lumi_revoke_recruitment_access(NEW.id,NULL,NEW.status IN ('DELETION_PENDING','DELETED') OR NEW.deleted_at IS NOT NULL);
  RETURN NEW;
END $$;
CREATE TRIGGER recruitment_account_revocation AFTER UPDATE OF status,deleted_at ON users
  FOR EACH ROW WHEN ((NEW.status<>'ACTIVE' OR NEW.deleted_at IS NOT NULL)
    AND (OLD.status IS DISTINCT FROM NEW.status OR OLD.deleted_at IS DISTINCT FROM NEW.deleted_at))
  EXECUTE FUNCTION lumi_recruitment_account_revocation();

DO $$
DECLARE
  account record;
  pair record;
BEGIN
  FOR account IN SELECT id,status,deleted_at FROM users WHERE status<>'ACTIVE' OR deleted_at IS NOT NULL LOOP
    PERFORM lumi_revoke_recruitment_access(account.id,NULL,account.status IN ('DELETION_PENDING','DELETED') OR account.deleted_at IS NOT NULL);
  END LOOP;
  FOR pair IN SELECT blocker_id,blocked_id FROM blocks LOOP
    PERFORM lumi_revoke_recruitment_access(pair.blocker_id,pair.blocked_id);
  END LOOP;
END $$;

COMMIT;
