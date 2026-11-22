import { PGlite } from '@electric-sql/pglite';
import { readFile } from 'node:fs/promises';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { blockUser, followUser, readRelationshipState, recordRoleGrant, RelationshipError, unblockUser, unfollowUser } from '@lumi/database';
import { ContractValidationError } from '@lumi/contracts';

let db: PGlite;
let legacyUser: string;
const fakeId = '123e4567-e89b-42d3-a456-426614174099';
const user = async () => (await db.query<{ id: string }>('INSERT INTO users DEFAULT VALUES RETURNING id')).rows[0].id;
const edge = async () => ({ actorId: await user(), targetId: await user() });
const reverse = (pair: { actorId: string; targetId: string }) => ({ actorId: pair.targetId, targetId: pair.actorId });

beforeAll(async () => {
  db = await PGlite.create();
  for (const migration of ['0_init', '20261028080000_consent_records', '20261028090000_scoped_roles']) await db.exec(await readFile(new URL(`../prisma/migrations/${migration}/migration.sql`, import.meta.url), 'utf8'));
  legacyUser = await user();
  await recordRoleGrant(db, { userId: legacyUser, grantedById: await user(), roleCode: 'DATA_EDITOR', scope: 'GLOBAL', grantReason: '迁移前测试角色' });
  await db.exec(await readFile(new URL('../prisma/migrations/20261028100000_social_relationships/migration.sql', import.meta.url), 'utf8'));
}, 30000);
afterAll(async () => { await db?.close(); });

it('增量迁移保留原角色记录，不自动创建关注或拉黑', async () => {
  expect((await db.query('SELECT id FROM user_roles WHERE user_id = $1', [legacyUser])).rows).toHaveLength(1);
  expect((await db.query('SELECT id FROM follows')).rows).toHaveLength(0);
  expect((await db.query('SELECT id FROM blocks')).rows).toHaveLength(0);
});

it('关注和取消有方向，重复操作返回未变化，不影响反向关系', async () => {
  const pair = await edge();
  expect(await followUser(db, pair)).toBe(true);
  expect(await followUser(db, pair)).toBe(false);
  expect(await readRelationshipState(db, pair)).toEqual({ following: true, followedBy: false, blocked: false, usersAvailable: true });
  await followUser(db, reverse(pair));
  expect(await unfollowUser(db, pair)).toBe(true);
  expect(await unfollowUser(db, pair)).toBe(false);
  expect(await readRelationshipState(db, pair)).toMatchObject({ following: false, followedBy: true });
});

it('拉黑原子清除双方关注，双方都不能重新关注', async () => {
  const pair = await edge();
  await followUser(db, pair);
  await followUser(db, reverse(pair));
  expect(await blockUser(db, pair)).toBe(true);
  expect(await blockUser(db, pair)).toBe(false);
  expect(await readRelationshipState(db, pair)).toEqual({ following: false, followedBy: false, blocked: true, usersAvailable: true });
  for (const input of [pair, reverse(pair)]) await expect(followUser(db, input)).rejects.toMatchObject({ name: 'RelationshipError', code: 'RELATIONSHIP_BLOCKED' });
  expect((await db.query('SELECT id FROM follows WHERE follower_id = ANY($1::uuid[])', [[pair.actorId, pair.targetId]])).rows).toHaveLength(0);
});

it('解除仅删除本人方向，反向拉黑仍有效，解除双方后也不自动恢复关注', async () => {
  const pair = await edge();
  await followUser(db, pair);
  await blockUser(db, pair);
  await blockUser(db, reverse(pair));
  expect(await unblockUser(db, pair)).toBe(true);
  expect(await unblockUser(db, pair)).toBe(false);
  expect((await readRelationshipState(db, pair)).blocked).toBe(true);
  await expect(followUser(db, pair)).rejects.toBeInstanceOf(RelationshipError);
  await unblockUser(db, reverse(pair));
  expect(await readRelationshipState(db, pair)).toMatchObject({ following: false, followedBy: false, blocked: false });
  expect(await followUser(db, pair)).toBe(true);
});

it('关系隔离到指定用户对，第三人的关注和拉黑不受影响', async () => {
  const pair = await edge();
  const third = await user();
  const other = { actorId: pair.actorId, targetId: third };
  await followUser(db, other);
  await blockUser(db, pair);
  expect(await readRelationshipState(db, other)).toMatchObject({ following: true, blocked: false });
  expect(await readRelationshipState(db, { actorId: pair.targetId, targetId: third })).toMatchObject({ following: false, blocked: false });
});

it('自关注与自拉黑在运行时和数据库 CHECK 均被拒绝', async () => {
  const id = await user();
  for (const operation of [followUser, unfollowUser, blockUser, unblockUser, readRelationshipState]) await expect(operation(db, { actorId: id, targetId: id.toUpperCase() })).rejects.toBeInstanceOf(ContractValidationError);
  await expect(db.query('INSERT INTO follows (follower_id, followee_id) VALUES ($1, $1)', [id])).rejects.toMatchObject({ code: '23514' });
  await expect(db.query('INSERT INTO blocks (blocker_id, blocked_id) VALUES ($1, $1)', [id])).rejects.toMatchObject({ code: '23514' });
});

it('直接 SQL 也不能写重复的有向关系，取消后可重新创建', async () => {
  const pair = await edge();
  await followUser(db, pair);
  await expect(db.query('INSERT INTO follows (follower_id, followee_id) VALUES ($1, $2)', [pair.actorId, pair.targetId])).rejects.toMatchObject({ code: '23505' });
  await unfollowUser(db, pair);
  expect(await followUser(db, pair)).toBe(true);
  await blockUser(db, pair);
  await expect(db.query('INSERT INTO blocks (blocker_id, blocked_id) VALUES ($1, $2)', [pair.actorId, pair.targetId])).rejects.toMatchObject({ code: '23505' });
});

