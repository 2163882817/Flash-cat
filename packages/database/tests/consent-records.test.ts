import { PGlite } from '@electric-sql/pglite';
import { readFile } from 'node:fs/promises';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { ContractValidationError, decodeObjectId } from '@lumi/contracts';
import { appendConsentRecord } from '@lumi/database';

let db: PGlite;
let legacyId: string;
const insert = 'INSERT INTO consent_records (user_id, document_type, document_version, decision) VALUES ($1, $2, $3, $4)';
const action = (userId: string) => ({ userId, documentType: 'USER_AGREEMENT', documentVersion: 'test-v1', decision: 'ACCEPTED' });
const newUser = async () => (await db.query<{ id: string }>('INSERT INTO users DEFAULT VALUES RETURNING id')).rows[0].id;
const forbidden = () => { throw new Error('Unknown private field was accessed'); };

beforeAll(async () => {
  db = await PGlite.create();
  await db.exec(await readFile(new URL('../prisma/migrations/0_init/migration.sql', import.meta.url), 'utf8'));
  legacyId = await newUser();
  await db.query('INSERT INTO profiles (user_id, nickname) VALUES ($1, $2)', [legacyId, '已有资料']);
  await db.exec(await readFile(new URL('../prisma/migrations/20261028080000_consent_records/migration.sql', import.meta.url), 'utf8'));
}, 30000);
afterAll(async () => { await db?.close(); });

it('增量 SQL 在嵌入式 PostgreSQL 实际执行，保留已有用户和资料', async () => {
  expect((await db.query<{ nickname: string }>('SELECT nickname FROM profiles WHERE user_id = $1', [legacyId])).rows[0].nickname).toBe('已有资料');
  const columns = (await db.query<{ column_name: string; data_type: string; column_default: string | null }>("SELECT column_name, data_type, column_default FROM information_schema.columns WHERE table_name = 'consent_records' ORDER BY ordinal_position")).rows;
  expect(columns.map(column => column.column_name)).toEqual(['id', 'event_sequence', 'user_id', 'document_type', 'document_version', 'decision', 'recorded_at']);
  expect(columns.find(column => column.column_name === 'decision')?.column_default).toBeNull();
  expect(columns.find(column => column.column_name === 'recorded_at')?.data_type).toBe('timestamp with time zone');
});

it('写入入口只投影约定字段，ID 与时间由数据库生成，返回对象冻结', async () => {
  const userId = await newUser();
  const before = Date.now();
  const result = await appendConsentRecord(db, { ...action(userId), get recordedAt() { return forbidden(); }, get phone() { return forbidden(); }, get uid() { return forbidden(); } });
  expect(result).toMatchObject(action(userId));
  expect(decodeObjectId(result.id)).toBe(result.id);
  expect(Date.parse(result.recordedAt)).toBeGreaterThanOrEqual(before - 1000);
  expect(Date.parse(result.recordedAt)).toBeLessThanOrEqual(Date.now() + 1000);
  expect(Object.isFrozen(result)).toBe(true);
  expect(Object.keys(result)).toEqual(['id', 'userId', 'documentType', 'documentVersion', 'decision', 'recordedAt']);
});

it('数据库拒绝不存在的用户，不生成无归属同意记录', async () => {
  await expect(db.query(insert, ['123e4567-e89b-42d3-a456-426614174099', 'USER_AGREEMENT', 'test-v1', 'ACCEPTED'])).rejects.toMatchObject({ code: '23503' });
});

it('数据库没有默认同意，缺少决定或非法枚举直接失败', async () => {
  const id = await newUser();
  await expect(db.query('INSERT INTO consent_records (user_id, document_type, document_version) VALUES ($1, $2, $3)', [id, 'USER_AGREEMENT', 'test-v1'])).rejects.toMatchObject({ code: '23502' });
  await expect(db.query(insert, [id, 'USER_AGREEMENT', 'test-v1', 'true'])).rejects.toMatchObject({ code: '22P02' });
  await expect(db.query(insert, [id, 'UNKNOWN_POLICY', 'test-v1', 'ACCEPTED'])).rejects.toMatchObject({ code: '22P02' });
});

it('数据库 CHECK 拒绝空白、换行及不合约定的版本；64 字符边界可写', async () => {
  const id = await newUser();
  for (const version of ['', ' ', 'test-v1\n', ' test-v1', 'v/1', '_v1']) {
    await expect(db.query(insert, [id, 'USER_AGREEMENT', version, 'ACCEPTED'])).rejects.toMatchObject({ code: '23514' });
  }
  await expect(db.query(insert, [id, 'USER_AGREEMENT', 'v'.repeat(65), 'ACCEPTED'])).rejects.toMatchObject({ code: '22001' });
  await expect(appendConsentRecord(db, { ...action(id), documentVersion: 'v'.repeat(64) })).resolves.toMatchObject({ documentVersion: 'v'.repeat(64) });
});

