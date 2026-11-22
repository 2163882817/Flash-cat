import { PGlite } from '@electric-sql/pglite';
import { readFile } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { storePhoneLoginIdentity, findPhoneLoginIdentity } from '../../../packages/database/tests/fixtures/legacy-phone-identities.ts';
import { createPhoneProtector } from './fixtures/legacy-phone-protection.js';

const PHONE = '19900000001';
const vault = createPhoneProtector({ namespace: 'local', activeEncryptionKeyId: 'test-enc', encryptionKeys: [{ id: 'test-enc', secret: randomBytes(32) }], lookupKey: { id: 'test-idx', secret: randomBytes(32) } });
let db: PGlite;
beforeAll(async () => {
  db = await PGlite.create();
  for (const name of ['0_init','20261028080000_consent_records','20261028090000_scoped_roles','20261028100000_social_relationships','20261029090000_session_storage','20261029100000_refresh_rotation','20261029110000_phone_identities']) {
    await db.exec(await readFile(new URL(`../../../packages/database/prisma/migrations/${name}/migration.sql`, import.meta.url), 'utf8'));
  }
}, 30000);
afterAll(async () => { await db?.close(); });
const user = async () => (await db.query<{ id: string }>('INSERT INTO users DEFAULT VALUES RETURNING id')).rows[0].id;

it('实际加密后落库，手机号 HMAC 检索只返回元数据，受控读取可完成认证解密', async () => {
  const userId = await user(), protectedPhone = vault.seal(userId, PHONE);
  const stored = await storePhoneLoginIdentity(db, { userId, ...protectedPhone.storage() });
  expect(await findPhoneLoginIdentity(db, { identifierHmac: vault.lookup(PHONE) })).toEqual(stored);
  expect(Object.keys(stored).sort()).toEqual(['createdAt','id','provider','userId']);
  const row = (await db.query<{ encrypted_identifier: string; identifier_hmac: string }>('SELECT encrypted_identifier,identifier_hmac FROM login_identities WHERE id=$1', [stored.id])).rows[0];
  expect(JSON.stringify(row)).not.toContain(PHONE);
  expect(vault.open({ userId, encryptedIdentifier: row.encrypted_identifier, identifierHmac: row.identifier_hmac })?.reveal()).toBe(PHONE);
  expect(vault.open({ userId: await user(), encryptedIdentifier: row.encrypted_identifier, identifierHmac: row.identifier_hmac })).toBeNull();
});

it('相同号码重新随机加密仍命中同一检索约束，不能抢占其他账号', async () => {
  const first = await user(), second = await user();
  const original = vault.seal(first, '19900000002'), another = vault.seal(second, '19900000002');
  expect(original.storage().encryptedIdentifier).not.toBe(another.storage().encryptedIdentifier);
  expect(original.storage().identifierHmac).toBe(another.storage().identifierHmac);
  const stored = await storePhoneLoginIdentity(db, { userId: first, ...original.storage() });
  await expect(storePhoneLoginIdentity(db, { userId: second, ...another.storage() })).rejects.toMatchObject({ code: '23505' });
  expect((await findPhoneLoginIdentity(db, { identifierHmac: vault.lookup('19900000002') }))?.userId).toBe(stored.userId);
});

it('身份绑定与注册外层事务一起回滚，不自动写同意记录或发放会话', async () => {
  const userId = await user(), material = vault.seal(userId, '19900000003').storage();
  await expect(db.transaction(async tx => { await storePhoneLoginIdentity(tx, { userId, ...material }); throw new Error('abort-test'); })).rejects.toThrow('abort-test');
  expect(await findPhoneLoginIdentity(db, { identifierHmac: material.identifierHmac })).toBeNull();
  expect((await db.query('SELECT id FROM sessions WHERE user_id=$1', [userId])).rows).toHaveLength(0);
  expect((await db.query('SELECT id FROM consent_records WHERE user_id=$1', [userId])).rows).toHaveLength(0);
});