it('不存在用户由真实外键拒绝，已有关系的用户不能被级联删除', async () => {
  const pair = await edge();
  for (const operation of [followUser, blockUser]) {
    await expect(operation(db, { actorId: fakeId, targetId: pair.targetId })).rejects.toMatchObject({ code: '23503' });
    await expect(operation(db, { actorId: pair.actorId, targetId: fakeId })).rejects.toMatchObject({ code: '23503' });
  }
  await followUser(db, pair);
  await expect(db.query('DELETE FROM users WHERE id = $1', [pair.actorId])).rejects.toMatchObject({ code: '23503' });
});

it('直接 SQL 也受拉黑保护，不能绕过应用层插入双方关注', async () => {
  const pair = await edge();
  await blockUser(db, pair);
  for (const input of [pair, reverse(pair)]) await expect(db.query('INSERT INTO follows (follower_id, followee_id) VALUES ($1, $2)', [input.actorId, input.targetId])).rejects.toMatchObject({ code: 'P0001', message: 'RELATIONSHIP_BLOCKED' });
});

it('不允许 UPDATE 改写关系双方或时间，必须通过取消和重新创建', async () => {
  const pair = await edge();
  await followUser(db, pair);
  await expect(db.query('UPDATE follows SET followee_id = $2 WHERE follower_id = $1', [pair.actorId, await user()])).rejects.toMatchObject({ code: 'P0001', message: 'RELATIONSHIP_IMMUTABLE' });
  await blockUser(db, pair);
  await expect(db.query('UPDATE blocks SET created_at = now() WHERE blocker_id = $1', [pair.actorId])).rejects.toMatchObject({ code: 'P0001', message: 'RELATIONSHIP_IMMUTABLE' });
});

it('账号受限、注销中、已删除及软删除时不新建或展示有效关注', async () => {
  const pair = await edge();
  await followUser(db, pair);
  for (const status of ['RESTRICTED', 'DELETION_PENDING', 'DELETED']) {
    await db.query('UPDATE users SET status = $2 WHERE id = $1', [pair.targetId, status]);
    expect(await readRelationshipState(db, pair)).toMatchObject({ following: false, usersAvailable: false });
    await expect(followUser(db, reverse(pair))).rejects.toMatchObject({ code: 'RELATIONSHIP_USER_UNAVAILABLE' });
  }
  await db.query("UPDATE users SET status = 'ACTIVE', deleted_at = now() WHERE id = $1", [pair.targetId]);
  await expect(followUser(db, pair)).rejects.toMatchObject({ code: 'RELATIONSHIP_USER_UNAVAILABLE' });
  expect(await unfollowUser(db, pair)).toBe(true);
});

it('拉黑仍可记录已受限对象，但是否允许当前账号操作由身份服务决定', async () => {
  const pair = await edge();
  await db.query("UPDATE users SET status = 'RESTRICTED' WHERE id = $1", [pair.targetId]);
  expect(await blockUser(db, pair)).toBe(true);
  expect(await readRelationshipState(db, pair)).toMatchObject({ blocked: true, usersAvailable: false });
});

it('调用者事务失败时拉黑与自动取关一起回滚', async () => {
  const pair = await edge();
  await followUser(db, pair);
  await expect(db.transaction(async tx => {
    await blockUser(tx, pair);
    await followUser(tx, { actorId: pair.actorId, targetId: fakeId });
  })).rejects.toMatchObject({ code: '23503' });
  expect(await readRelationshipState(db, pair)).toMatchObject({ following: true, blocked: false });
});

it('新增关系要求 READ COMMITTED，拒绝可能读取旧拉黑快照的隔离级别', async () => {
  const pair = await edge();
  for (const isolation of ['REPEATABLE READ', 'SERIALIZABLE']) {
    await expect(db.transaction(async tx => {
      await tx.exec(`SET TRANSACTION ISOLATION LEVEL ${isolation}`);
      await followUser(tx, pair);
    })).rejects.toMatchObject({ code: 'RELATIONSHIP_ISOLATION_UNSUPPORTED' });
  }
  expect((await readRelationshipState(db, pair)).following).toBe(false);
});

it('缺失、演示 ID、自己及非法值在 SQL 前拒绝，未知私有字段不读取', async () => {
  const client = { query: vi.fn().mockResolvedValue({ rows: [] }) };
  for (const value of [null, [], {}, { actorId: 'me', targetId: fakeId }, { actorId: fakeId }, { actorId: fakeId, targetId: fakeId }]) await expect(followUser(client, value)).rejects.toBeInstanceOf(ContractValidationError);
  expect(client.query).not.toHaveBeenCalled();
  const pair = await edge();
  await followUser(db, { ...pair, get phone() { throw new Error('Do not read private field'); } });
  const state = await readRelationshipState(db, pair);
  expect(Object.keys(state)).toEqual(['following', 'followedBy', 'blocked', 'usersAvailable']);
  expect(Object.isFrozen(state)).toBe(true);
});

it('不合规 SQL 结果不被当成关系状态，未知数据库错误不吞掉', async () => {
  const pair = await edge();
  await expect(readRelationshipState({ query: async () => ({ rows: [{ following: 'false', blocked: false }] }) }, pair)).rejects.toBeInstanceOf(ContractValidationError);
  const error = new Error('synthetic database failure');
  await expect(followUser({ query: async () => { throw error; } }, pair)).rejects.toBe(error);
});