it('接受、撤回和再次接受均新增事件，不覆盖旧决定', async () => {
  const id = await newUser();
  const [accepted, withdrawn, acceptedAgain] = await db.transaction(async tx => [
    await appendConsentRecord(tx, action(id)),
    await appendConsentRecord(tx, { ...action(id), decision: 'WITHDRAWN' }),
    await appendConsentRecord(tx, action(id)),
  ]);
  expect(new Set([accepted.id, withdrawn.id, acceptedAgain.id]).size).toBe(3);
  expect(accepted.recordedAt).toBe(withdrawn.recordedAt);
  const rows = (await db.query<{ id: string; decision: string }>('SELECT id, decision FROM consent_records WHERE user_id = $1 ORDER BY event_sequence', [id])).rows;
  expect(rows).toHaveLength(3);
  expect(rows.map(row => row.decision)).toEqual(['ACCEPTED', 'WITHDRAWN', 'ACCEPTED']);
  expect(rows.find(row => row.id === accepted.id)?.decision).toBe('ACCEPTED');
  expect(rows.find(row => row.id === withdrawn.id)?.decision).toBe('WITHDRAWN');
});

it('协议与隐私政策、不同版本及不同用户的记录独立保存', async () => {
  const first = await newUser();
  const second = await newUser();
  await appendConsentRecord(db, action(first));
  await appendConsentRecord(db, { ...action(first), documentType: 'PRIVACY_POLICY' });
  await appendConsentRecord(db, { ...action(first), documentVersion: 'test-v2' });
  await appendConsentRecord(db, action(second));
  const rows = (await db.query<{ user_id: string; document_type: string; document_version: string }>('SELECT user_id, document_type, document_version FROM consent_records WHERE user_id = $1', [first])).rows;
  expect(rows).toHaveLength(3);
  expect(rows.every(row => row.user_id === first)).toBe(true);
  expect(rows.some(row => row.document_type === 'PRIVACY_POLICY')).toBe(true);
  expect(rows.some(row => row.document_version === 'test-v2')).toBe(true);
});

it('删除用户不会级联抹去记录，清理需由后续明确流程执行', async () => {
  const id = await newUser();
  await appendConsentRecord(db, action(id));
  await expect(db.query('DELETE FROM users WHERE id = $1', [id])).rejects.toMatchObject({ code: '23503' });
});

it('非法输入在调用数据库前拒绝，不默认文档或决定', async () => {
  const client = { query: vi.fn().mockResolvedValue({ rows: [] }) };
  const valid = action(legacyId);
  for (const value of [null, [], { ...valid, userId: 'me' }, { ...valid, decision: undefined }, { ...valid, decision: true }, { ...valid, documentType: undefined }, { ...valid, documentVersion: 'test-v1\n' }]) {
    await expect(appendConsentRecord(client, value)).rejects.toBeInstanceOf(ContractValidationError);
  }
  expect(client.query).not.toHaveBeenCalled();
});

it('不将非法版本拼入 SQL 或写进校验错误', async () => {
  const client = { query: vi.fn().mockResolvedValue({ rows: [] }) };
  const invalidVersion = "private-test'; DROP TABLE users; --";
  await expect(appendConsentRecord(client, { ...action(legacyId), documentVersion: invalidVersion })).rejects.toThrow('documentVersion');
  try { await appendConsentRecord(client, { ...action(legacyId), documentVersion: invalidVersion }); } catch (error) { expect(String(error)).not.toContain(invalidVersion); }
  expect(client.query).not.toHaveBeenCalled();
});

it('调用方事务失败时已写入记录也回滚，可用于后续注册的原子事务', async () => {
  const id = await newUser();
  await expect(db.transaction(async tx => {
    await appendConsentRecord(tx, action(id));
    await appendConsentRecord(tx, action('123e4567-e89b-42d3-a456-426614174099'));
  })).rejects.toMatchObject({ code: '23503' });
  expect((await db.query('SELECT id FROM consent_records WHERE user_id = $1', [id])).rows).toHaveLength(0);
});

it('写入结果缺失或归属不匹配时失败，不把错误结果交给调用者', async () => {
  await expect(appendConsentRecord({ query: async () => ({ rows: [] }) }, action(legacyId))).rejects.toThrow('consentResult');
  const wrong = { ...action('123e4567-e89b-42d3-a456-426614174099'), id: '123e4567-e89b-42d3-a456-426614174098', recordedAt: new Date() };
  await expect(appendConsentRecord({ query: async () => ({ rows: [wrong] }) }, action(legacyId))).rejects.toThrow('consentResult');
});
