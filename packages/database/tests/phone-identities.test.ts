import { PGlite } from '@electric-sql/pglite';
import { readFile } from 'node:fs/promises';
import { createHash, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { ContractValidationError } from '@lumi/contracts';
import { storePhoneLoginIdentity, findPhoneLoginIdentity, PhoneIdentityStorageError } from './fixtures/legacy-phone-identities.ts';

let db: PGlite, legacyUser: string, legacyId: string;
const fakeId = '123e4567-e89b-42d3-a456-426614174099';
const migration = new URL('../prisma/migrations/20261029110000_phone_identities/migration.sql', import.meta.url);
// Format-only fixtures; real AEAD/HMAC integration is covered in the API tests.
const cipher = `lumi.p1.local.enc1.${Buffer.alloc(12, 1).toString('base64url')}.${Buffer.alloc(11, 2).toString('base64url')}.${Buffer.alloc(16, 3).toString('base64url')}`;
const index = () => `p1.local.idx1.${createHash('sha256').update(randomUUID()).digest('hex')}`;
const user = async () => (await db.query<{ id: string }>('INSERT INTO users DEFAULT VALUES RETURNING id')).rows[0].id;
const input = (userId: string) => ({ userId, encryptedIdentifier: cipher, identifierHmac: index() });
const sql = "INSERT INTO login_identities(user_id,provider,encrypted_identifier,identifier_hmac) VALUES ($1,'sms_cn',$2,$3) RETURNING id";
beforeAll(async () => {
  db = await PGlite.create();
  for (const name of ['0_init','20261028080000_consent_records','20261028090000_scoped_roles','20261028100000_social_relationships','20261029090000_session_storage','20261029100000_refresh_rotation']) {
    await db.exec(await readFile(new URL(`../prisma/migrations/${name}/migration.sql`, import.meta.url), 'utf8'));
  }
  legacyUser = await user(); const data = input(legacyUser);
  legacyId = (await db.query<{ id: string }>(sql, [data.userId, data.encryptedIdentifier, data.identifierHmac])).rows[0].id;
  await db.query("INSERT INTO login_identities(user_id,provider,encrypted_identifier,identifier_hmac) VALUES ($1,'future_provider','unrelated','unrelated')", [legacyUser]);
  await db.exec(await readFile(migration, 'utf8'));
}, 30000);
afterAll(async () => { await db?.close(); });

it('迁移保留格式兼容手机号身份及其他 provider，不自动注册账号或同意记录', async () => {
  expect((await db.query('SELECT id FROM login_identities WHERE id=$1', [legacyId])).rows).toHaveLength(1);
  expect((await db.query("SELECT id FROM login_identities WHERE provider='future_provider'")).rows).toHaveLength(1);
  expect((await db.query('SELECT id FROM consent_records')).rows).toHaveLength(0);
});

it('创建与 HMAC 检索返回冻结元数据，不输出密文、摘要或手机号', async () => {
  const data = input(await user()); const result = await storePhoneLoginIdentity(db, data);
  expect(result).toMatchObject({ userId: data.userId, provider: 'sms_cn' });
  expect(Object.keys(result).sort()).toEqual(['createdAt','id','provider','userId']);
  expect(Object.isFrozen(result)).toBe(true);
  expect(await findPhoneLoginIdentity(db, { identifierHmac: data.identifierHmac })).toEqual(result);
  expect(await findPhoneLoginIdentity(db, { identifierHmac: index() })).toBeNull();
});

it('相同检索标识不能绑定第二个用户，一个用户也不能静默增加第二个手机号身份', async () => {
  const data = input(await user()); await storePhoneLoginIdentity(db, data);
  await expect(storePhoneLoginIdentity(db, { ...data, userId: await user() })).rejects.toMatchObject({ code: '23505' });
  await expect(storePhoneLoginIdentity(db, { ...data, identifierHmac: index() })).rejects.toMatchObject({ code: '23505' });
});

it('仅 ACTIVE/未软删除用户可新建，不存在与不可用账号失败', async () => {
  for (const status of ['RESTRICTED','DELETION_PENDING','DELETED']) {
    const owner = await user(); await db.query('UPDATE users SET status=$2 WHERE id=$1', [owner, status]);
    await expect(storePhoneLoginIdentity(db, input(owner))).rejects.toMatchObject({ code: 'PHONE_IDENTITY_USER_UNAVAILABLE' });
  }
  const owner = await user(); await db.query('UPDATE users SET deleted_at=statement_timestamp() WHERE id=$1', [owner]);
  await expect(storePhoneLoginIdentity(db, input(owner))).rejects.toBeInstanceOf(PhoneIdentityStorageError);
  await expect(storePhoneLoginIdentity(db, input(fakeId))).rejects.toMatchObject({ code: 'PHONE_IDENTITY_USER_UNAVAILABLE' });
});

it('检索保留不可用账号的身份，不将受限账号误当未注册，且不匹配其他 provider', async () => {
  const data = input(await user()), stored = await storePhoneLoginIdentity(db, data);
  await db.query("UPDATE users SET status='DELETION_PENDING' WHERE id=$1", [data.userId]);
  expect(await findPhoneLoginIdentity(db, { identifierHmac: data.identifierHmac })).toEqual(stored);
  const privateIndex = index();
  await db.query("INSERT INTO login_identities(user_id,provider,encrypted_identifier,identifier_hmac) VALUES ($1,'future_provider','unrelated',$2)", [await user(), privateIndex]);
  expect(await findPhoneLoginIdentity(db, { identifierHmac: privateIndex })).toBeNull();
});

it('SQL CHECK 拒绝明文/普通哈希、换环境或非规范密文编码', async () => {
  for (const [encrypted, identifierHmac] of [['19900000001', index()], [cipher, 'a'.repeat(64)], [cipher, index().replace('.local.', '.staging.')], [cipher + '\n', index()], [cipher + '=', index()], [cipher.slice(0, -1) + 'B', index()]]) {
    await expect(db.query(sql, [await user(), encrypted, identifierHmac])).rejects.toMatchObject({ code: '23514' });
  }
});

it('手机号身份不能换归属、provider、密文、检索标识或创建时间，用户物理删除受限', async () => {
  const data = input(await user()), stored = await storePhoneLoginIdentity(db, data);
  for (const [column, value] of [['user_id', await user()], ['provider','future_provider'], ['encrypted_identifier',cipher.replace('enc1','enc2')], ['identifier_hmac',index()], ['created_at',new Date(0)]]) {
    await expect(db.query(`UPDATE login_identities SET ${column}=$2 WHERE id=$1`, [stored.id, value])).rejects.toMatchObject({ code: 'P0001', message: 'PHONE_IDENTITY_IMMUTABLE' });
  }
  await expect(db.query('DELETE FROM users WHERE id=$1', [data.userId])).rejects.toMatchObject({ code: '23503' });
});

it('绑定随外层注册事务回滚，非 READ COMMITTED 写入拒绝', async () => {
  const data = input(await user());
  await expect(db.transaction(async tx => { await storePhoneLoginIdentity(tx, data); throw new Error('abort-test'); })).rejects.toThrow('abort-test');
  expect(await findPhoneLoginIdentity(db, { identifierHmac: data.identifierHmac })).toBeNull();
  await expect(db.transaction(async tx => {
    await tx.exec('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ'); await storePhoneLoginIdentity(tx, data);
  })).rejects.toMatchObject({ code: 'PHONE_IDENTITY_ISOLATION_UNSUPPORTED' });
});

it('严格输入在 query 前拒绝，不接受原始手机号或自定义 provider/创建时间', async () => {
  const client = { query: vi.fn().mockResolvedValue({ rows: [] }) }, good = input(legacyUser);
  for (const value of [null, [], { ...good, userId: `${legacyUser}\n` }, { ...good, phone: '19900000001' }, { ...good, provider: 'sms_cn' }, { ...good, encryptedIdentifier: 'SYNTHETIC_SECRET' }, { ...good, identifierHmac: 'a'.repeat(64) }, { ...good, createdAt: new Date() }]) {
    await expect(storePhoneLoginIdentity(client, value)).rejects.toBeInstanceOf(ContractValidationError);
  }
  await expect(findPhoneLoginIdentity(client, { identifierHmac: 'SYNTHETIC_SECRET' })).rejects.toBeInstanceOf(ContractValidationError);
  expect(client.query).not.toHaveBeenCalled();
});

it('参数化和输出白名单，不信任错误归属/provider/匹配标识或缺失结果', async () => {
  const data = input(await user());
  const recording = { query: vi.fn((statement: string, values: unknown[]) => db.query(statement, values)) };
  const stored = await storePhoneLoginIdentity(recording, data);
  expect(recording.query.mock.calls[0][0]).not.toContain(data.encryptedIdentifier);
  expect(recording.query.mock.calls[0][1]).toEqual([data.userId, data.encryptedIdentifier, data.identifierHmac]);
  const mock = (rows: unknown[]) => ({ query: async () => ({ rows }) });
  expect(await findPhoneLoginIdentity(mock([{ ...stored, matchKey: data.identifierHmac, phone: 'private', encryptedIdentifier: cipher }]), { identifierHmac: data.identifierHmac })).toEqual(stored);
  for (const rows of [[], [{ ...stored, userId: fakeId }], [{ ...stored, provider: 'other' }], [stored, stored]]) {
    await expect(storePhoneLoginIdentity(mock(rows), data)).rejects.toBeInstanceOf(ContractValidationError);
  }
  await expect(findPhoneLoginIdentity(mock([{ ...stored, matchKey: index() }]), { identifierHmac: data.identifierHmac })).rejects.toBeInstanceOf(ContractValidationError);
});

it('已存在明文 sms_cn 记录导致迁移整体失败，不静默加密或删改旧数据', async () => {
  const old = await PGlite.create();
  try {
    await old.exec(await readFile(new URL('../prisma/migrations/0_init/migration.sql', import.meta.url), 'utf8'));
    const owner = (await old.query<{ id: string }>('INSERT INTO users DEFAULT VALUES RETURNING id')).rows[0].id;
    await old.query(sql, [owner, '19900000001', 'plain-index']);
    await expect(old.exec(await readFile(migration, 'utf8'))).rejects.toMatchObject({ code: '23514' });
    await old.exec('ROLLBACK');
    expect((await old.query<{ encrypted_identifier: string }>('SELECT encrypted_identifier FROM login_identities')).rows[0].encrypted_identifier).toBe('19900000001');
    expect((await old.query("SELECT conname FROM pg_constraint WHERE conname='phone_identity_lookup'")).rows).toHaveLength(0);
  } finally { await old.close(); }
}, 15000);
