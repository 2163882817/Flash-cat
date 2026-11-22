BEGIN;

-- CreateEnum
CREATE TYPE "RoleCode" AS ENUM ('BOARD_MODERATOR', 'DATA_EDITOR', 'OPERATOR', 'SUPER_ADMIN');

-- CreateEnum
CREATE TYPE "RoleScope" AS ENUM ('GLOBAL', 'BOARD');

-- CreateTable
CREATE TABLE "boards" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "slug" VARCHAR(64) NOT NULL,
    "name" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "revision" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "boards_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "roles" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "code" "RoleCode" NOT NULL,
    "scope" "RoleScope" NOT NULL,
    "label" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "revision" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "roles_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "user_roles" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "user_id" UUID NOT NULL,
    "role_id" UUID NOT NULL,
    "scope" "RoleScope" NOT NULL,
    "board_id" UUID,
    "granted_by_id" UUID NOT NULL,
    "grant_reason" VARCHAR(500) NOT NULL,
    "granted_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "revoked_by_id" UUID,
    "revoke_reason" VARCHAR(500),
    "revoked_at" TIMESTAMPTZ(6),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "revision" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "user_roles_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "boards_slug_key" ON "boards"("slug");

-- CreateIndex
CREATE UNIQUE INDEX "roles_code_key" ON "roles"("code");

-- CreateIndex
CREATE UNIQUE INDEX "roles_id_scope_key" ON "roles"("id", "scope");

-- CreateIndex
CREATE INDEX "user_roles_user_id_revoked_at_idx" ON "user_roles"("user_id", "revoked_at");

-- CreateIndex
CREATE INDEX "user_roles_board_id_idx" ON "user_roles"("board_id");

-- AddForeignKey
ALTER TABLE "user_roles" ADD CONSTRAINT "user_roles_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_roles" ADD CONSTRAINT "user_roles_granted_by_id_fkey" FOREIGN KEY ("granted_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_roles" ADD CONSTRAINT "user_roles_revoked_by_id_fkey" FOREIGN KEY ("revoked_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_roles" ADD CONSTRAINT "user_roles_role_id_scope_fkey" FOREIGN KEY ("role_id", "scope") REFERENCES "roles"("id", "scope") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_roles" ADD CONSTRAINT "user_roles_board_id_fkey" FOREIGN KEY ("board_id") REFERENCES "boards"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Custom rules not represented in Prisma schema.
ALTER TABLE "boards" ADD CONSTRAINT "boards_identity_check"
CHECK (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' AND name ~ '[^[:space:]]' AND revision >= 1);
ALTER TABLE "roles" ADD CONSTRAINT "roles_scope_check"
CHECK (((code = 'BOARD_MODERATOR' AND scope = 'BOARD') OR (code <> 'BOARD_MODERATOR' AND scope = 'GLOBAL'))
  AND label ~ '[^[:space:]]' AND revision >= 1);
ALTER TABLE "user_roles" ADD CONSTRAINT "user_roles_scope_check"
CHECK ((scope = 'BOARD' AND board_id IS NOT NULL) OR (scope = 'GLOBAL' AND board_id IS NULL));
ALTER TABLE "user_roles" ADD CONSTRAINT "user_roles_audit_check"
CHECK (grant_reason ~ '[^[:space:]]' AND revision >= 1 AND (
  (revoked_at IS NULL AND revoked_by_id IS NULL AND revoke_reason IS NULL) OR
  (revoked_at IS NOT NULL AND revoked_by_id IS NOT NULL AND revoke_reason IS NOT NULL
   AND revoke_reason ~ '[^[:space:]]' AND revoked_at >= granted_at)
));
CREATE UNIQUE INDEX "user_roles_active_global_key" ON "user_roles" (user_id, role_id)
WHERE revoked_at IS NULL AND scope = 'GLOBAL';
CREATE UNIQUE INDEX "user_roles_active_board_key" ON "user_roles" (user_id, role_id, board_id)
WHERE revoked_at IS NULL AND scope = 'BOARD';

-- Seed definitions only: no accounts, boards or privileged assignments.
INSERT INTO roles (code, scope, label) VALUES
  ('BOARD_MODERATOR', 'BOARD', '板块版主'),
  ('DATA_EDITOR', 'GLOBAL', '资料管理员'),
  ('OPERATOR', 'GLOBAL', '运营'),
  ('SUPER_ADMIN', 'GLOBAL', '超级管理员');

COMMIT;
