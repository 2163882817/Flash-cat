BEGIN;

-- CreateEnum
CREATE TYPE "ConsentDocumentType" AS ENUM ('USER_AGREEMENT', 'PRIVACY_POLICY');

-- CreateEnum
CREATE TYPE "ConsentDecision" AS ENUM ('ACCEPTED', 'WITHDRAWN');

-- CreateTable
CREATE TABLE "consent_records" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "event_sequence" BIGSERIAL NOT NULL,
    "user_id" UUID NOT NULL,
    "document_type" "ConsentDocumentType" NOT NULL,
    "document_version" VARCHAR(64) NOT NULL,
    "decision" "ConsentDecision" NOT NULL,
    "recorded_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "consent_records_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "consent_records_event_sequence_key" ON "consent_records"("event_sequence");

-- CreateIndex
CREATE INDEX "consent_records_user_document_history_idx" ON "consent_records"("user_id", "document_type", "document_version", "event_sequence");

-- AddForeignKey
ALTER TABLE "consent_records" ADD CONSTRAINT "consent_records_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Prisma schema cannot express this CHECK; keep it in the reviewed migration.
ALTER TABLE "consent_records" ADD CONSTRAINT "consent_records_document_version_check"
CHECK ("document_version" ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$');

COMMIT;
