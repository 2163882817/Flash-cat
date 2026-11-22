BEGIN;

-- F08 资料修改审核队列：昵称/简介先审后展示；公开快照（profile_publications）保持不变。
CREATE TABLE profile_revisions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE ON UPDATE RESTRICT,
  nickname VARCHAR(20) NOT NULL,
  avatar_media_id UUID,
  bio TEXT NOT NULL DEFAULT '',
  interest_ids UUID[] NOT NULL DEFAULT '{}',
  status VARCHAR(16) NOT NULL DEFAULT 'PENDING_REVIEW'
    CHECK(status IN ('PENDING_REVIEW','APPROVED','REJECTED','WITHDRAWN')),
  misleading BOOLEAN NOT NULL DEFAULT FALSE,
  reject_reason VARCHAR(500),
  reviewed_by_admin_id UUID REFERENCES admin_accounts(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  reviewed_at TIMESTAMPTZ(6),
  CONSTRAINT profile_revisions_nickname CHECK(char_length(nickname) BETWEEN 2 AND 20),
  CONSTRAINT profile_revisions_bio CHECK(char_length(bio) <= 200),
  -- 待审行没有审核结论；批准/驳回必须带审核人与时间，驳回必须带理由；撤回由用户本人触发，无审核人。
  CONSTRAINT profile_revisions_outcome CHECK(
    (status = 'PENDING_REVIEW' AND reject_reason IS NULL AND reviewed_at IS NULL AND reviewed_by_admin_id IS NULL)
    OR (status = 'APPROVED' AND reject_reason IS NULL AND reviewed_at IS NOT NULL AND reviewed_by_admin_id IS NOT NULL)
    OR (status = 'REJECTED' AND reviewed_at IS NOT NULL AND reviewed_by_admin_id IS NOT NULL
        AND reject_reason IS NOT NULL AND char_length(btrim(reject_reason)) > 0)
    OR (status = 'WITHDRAWN' AND reject_reason IS NULL AND reviewed_at IS NOT NULL AND reviewed_by_admin_id IS NULL)
  )
);

-- 同一账号同时最多一条待审修订；历史决定保留在表中。
CREATE UNIQUE INDEX profile_revisions_one_pending_idx ON profile_revisions(user_id) WHERE status = 'PENDING_REVIEW';
CREATE INDEX profile_revisions_queue_idx ON profile_revisions(created_at, id) WHERE status = 'PENDING_REVIEW';
CREATE INDEX profile_revisions_user_status_idx ON profile_revisions(user_id, status);

-- 已决/已撤回的行整体冻结；待审行允许服务替换提交内容（用户改主意重新提交），但归属不可改。
CREATE FUNCTION lumi_guard_profile_revision() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF OLD.status <> 'PENDING_REVIEW' THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'PROFILE_REVISION_DECIDED';
  END IF;
  IF NEW.user_id IS DISTINCT FROM OLD.user_id THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'PROFILE_REVISION_IMMUTABLE_SUBMISSION';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER profile_revisions_guard BEFORE UPDATE ON profile_revisions
FOR EACH ROW EXECUTE FUNCTION lumi_guard_profile_revision();

COMMIT;
