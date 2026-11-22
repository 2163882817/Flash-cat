import { ContractValidationError, decodeObjectId, decodeUtcTimestamp } from '@lumi/contracts';
import type { ObjectId, UtcTimestamp } from '@lumi/contracts';
import type { DatabaseSqlClient } from './sql-client.ts';

type DocumentType = 'USER_AGREEMENT' | 'PRIVACY_POLICY';
type Decision = 'ACCEPTED' | 'WITHDRAWN';
export interface ConsentRecord {
  readonly id: ObjectId;
  readonly userId: ObjectId;
  readonly documentType: DocumentType;
  readonly documentVersion: string;
  readonly decision: Decision;
  readonly recordedAt: UtcTimestamp;
}

// Compatible with a pg client/transaction. No default connection or demo fallback.
export type ConsentSqlClient = DatabaseSqlClient;

function fields(value: unknown) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new ContractValidationError('consent');
  const input = value as Record<string, unknown>;
  const userId = decodeObjectId(input.userId);
  if (input.documentType !== 'USER_AGREEMENT' && input.documentType !== 'PRIVACY_POLICY') throw new ContractValidationError('documentType');
  if (input.decision !== 'ACCEPTED' && input.decision !== 'WITHDRAWN') throw new ContractValidationError('decision');
  if (typeof input.documentVersion !== 'string' || input.documentVersion.length > 64 || !/^[A-Za-z0-9]/.test(input.documentVersion) || /[^A-Za-z0-9._-]/.test(input.documentVersion)) throw new ContractValidationError('documentVersion');
  return { userId, documentType: input.documentType as DocumentType, documentVersion: input.documentVersion, decision: input.decision as Decision };
}

// Called with identity and policy-version checks already performed by the service.
// This low-level INSERT is not evidence of informed consent or authorization.
export async function appendConsentRecord(client: ConsentSqlClient, value: unknown): Promise<ConsentRecord> {
  const input = fields(value);
  const result = await client.query(
    `INSERT INTO "consent_records" ("user_id", "document_type", "document_version", "decision")
     VALUES ($1, $2, $3, $4)
     RETURNING "id", "user_id" AS "userId", "document_type" AS "documentType",
       "document_version" AS "documentVersion", "decision", "recorded_at" AS "recordedAt"`,
    [input.userId, input.documentType, input.documentVersion, input.decision],
  );
  if (result.rows.length !== 1) throw new ContractValidationError('consentResult');
  const row = result.rows[0] as Record<string, unknown> | null;
  if (!row || typeof row !== 'object') throw new ContractValidationError('consentResult');
  const output = fields(row);
  if (output.userId !== input.userId || output.documentType !== input.documentType || output.documentVersion !== input.documentVersion || output.decision !== input.decision) throw new ContractValidationError('consentResult');
  return Object.freeze({
    id: decodeObjectId(row.id), ...output,
    recordedAt: decodeUtcTimestamp(row.recordedAt instanceof Date ? row.recordedAt.toISOString() : row.recordedAt),
  });
}
