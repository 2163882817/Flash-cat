import { PGlite } from '@electric-sql/pglite';
import { readFile } from 'node:fs/promises';
import { randomBytes, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { createStoredSession, rotateStoredSession, readUsableSession } from '@lumi/database';
import { createCredentialIssuer } from '../src/identity/credentials.js';

let db: PGlite;
const issuer = createCredentialIssuer({ namespace: 'local', activeKeyId: 'test-k1', keys: [{ id: 'test-k1', secret: randomBytes(32) }] });
beforeAll(async () => {
  db = await PGlite.create();
  for (const migration of ['0_init','20261028080000_consent_records','20261028090000_scoped_roles','20261028100000_social_relationships','20261029090000_session_storage','20261029100000_refresh_rotation']) {
    await db.exec(await readFile(new URL(`../../../packages/database/prisma/migrations/${migration}/migration.sql`, import.meta.url), 'utf8'));
  }
}, 30000);
afterAll(async () => { await db?.close(); });
const user = async () => (await db.query<{ id: string }>('INSERT INTO users DEFAULT VALUES RETURNING id')).rows[0].id;

it('生成的真实凭据摘要可存储/轮换，旧值重放撤销，新值也必须通过数据库状态', async () => {
  const first = issuer.issue('REFRESH');
  const session = await createStoredSession(db, { userId: await user(), deviceId: randomUUID(), refreshHash: first.storageHash(), lifetimeSeconds: 3600 });
  const next = issuer.issue('REFRESH');
  const lookup = { userId: session.userId, sessionId: session.id };
  expect(await rotateStoredSession(db, { ...lookup, refreshHash: issuer.readHash('REFRESH', first.reveal()), nextRefreshHash: next.storageHash() })).toEqual({ status: 'ROTATED', session });
  expect(await rotateStoredSession(db, { ...lookup, refreshHash: issuer.readHash('REFRESH', first.reveal()), nextRefreshHash: issuer.issue('REFRESH').storageHash() })).toEqual({ status: 'REPLAY_DETECTED', session: null });
  expect(await readUsableSession(db, lookup)).toBeNull();
  // Correct hash derivation alone never proves that a credential is still authorized.
  expect(issuer.matches('REFRESH', next.reveal(), next.storageHash())).toBe(true);
  expect(await rotateStoredSession(db, { ...lookup, refreshHash: issuer.readHash('REFRESH', next.reveal()), nextRefreshHash: issuer.issue('REFRESH').storageHash() })).toEqual({ status: 'REJECTED', session: null });
  const records = JSON.stringify((await db.query('SELECT refresh_hash FROM session_refresh_tokens WHERE session_id=$1', [session.id])).rows);
  expect(records).not.toContain(first.reveal()); expect(records).not.toContain(next.reveal());
});

it('Web 用途凭据可形成独立存储摘要，刷新用途解析拒绝它，随机凭据不匹配已存摘要', async () => {
  const credential = issuer.issue('WEB_SESSION');
  const session = await createStoredSession(db, { userId: await user(), deviceId: randomUUID(), refreshHash: credential.storageHash(), lifetimeSeconds: 3600 });
  expect(issuer.readHash('REFRESH', credential.reveal())).toBeNull();
  expect(issuer.matches('WEB_SESSION', issuer.issue('WEB_SESSION').reveal(), credential.storageHash())).toBe(false);
  expect(await readUsableSession(db, { userId: session.userId, sessionId: session.id })).toEqual(session);
});

it('外层回滚没有凭据记录可用，生成结果保持脱敏且不自动向 HTTP 发放', async () => {
  const credential = issuer.issue('REFRESH'); const userId = await user();
  await expect(db.transaction(async tx => {
    await createStoredSession(tx, { userId, deviceId: randomUUID(), refreshHash: credential.storageHash(), lifetimeSeconds: 3600 });
    throw new Error('abort-test');
  })).rejects.toThrow('abort-test');
  expect((await db.query('SELECT id FROM sessions WHERE user_id=$1', [userId])).rows).toHaveLength(0);
  expect(JSON.stringify({ credential })).toBe('{"credential":"[REDACTED_CREDENTIAL]"}');
});
