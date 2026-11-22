import { PGlite } from '@electric-sql/pglite';
import { readFile } from 'node:fs/promises';
import { createHash, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { ContractValidationError } from '@lumi/contracts';
import { createStoredSession, readUsableSession, rotateStoredSession, revokeStoredSession, revokeDeviceSessions, revokeSessionFamily, revokeAllUserSessions } from '@lumi/database';
import type { StoredSession, DatabaseSqlClient } from '@lumi/database';

const migrations = ['0_init','20261028080000_consent_records','20261028090000_scoped_roles','20261028100000_social_relationships','20261029090000_session_storage'];
const migration = new URL('../prisma/migrations/20261029100000_refresh_rotation/migration.sql', import.meta.url);
const fakeId = '123e4567-e89b-42d3-a456-426614174099';
const hash = () => createHash('sha256').update(randomUUID()).digest('hex');
let db: PGlite;
let legacy: StoredSession;
let legacyRevoked: StoredSession;
let legacyHash: string;
const user = async () => (await db.query<{ id: string }>('INSERT INTO users DEFAULT VALUES RETURNING id')).rows[0].id;
async function issued(lifetimeSeconds = 3600, userId?: string) {
  const refreshHash = hash();
  const session = await createStoredSession(db, { userId: userId ?? await user(), deviceId: randomUUID(), refreshHash, lifetimeSeconds });
  return { session, refreshHash };
}
const lookup = (session: StoredSession) => ({ userId: session.userId, sessionId: session.id });
const input = (session: StoredSession, refreshHash: string, nextRefreshHash = hash()) => ({ ...lookup(session), refreshHash, nextRefreshHash });
interface Token { id: string; refresh_hash: string; previous_token_id: string | null; created_at: Date; consumed_at: Date | null }
const history = async (session: StoredSession) => (await db.query<Token>('SELECT id,refresh_hash,previous_token_id,created_at,consumed_at FROM session_refresh_tokens WHERE session_id=$1 ORDER BY refresh_hash', [session.id])).rows;

beforeAll(async () => {
  db = await PGlite.create();
  for (const name of migrations) await db.exec(await readFile(new URL(`../prisma/migrations/${name}/migration.sql`, import.meta.url), 'utf8'));
  const first = await issued(); legacy = first.session; legacyHash = first.refreshHash;
  legacyRevoked = (await issued()).session; await revokeStoredSession(db, lookup(legacyRevoked));
  await db.exec(await readFile(migration, 'utf8'));
}, 30000);
afterAll(async () => { await db?.close(); });

it('增量迁移保留会话和时间，为有效与已撤销的旧会话回填初始摘要', async () => {
  expect(await readUsableSession(db, lookup(legacy))).toEqual(legacy);
  const initial = await history(legacy);
  expect(initial).toHaveLength(1);
  expect(initial[0]).toMatchObject({ refresh_hash: legacyHash, previous_token_id: null, consumed_at: null });
  expect(initial[0].created_at.toISOString()).toBe(legacy.createdAt);
  expect(await history(legacyRevoked)).toHaveLength(1);
  expect(await readUsableSession(db, lookup(legacyRevoked))).toBeNull();
});

it('新会话自动记录根摘要，轮换保持会话/设备/族及原到期时间不变', async () => {
  const { session, refreshHash } = await issued(2_592_000);
  const initial = (await history(session))[0];
  const next = hash(); const result = await rotateStoredSession(db, input(session, refreshHash, next));
  expect(result).toEqual({ status: 'ROTATED', session });
  expect(Object.isFrozen(result)).toBe(true);
  expect(Object.isFrozen(result.session)).toBe(true);
  const tokens = await history(session);
  expect(tokens).toHaveLength(2);
  expect(tokens.find(token => token.refresh_hash === refreshHash)?.consumed_at).not.toBeNull();
  expect(tokens.find(token => token.refresh_hash === next)).toMatchObject({ previous_token_id: initial.id, consumed_at: null });
  expect((await db.query<{ refresh_hash: string }>('SELECT refresh_hash FROM sessions WHERE id=$1', [session.id])).rows[0].refresh_hash).toBe(refreshHash);
});

it('连续轮换不追加会话或重置 30 天，始终只有一个未消费摘要头', async () => {
  const { session, refreshHash } = await issued(2_592_000); let current = refreshHash;
  for (let i = 0; i < 5; i++) {
    const next = hash(); expect(await rotateStoredSession(db, input(session, current, next))).toEqual({ status: 'ROTATED', session }); current = next;
  }
  expect((await history(session)).filter(token => token.consumed_at === null)).toHaveLength(1);
  expect(await history(session)).toHaveLength(6);
  expect((await db.query('SELECT id FROM sessions WHERE family_id=$1', [session.familyId])).rows).toHaveLength(1);
});

it('旧摘要重放撤销所属族，新摘要随即不能使用，不影响同用户其他族', async () => {
  const { session, refreshHash } = await issued(); const next = hash();
  const other = await issued(3600, session.userId);
  await rotateStoredSession(db, input(session, refreshHash, next));
  expect(await rotateStoredSession(db, input(session, refreshHash))).toEqual({ status: 'REPLAY_DETECTED', session: null });
  expect(await readUsableSession(db, lookup(session))).toBeNull();
  expect(await rotateStoredSession(db, input(session, next))).toEqual({ status: 'REJECTED', session: null });
  const at = (await db.query<{ revoked_at: Date }>('SELECT revoked_at FROM sessions WHERE id=$1', [session.id])).rows[0].revoked_at;
  expect(await rotateStoredSession(db, input(session, refreshHash))).toEqual({ status: 'REJECTED', session: null });
  expect((await db.query<{ revoked_at: Date }>('SELECT revoked_at FROM sessions WHERE id=$1', [session.id])).rows[0].revoked_at).toEqual(at);
  expect(await readUsableSession(db, lookup(other.session))).not.toBeNull();
});

it('跨多次轮换使用最早摘要也能检测，不只记住上一次摘要', async () => {
  const { session, refreshHash } = await issued(); const second = hash(), third = hash();
  await rotateStoredSession(db, input(session, refreshHash, second));
  await rotateStoredSession(db, input(session, second, third));
  expect((await rotateStoredSession(db, input(session, refreshHash))).status).toBe('REPLAY_DETECTED');
  expect((await rotateStoredSession(db, input(session, third))).status).toBe('REJECTED');
});

it('随机摘要、其他用户/会话的摘要不撤销合法会话或消费当前头', async () => {
  const first = await issued(), second = await issued();
  for (const value of [input(first.session, hash()), input(first.session, second.refreshHash), { ...input(first.session, first.refreshHash), userId: second.session.userId }, { ...input(first.session, first.refreshHash), sessionId: fakeId }]) {
    expect(await rotateStoredSession(db, value)).toEqual({ status: 'REJECTED', session: null });
  }
  expect((await history(first.session))[0].consumed_at).toBeNull();
  expect(await readUsableSession(db, lookup(first.session))).not.toBeNull();
  expect(await readUsableSession(db, lookup(second.session))).not.toBeNull();
});

it('新摘要与其他历史摘要冲突时整个轮换回滚，旧头仍能正常使用', async () => {
  const first = await issued(), other = await issued(); const before = await history(first.session);
  await expect(rotateStoredSession(db, input(first.session, first.refreshHash, other.refreshHash))).rejects.toMatchObject({ code: '23505' });
  expect(await history(first.session)).toEqual(before);
  expect((await rotateStoredSession(db, input(first.session, first.refreshHash))).status).toBe('ROTATED');
});

it('已轮换的历史/当前摘要也不能成为其他新会话的初始摘要', async () => {
  const first = await issued(); const next = hash(); await rotateStoredSession(db, input(first.session, first.refreshHash, next));
  const owner = await user();
  await expect(createStoredSession(db, { userId: owner, deviceId: randomUUID(), refreshHash: next, lifetimeSeconds: 3600 })).rejects.toMatchObject({ code: '23505' });
  expect((await db.query('SELECT id FROM sessions WHERE user_id=$1', [owner])).rows).toHaveLength(0);
});

it('单连接排队的同时刷新按严格重放处理：一次轮换，随后整族失效', async () => {
  const { session, refreshHash } = await issued();
  const results = await Promise.all([rotateStoredSession(db, input(session, refreshHash)), rotateStoredSession(db, input(session, refreshHash))]);
  expect(results.map(result => result.status).sort()).toEqual(['REPLAY_DETECTED', 'ROTATED']);
  expect(await history(session)).toHaveLength(2);
  expect(await readUsableSession(db, lookup(session))).toBeNull();
});

it('外层业务失败回滚旧摘要消费和新记录，不能先把新凭据发给客户端', async () => {
  const { session, refreshHash } = await issued(); const next = hash();
  await expect(db.transaction(async tx => { await rotateStoredSession(tx, input(session, refreshHash, next)); throw new Error('abort-test'); })).rejects.toThrow('abort-test');
  expect(await history(session)).toHaveLength(1);
  expect((await history(session))[0].consumed_at).toBeNull();
  expect((await rotateStoredSession(db, input(session, refreshHash, next))).status).toBe('ROTATED');
});

it('事务返回重放结果后提交会保留撤销；在事务内抛错则会回滚撤销', async () => {
  const first = await issued(); await rotateStoredSession(db, input(first.session, first.refreshHash));
  expect((await db.transaction(tx => rotateStoredSession(tx, input(first.session, first.refreshHash)))).status).toBe('REPLAY_DETECTED');
  expect(await readUsableSession(db, lookup(first.session))).toBeNull();
  const second = await issued(); await rotateStoredSession(db, input(second.session, second.refreshHash));
  await expect(db.transaction(async tx => { expect((await rotateStoredSession(tx, input(second.session, second.refreshHash))).status).toBe('REPLAY_DETECTED'); throw new Error('abort-test'); })).rejects.toThrow('abort-test');
  expect(await readUsableSession(db, lookup(second.session))).not.toBeNull();
});

it('已到期、已撤销和账号停用均不能轮换，也不创建新摘要', async () => {
  const expired = await issued(1); await new Promise(resolve => setTimeout(resolve, 1100));
  expect((await rotateStoredSession(db, input(expired.session, expired.refreshHash))).status).toBe('REJECTED');
  for (const mode of ['revoke', 'restrict', 'delete']) {
    const current = await issued();
    if (mode === 'revoke') await revokeStoredSession(db, lookup(current.session));
    else if (mode === 'restrict') await db.query("UPDATE users SET status='RESTRICTED' WHERE id=$1", [current.session.userId]);
    else await db.query('UPDATE users SET deleted_at=statement_timestamp() WHERE id=$1', [current.session.userId]);
    expect((await rotateStoredSession(db, input(current.session, current.refreshHash))).status).toBe('REJECTED');
    expect(await history(current.session)).toHaveLength(1);
  }
});

it('四类撤销在轮换后仍覆盖当前头，会话 ID 稳定无需追踪子会话', async () => {
  for (const mode of ['SESSION','DEVICE','FAMILY','USER']) {
    const current = await issued(); const next = hash(); await rotateStoredSession(db, input(current.session, current.refreshHash, next));
    if (mode === 'SESSION') expect(await revokeStoredSession(db, lookup(current.session))).toBe(1);
    else if (mode === 'DEVICE') expect(await revokeDeviceSessions(db, { userId: current.session.userId, deviceId: current.session.deviceId })).toBe(1);
    else if (mode === 'FAMILY') expect(await revokeSessionFamily(db, { userId: current.session.userId, familyId: current.session.familyId })).toBe(1);
    else expect(await revokeAllUserSessions(db, { userId: current.session.userId })).toBe(1);
    expect((await rotateStoredSession(db, input(current.session, next))).status).toBe('REJECTED');
  }
});

it('直写不能插入未消费父节点的子项、跨会话链、重复根或分叉', async () => {
  const first = await issued(), second = await issued(); const root = (await history(first.session))[0];
  const insert = 'INSERT INTO session_refresh_tokens(session_id,refresh_hash,previous_token_id) VALUES ($1,$2,$3)';
  await expect(db.query(insert, [first.session.id, hash(), root.id])).rejects.toMatchObject({ code: 'P0001', message: 'SESSION_INVALID_WRITE' });
  await expect(db.query(insert, [second.session.id, hash(), root.id])).rejects.toMatchObject({ code: 'P0001' });
  await expect(db.query(insert, [first.session.id, first.refreshHash, null])).rejects.toMatchObject({ code: '23505' });
  await rotateStoredSession(db, input(first.session, first.refreshHash));
  await expect(db.query(insert, [first.session.id, hash(), root.id])).rejects.toMatchObject({ code: '23505' });
});

it('摘要和链路不能改写，已消费时间不能清空/覆盖，历史不能直接删除', async () => {
  const { session, refreshHash } = await issued(); const root = (await history(session))[0];
  await rotateStoredSession(db, input(session, refreshHash));
  for (const [column, value] of [['refresh_hash', hash()], ['session_id', fakeId], ['previous_token_id', fakeId], ['created_at', new Date(0)], ['consumed_at', null], ['consumed_at', new Date('2099-01-01')]]) {
    await expect(db.query(`UPDATE session_refresh_tokens SET ${column}=$2 WHERE id=$1`, [root.id, value])).rejects.toMatchObject({ code: 'P0001', message: 'SESSION_IMMUTABLE' });
  }
  await expect(db.query('DELETE FROM session_refresh_tokens WHERE id=$1', [root.id])).rejects.toMatchObject({ code: 'P0001', message: 'SESSION_IMMUTABLE' });
  await expect(db.query('DELETE FROM sessions WHERE id=$1', [session.id])).rejects.toMatchObject({ code: '23503' });
});

it('原始 SQL 不允许畸形摘要，长度或 CHECK 拒绝使父消费一起回滚', async () => {
  const { session } = await issued(); const root = (await history(session))[0];
  for (const candidate of ['A'.repeat(64), 'a'.repeat(63), 'a'.repeat(64) + '\n']) {
    await expect(db.transaction(async tx => {
      await tx.query('UPDATE session_refresh_tokens SET consumed_at=clock_timestamp() WHERE id=$1', [root.id]);
      await tx.query('INSERT INTO session_refresh_tokens(session_id,refresh_hash,previous_token_id) VALUES ($1,$2,$3)', [session.id, candidate, root.id]);
    })).rejects.toMatchObject({ code: candidate.length > 64 ? '22001' : '23514' });
  }
  expect((await history(session))[0].consumed_at).toBeNull();
});

it('非 READ COMMITTED 轮换直接拒绝，不消耗现有头', async () => {
  const current = await issued();
  await expect(db.transaction(async tx => {
    await tx.exec('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ'); await rotateStoredSession(tx, input(current.session, current.refreshHash));
  })).rejects.toMatchObject({ code: 'SESSION_ISOLATION_UNSUPPORTED' });
  expect((await history(current.session))[0].consumed_at).toBeNull();
});

it('缺失、额外或无效输入在 query 前拒绝，不接受原始令牌、外部到期或相同新旧摘要', async () => {
  const current = await issued(); const good = input(current.session, current.refreshHash);
  const client = { query: vi.fn().mockResolvedValue({ rows: [] }) };
  for (const value of [null, [], { ...good, userId: 'me' }, { ...good, sessionId: `${current.session.id}\n` }, { ...good, refreshHash: undefined }, { ...good, nextRefreshHash: 'SYNTHETIC_TOKEN_SECRET' }, { ...good, nextRefreshHash: good.refreshHash }, { ...good, expiresAt: '2099-01-01' }, { ...good, token: 'SYNTHETIC_TOKEN_SECRET' }, { ...good, familyId: current.session.familyId }]) {
    await expect(rotateStoredSession(client, value)).rejects.toBeInstanceOf(ContractValidationError);
  }
  expect(client.query).not.toHaveBeenCalled();
});

it('参数化与结果投影不输出摘要，拒绝伪造状态、归属和缺失结果', async () => {
  const current = await issued(); const value = input(current.session, current.refreshHash);
  const recording: DatabaseSqlClient & { query: ReturnType<typeof vi.fn> } = { query: vi.fn((sql: string, values: unknown[]) => db.query(sql, values)) };
  const result = await rotateStoredSession(recording, value);
  expect(recording.query.mock.calls[0][0]).not.toContain(value.refreshHash);
  expect(recording.query.mock.calls[0][1]).toEqual([value.userId, value.sessionId, value.refreshHash, value.nextRefreshHash]);
  expect(Object.keys(result).sort()).toEqual(['session','status']);
  const mock = (rows: unknown[]) => ({ query: async () => ({ rows }) });
  const valid = { ...current.session, outcome: 'ROTATED', refreshHash: 'private' };
  expect(await rotateStoredSession(mock([valid]), value)).toEqual({ status: 'ROTATED', session: current.session });
  for (const rows of [[], [valid, valid], [{ ...valid, userId: fakeId }], [{ ...valid, outcome: 'SUCCESS' }], [{ ...valid, outcome: { toString: () => 'REJECTED' } }], [{ ...valid, outcome: 'REJECTED' }]]) {
    await expect(rotateStoredSession(mock(rows), value)).rejects.toBeInstanceOf(ContractValidationError);
  }
});

it('重复旧 family 的不兼容数据使迁移原子失败，不猜测或合并会话历史', async () => {
  const old = await PGlite.create();
  try {
    for (const name of migrations) await old.exec(await readFile(new URL(`../prisma/migrations/${name}/migration.sql`, import.meta.url), 'utf8'));
    const owner = (await old.query<{ id: string }>('INSERT INTO users DEFAULT VALUES RETURNING id')).rows[0].id;
    const deviceId = randomUUID(), familyId = randomUUID();
    for (let i = 0; i < 2; i++) await old.query(`INSERT INTO sessions(user_id,device_id,family_id,refresh_hash,expires_at)
      VALUES ($1,$2,$3,$4,statement_timestamp()+interval '1 hour')`, [owner, deviceId, familyId, hash()]);
    await expect(old.exec(await readFile(migration, 'utf8'))).rejects.toMatchObject({ code: '23505' });
    await old.exec('ROLLBACK');
    expect((await old.query('SELECT id FROM sessions')).rows).toHaveLength(2);
    expect((await old.query("SELECT tablename FROM pg_tables WHERE tablename='session_refresh_tokens'")).rows).toHaveLength(0);
  } finally { await old.close(); }
}, 15000);
