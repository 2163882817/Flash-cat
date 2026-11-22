import { PGlite } from '@electric-sql/pglite';
import { readFile } from 'node:fs/promises';
import { createHash, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { ContractValidationError } from '@lumi/contracts';
import { createStoredSession, readUsableSession, revokeStoredSession, revokeDeviceSessions, revokeSessionFamily, revokeAllUserSessions, SessionStorageError } from '@lumi/database';

let db: PGlite;
let legacyUser: string;
let legacySession: string;
let unavailableUser: string;
let legacyCreated: string;
const fakeId = '123e4567-e89b-42d3-a456-426614174099';
const migration = new URL('../prisma/migrations/20261029090000_session_storage/migration.sql', import.meta.url);
const hash = () => createHash('sha256').update(randomUUID()).digest('hex');
const user = async () => (await db.query<{ id: string }>('INSERT INTO users DEFAULT VALUES RETURNING id')).rows[0].id;
const fields = (userId: string, deviceId: string = randomUUID(), lifetimeSeconds = 3600) => ({ userId, deviceId, refreshHash: hash(), lifetimeSeconds });
const lookup = (session: { userId: string; id: string }) => ({ userId: session.userId, sessionId: session.id });
async function raw(userId: string, deviceId: string = randomUUID(), familyId: string = randomUUID()) {
  return (await db.query<{ id: string }>(`INSERT INTO sessions (user_id, device_id, family_id, refresh_hash, expires_at)
    VALUES ($1,$2,$3,$4,statement_timestamp()+interval '1 hour') RETURNING id`, [userId, deviceId, familyId, hash()])).rows[0].id;
}

beforeAll(async () => {
  db = await PGlite.create();
  for (const name of ['0_init', '20261028080000_consent_records', '20261028090000_scoped_roles', '20261028100000_social_relationships']) {
    await db.exec(await readFile(new URL(`../prisma/migrations/${name}/migration.sql`, import.meta.url), 'utf8'));
  }
  legacyUser = await user(); unavailableUser = await user();
  legacySession = await raw(legacyUser);
  legacyCreated = (await db.query<{ created_at: Date }>('SELECT created_at FROM sessions WHERE id=$1', [legacySession])).rows[0].created_at.toISOString();
  await db.query("UPDATE users SET status='RESTRICTED' WHERE id=$1", [unavailableUser]);
  await raw(unavailableUser);
  await db.exec(await readFile(migration, 'utf8'));
}, 30000);
afterAll(async () => { await db?.close(); });

it('增量迁移保留既有有效会话与旧表，既有受限账号的会话被撤销', async () => {
  const session = await readUsableSession(db, { userId: legacyUser, sessionId: legacySession });
  expect(session?.createdAt).toBe(legacyCreated);
  expect((await db.query('SELECT code FROM roles')).rows).toHaveLength(4);
  expect((await db.query<{ revoked_at: Date | null }>('SELECT revoked_at FROM sessions WHERE user_id=$1', [unavailableUser])).rows[0].revoked_at).not.toBeNull();
});

it('创建只接收摘要，数据库生成会话/族 ID 与时间，返回冻结元数据', async () => {
  const input = fields(await user(), randomUUID(), 2_592_000);
  const session = await createStoredSession(db, input);
  expect(Object.keys(session).sort()).toEqual(['createdAt', 'deviceId', 'expiresAt', 'familyId', 'id', 'revokedAt', 'userId']);
  expect(session).toMatchObject({ userId: input.userId, deviceId: input.deviceId, revokedAt: null });
  expect(session.id).not.toBe(session.familyId);
  expect(Object.isFrozen(session)).toBe(true);
  expect(Date.parse(session.expiresAt) - Date.parse(session.createdAt)).toBe(2_592_000_000);
  expect((await db.query<{ refresh_hash: string }>('SELECT refresh_hash FROM sessions WHERE id=$1', [session.id])).rows[0].refresh_hash).toBe(input.refreshHash);
});

it('设备和用户精确隔离，知道其他会话 UUID 不代表可读取', async () => {
  const owner = await user(), other = await user();
  const first = await createStoredSession(db, fields(owner));
  const second = await createStoredSession(db, fields(owner));
  expect(first.familyId).not.toBe(second.familyId);
  expect(await readUsableSession(db, lookup(first))).toEqual(first);
  expect(await readUsableSession(db, { userId: other, sessionId: first.id })).toBeNull();
  expect(await readUsableSession(db, { userId: owner, sessionId: fakeId })).toBeNull();
});

it('重复摘要由数据库唯一约束拒绝，不能跨用户复用', async () => {
  const input = fields(await user()); await createStoredSession(db, input);
  await expect(createStoredSession(db, { ...input, userId: await user() })).rejects.toMatchObject({ code: '23505' });
});

it('非 ACTIVE、软删除与不存在用户不能创建，直写 SQL 同样受保护', async () => {
  for (const status of ['RESTRICTED', 'DELETION_PENDING', 'DELETED']) {
    const owner = await user(); await db.query('UPDATE users SET status=$2 WHERE id=$1', [owner, status]);
    await expect(createStoredSession(db, fields(owner))).rejects.toMatchObject({ code: 'SESSION_USER_UNAVAILABLE' });
    await expect(raw(owner)).rejects.toMatchObject({ code: 'P0001', message: 'SESSION_USER_UNAVAILABLE' });
  }
  const owner = await user(); await db.query('UPDATE users SET deleted_at=statement_timestamp() WHERE id=$1', [owner]);
  await expect(createStoredSession(db, fields(owner))).rejects.toBeInstanceOf(SessionStorageError);
  await expect(createStoredSession(db, fields(fakeId))).rejects.toMatchObject({ code: 'SESSION_USER_UNAVAILABLE' });
});

it('撤销单会话保持其他设备有效，重复撤销不覆盖首次时间', async () => {
  const owner = await user();
  const first = await createStoredSession(db, fields(owner)), second = await createStoredSession(db, fields(owner));
  expect(await revokeStoredSession(db, { userId: await user(), sessionId: first.id })).toBe(0);
  expect(await revokeStoredSession(db, lookup(first))).toBe(1);
  const at = (await db.query<{ revoked_at: Date }>('SELECT revoked_at FROM sessions WHERE id=$1', [first.id])).rows[0].revoked_at.toISOString();
  expect(await revokeStoredSession(db, lookup(first))).toBe(0);
  expect((await db.query<{ revoked_at: Date }>('SELECT revoked_at FROM sessions WHERE id=$1', [first.id])).rows[0].revoked_at.toISOString()).toBe(at);
  expect(await readUsableSession(db, lookup(first))).toBeNull();
  expect(await readUsableSession(db, lookup(second))).toEqual(second);
});

it('按设备撤销该用户全部对应行，不影响其他设备或同标识的其他用户', async () => {
  const owner = await user(), other = await user(), deviceId = randomUUID();
  const first = await createStoredSession(db, fields(owner, deviceId));
  const second = await createStoredSession(db, fields(owner, deviceId));
  const retained = await createStoredSession(db, fields(owner));
  const unrelated = await createStoredSession(db, fields(other, deviceId));
  expect(await revokeDeviceSessions(db, { userId: owner, deviceId })).toBe(2);
  expect(await revokeDeviceSessions(db, { userId: owner, deviceId })).toBe(0);
  expect(await readUsableSession(db, lookup(first))).toBeNull();
  expect(await readUsableSession(db, lookup(second))).toBeNull();
  expect(await readUsableSession(db, lookup(retained))).not.toBeNull();
  expect(await readUsableSession(db, lookup(unrelated))).not.toBeNull();
});

it('族撤销精确匹配用户与 family，不把相邻会话一起撤销', async () => {
  const owner = await user();
  const first = await createStoredSession(db, fields(owner));
  await raw(owner, first.deviceId, first.familyId); // Synthetic same-family rows; rotation is not implemented.
  const retained = await createStoredSession(db, fields(owner));
  expect(await revokeSessionFamily(db, { userId: await user(), familyId: first.familyId })).toBe(0);
  expect(await revokeSessionFamily(db, { userId: owner, familyId: first.familyId })).toBe(2);
  expect(await revokeSessionFamily(db, { userId: owner, familyId: first.familyId })).toBe(0);
  expect(await readUsableSession(db, lookup(retained))).not.toBeNull();
});

it('全账号撤销只改变尚未撤销行，不扩大到其他用户，重复和未知用户返回零', async () => {
  const owner = await user(), other = await createStoredSession(db, fields(await user()));
  const first = await createStoredSession(db, fields(owner));
  await createStoredSession(db, fields(owner)); await createStoredSession(db, fields(owner));
  await revokeStoredSession(db, lookup(first));
  expect(await revokeAllUserSessions(db, { userId: owner })).toBe(2);
  expect(await revokeAllUserSessions(db, { userId: owner })).toBe(0);
  expect(await revokeAllUserSessions(db, { userId: fakeId })).toBe(0);
  expect(await readUsableSession(db, lookup(other))).not.toBeNull();
});

it('受限、注销待处理、删除或软删除在同事务撤销，恢复 ACTIVE 不复活旧会话', async () => {
  for (const status of ['RESTRICTED', 'DELETION_PENDING', 'DELETED', 'SOFT_DELETE']) {
    const session = await createStoredSession(db, fields(await user()));
    if (status === 'SOFT_DELETE') await db.query('UPDATE users SET deleted_at=statement_timestamp() WHERE id=$1', [session.userId]);
    else await db.query('UPDATE users SET status=$2 WHERE id=$1', [session.userId, status]);
    expect(await readUsableSession(db, lookup(session))).toBeNull();
    await db.query("UPDATE users SET status='ACTIVE', deleted_at=NULL WHERE id=$1", [session.userId]);
    expect(await readUsableSession(db, lookup(session))).toBeNull();
    expect((await createStoredSession(db, fields(session.userId))).revokedAt).toBeNull();
  }
});

it('到期会话不能读取，但仍可显式撤销并保留记录', async () => {
  const session = await createStoredSession(db, fields(await user(), randomUUID(), 1));
  await new Promise(resolve => setTimeout(resolve, 1100));
  expect(await readUsableSession(db, lookup(session))).toBeNull();
  expect(await revokeStoredSession(db, lookup(session))).toBe(1);
  expect((await db.query('SELECT id FROM sessions WHERE id=$1', [session.id])).rows).toHaveLength(1);
});

it('SQL CHECK 拒绝错误摘要、非 UUID 设备、非法族与无效/超长寿命', async () => {
  const owner = await user();
  const sql = `INSERT INTO sessions (user_id,device_id,family_id,refresh_hash,expires_at) VALUES ($1,$2,$3,$4,$5)`;
  const good = [owner, randomUUID(), randomUUID(), hash(), new Date(Date.now() + 3600_000)];
  for (const [position, value] of [[1, 'private device label'], [1, `${randomUUID()}\n`], [2, '123e4567-e89b-12d3-a456-426614174099'], [3, 'a'.repeat(63)], [3, 'A'.repeat(64)], [4, 'infinity'], [4, new Date(Date.now() - 1000)], [4, new Date(Date.now() + 31 * 86400_000)]] as const) {
    const values = [...good]; values[position] = value;
    await expect(db.query(sql, values)).rejects.toMatchObject({ code: '23514' });
  }
});

it('原始 SQL 不能回填创建时间或预置撤销，身份/摘要/寿命不能原地覆盖', async () => {
  const owner = await user();
  const row = (await db.query<{ id: string; created_at: Date }>(`INSERT INTO sessions(user_id,device_id,refresh_hash,created_at,expires_at)
    VALUES ($1,$2,$3,statement_timestamp()-interval '1 day',statement_timestamp()+interval '1 hour') RETURNING id,created_at`, [owner, randomUUID(), hash()])).rows[0];
  expect(Date.now() - row.created_at.getTime()).toBeLessThan(10_000);
  for (const [column, value] of [['id', randomUUID()], ['user_id', await user()], ['device_id', randomUUID()], ['family_id', randomUUID()], ['refresh_hash', hash()], ['created_at', new Date(0)], ['expires_at', new Date(Date.now() + 7200_000)]]) {
    await expect(db.query(`UPDATE sessions SET ${column}=$2 WHERE id=$1`, [row.id, value])).rejects.toMatchObject({ code: 'P0001', message: 'SESSION_IMMUTABLE' });
  }
  await expect(db.query(`INSERT INTO sessions(user_id,device_id,refresh_hash,expires_at,revoked_at)
    VALUES ($1,$2,$3,statement_timestamp()+interval '1 hour',statement_timestamp())`, [owner, randomUUID(), hash()])).rejects.toMatchObject({ code: 'P0001', message: 'SESSION_INVALID_WRITE' });
});

it('撤销时间由数据库决定，撤销后禁止清空或覆盖，物理删用户受限', async () => {
  const session = await createStoredSession(db, fields(await user()));
  await db.query("UPDATE sessions SET revoked_at='2000-01-01T00:00:00Z' WHERE id=$1", [session.id]);
  const at = (await db.query<{ revoked_at: Date }>('SELECT revoked_at FROM sessions WHERE id=$1', [session.id])).rows[0].revoked_at;
  expect(at.getTime()).toBeGreaterThanOrEqual(Date.parse(session.createdAt));
  await expect(db.query('UPDATE sessions SET revoked_at=NULL WHERE id=$1', [session.id])).rejects.toMatchObject({ code: 'P0001', message: 'SESSION_IMMUTABLE' });
  await expect(db.query("UPDATE sessions SET revoked_at='2099-01-01' WHERE id=$1", [session.id])).rejects.toMatchObject({ code: 'P0001' });
  await expect(db.query('DELETE FROM users WHERE id=$1', [session.userId])).rejects.toMatchObject({ code: '23503' });
});

it('注册事务失败回滚新会话，撤销事务失败恢复原会话', async () => {
  const owner = await user();
  await expect(db.transaction(async tx => { await createStoredSession(tx, fields(owner)); throw new Error('abort-test'); })).rejects.toThrow('abort-test');
  expect((await db.query('SELECT id FROM sessions WHERE user_id=$1', [owner])).rows).toHaveLength(0);
  const session = await createStoredSession(db, fields(owner));
  await expect(db.transaction(async tx => { await revokeAllUserSessions(tx, { userId: owner }); throw new Error('abort-test'); })).rejects.toThrow('abort-test');
  expect(await readUsableSession(db, lookup(session))).not.toBeNull();
});

it('账号状态变更及自动会话撤销在失败事务中一起回滚', async () => {
  const session = await createStoredSession(db, fields(await user()));
  await expect(db.transaction(async tx => {
    await tx.query("UPDATE users SET status='DELETION_PENDING' WHERE id=$1", [session.userId]);
    expect(await readUsableSession(tx, lookup(session))).toBeNull();
    throw new Error('abort-test');
  })).rejects.toThrow('abort-test');
  expect(await readUsableSession(db, lookup(session))).not.toBeNull();
});

it('读写入口拒绝非 READ COMMITTED，不在旧快照中宣称会话仍有效', async () => {
  const owner = await user();
  for (const action of ['create', 'read', 'revoke', 'restrict']) {
    await expect(db.transaction(async tx => {
      await tx.exec('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ');
      if (action === 'create') await createStoredSession(tx, fields(owner));
      else if (action === 'read') await readUsableSession(tx, { userId: owner, sessionId: fakeId });
      else if (action === 'revoke') await revokeAllUserSessions(tx, { userId: owner });
      else await tx.query("UPDATE users SET status='RESTRICTED' WHERE id=$1", [owner]);
    })).rejects.toMatchObject({ code: action === 'restrict' ? 'P0001' : 'SESSION_ISOLATION_UNSUPPORTED' });
  }
});

it('非法或多余输入在 query 前拒绝，不把原始凭据或自定义到期时间写入', async () => {
  const client = { query: vi.fn().mockResolvedValue({ rows: [] }) }, good = fields(legacyUser);
  for (const value of [null, [], { ...good, userId: `${legacyUser}\n` }, { ...good, deviceId: 'private-device' }, { ...good, refreshHash: 'SYNTHETIC_TOKEN_SECRET' }, { ...good, refreshHash: 'a'.repeat(64) + '\n' }, ...[undefined, 0, -1, 1.5, '3600', 2_592_001].map(lifetimeSeconds => ({ ...good, lifetimeSeconds })), { ...good, expiresAt: '2099-01-01' }, { ...good, refreshToken: 'SYNTHETIC_TOKEN_SECRET' }]) {
    await expect(createStoredSession(client, value)).rejects.toBeInstanceOf(ContractValidationError);
  }
  await expect(revokeDeviceSessions(client, { userId: legacyUser })).rejects.toBeInstanceOf(ContractValidationError);
  await expect(revokeAllUserSessions(client, { userId: legacyUser, deviceId: fakeId })).rejects.toBeInstanceOf(ContractValidationError);
  expect(client.query).not.toHaveBeenCalled();
});

it('query 参数化，投影丢弃敏感字段，结果归属/字段或变更计数不符时失败', async () => {
  const input = fields(await user());
  const recording = { query: vi.fn(async (sql: string, values: unknown[]) => db.query(sql, values)) };
  const session = await createStoredSession(recording, input);
  expect(recording.query.mock.calls[0][0]).not.toContain(input.refreshHash);
  expect(recording.query.mock.calls[0][1]).toEqual([input.userId, input.deviceId, input.refreshHash, 3600]);
  const mock = (rows: unknown[]) => ({ query: async () => ({ rows }) });
  expect(await readUsableSession(mock([{ ...session, refreshHash: 'SYNTHETIC_SECRET', phone: 'private' }]), lookup(session))).toEqual(session);
  for (const row of [{ ...session, userId: fakeId }, { ...session, revokedAt: session.createdAt }, { ...session, expiresAt: 'invalid' }]) {
    await expect(readUsableSession(mock([row]), lookup(session))).rejects.toBeInstanceOf(ContractValidationError);
  }
  await expect(createStoredSession(mock([]), input)).rejects.toBeInstanceOf(ContractValidationError);
  await expect(readUsableSession(mock([session, session]), lookup(session))).rejects.toBeInstanceOf(ContractValidationError);
  for (const changed of [-1, 1.5, '1', 2]) await expect(revokeStoredSession(mock([{ changed }]), lookup(session))).rejects.toBeInstanceOf(ContractValidationError);
});

it('未知数据库错误原样向可信调用方传播，已知领域错误使用静态提示', async () => {
  const error = new Error('synthetic-connection-failure');
  await expect(createStoredSession({ query: async () => { throw error; } }, fields(legacyUser))).rejects.toBe(error);
  await expect(createStoredSession({ query: async () => { throw { code: 'P0001', message: 'SESSION_USER_UNAVAILABLE' }; } }, fields(legacyUser))).rejects.toThrow('会话数据操作无法完成');
});

it('不兼容既有数据会使增量迁移失败并整体回滚，不静默修补凭据', async () => {
  const legacy = await PGlite.create();
  try {
    await legacy.exec(await readFile(new URL('../prisma/migrations/0_init/migration.sql', import.meta.url), 'utf8'));
    const owner = (await legacy.query<{ id: string }>('INSERT INTO users DEFAULT VALUES RETURNING id')).rows[0].id;
    await legacy.query(`INSERT INTO sessions(user_id,device_id,family_id,refresh_hash,expires_at)
      VALUES ($1,'incompatible-device',$2,$3,statement_timestamp()+interval '1 hour')`, [owner, randomUUID(), hash()]);
    await expect(legacy.exec(await readFile(migration, 'utf8'))).rejects.toMatchObject({ code: '23514' });
    await legacy.exec('ROLLBACK');
    expect((await legacy.query<{ column_default: string | null }>("SELECT column_default FROM information_schema.columns WHERE table_name='sessions' AND column_name='family_id'")).rows[0].column_default).toBeNull();
    expect((await legacy.query('SELECT id FROM sessions')).rows).toHaveLength(1);
  } finally { await legacy.close(); }
}, 15000);
