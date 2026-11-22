BEGIN;

-- CreateTable
CREATE TABLE "follows" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "follower_id" UUID NOT NULL,
    "followee_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "follows_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "blocks" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "blocker_id" UUID NOT NULL,
    "blocked_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "blocks_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "follows_followee_id_idx" ON "follows"("followee_id");

-- CreateIndex
CREATE UNIQUE INDEX "follows_follower_id_followee_id_key" ON "follows"("follower_id", "followee_id");

-- CreateIndex
CREATE INDEX "blocks_blocked_id_idx" ON "blocks"("blocked_id");

-- CreateIndex
CREATE UNIQUE INDEX "blocks_blocker_id_blocked_id_key" ON "blocks"("blocker_id", "blocked_id");

-- AddForeignKey
ALTER TABLE "follows" ADD CONSTRAINT "follows_follower_id_fkey" FOREIGN KEY ("follower_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "follows" ADD CONSTRAINT "follows_followee_id_fkey" FOREIGN KEY ("followee_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "blocks" ADD CONSTRAINT "blocks_blocker_id_fkey" FOREIGN KEY ("blocker_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "blocks" ADD CONSTRAINT "blocks_blocked_id_fkey" FOREIGN KEY ("blocked_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Custom relationship rules (Prisma schema cannot express these).
ALTER TABLE follows ADD CONSTRAINT follows_not_self CHECK (follower_id <> followee_id);
ALTER TABLE blocks ADD CONSTRAINT blocks_not_self CHECK (blocker_id <> blocked_id);

CREATE FUNCTION guard_relationship_insert() RETURNS trigger
LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog, public AS $$
DECLARE source_id uuid; target_id uuid; locked_count integer;
BEGIN
  IF current_setting('transaction_isolation') <> 'read committed' THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'RELATIONSHIP_ISOLATION_UNSUPPORTED';
  END IF;
  IF TG_TABLE_NAME = 'follows' THEN
    source_id := NEW.follower_id; target_id := NEW.followee_id;
  ELSE
    source_id := NEW.blocker_id; target_id := NEW.blocked_id;
  END IF;
  -- Let CHECK / FK report invalid self or missing endpoints without side effects.
  IF source_id = target_id THEN RETURN NEW; END IF;
  PERFORM id FROM public.users WHERE id IN (source_id, target_id) ORDER BY id FOR UPDATE;
  GET DIAGNOSTICS locked_count = ROW_COUNT;
  IF locked_count <> 2 THEN RETURN NEW; END IF;
  IF TG_TABLE_NAME = 'follows' THEN
    IF EXISTS (SELECT 1 FROM public.blocks
      WHERE (blocker_id = source_id AND blocked_id = target_id)
         OR (blocker_id = target_id AND blocked_id = source_id)) THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'RELATIONSHIP_BLOCKED';
    END IF;
    IF EXISTS (SELECT 1 FROM public.users WHERE id IN (source_id, target_id)
      AND (status <> 'ACTIVE' OR deleted_at IS NOT NULL)) THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'RELATIONSHIP_USER_UNAVAILABLE';
    END IF;
  ELSE
    -- Same statement/transaction: blocking cannot commit without removing follows.
    DELETE FROM public.follows
      WHERE (follower_id = source_id AND followee_id = target_id)
         OR (follower_id = target_id AND followee_id = source_id);
  END IF;
  RETURN NEW;
END;
$$;

CREATE FUNCTION reject_relationship_update() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'RELATIONSHIP_IMMUTABLE';
END;
$$;

CREATE TRIGGER follows_guard_insert BEFORE INSERT ON follows
FOR EACH ROW EXECUTE FUNCTION guard_relationship_insert();
CREATE TRIGGER blocks_guard_insert BEFORE INSERT ON blocks
FOR EACH ROW EXECUTE FUNCTION guard_relationship_insert();
CREATE TRIGGER follows_reject_update BEFORE UPDATE ON follows
FOR EACH ROW EXECUTE FUNCTION reject_relationship_update();
CREATE TRIGGER blocks_reject_update BEFORE UPDATE ON blocks
FOR EACH ROW EXECUTE FUNCTION reject_relationship_update();

COMMIT;
