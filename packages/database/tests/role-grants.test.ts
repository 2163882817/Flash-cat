import { PGlite } from '@electric-sql/pglite';
import { readFile } from 'node:fs/promises';
import { beforeAll, afterAll, expect, it, vi } from 'vitest';
import { recordRoleGrant, recordRoleRevocation, readActiveRoleGrants, appendConsentRecord } from '@lumi/database';
import { ContractValidationError } from '@lumi/contracts';

let db: PGlite;
let actor: string;
let firstBoard: string;
let secondBoard: string;
let legacyUser: string;
const fakeId = '123e4567-e89b-42d3-a456-426614174099';
const user = async () => (await db.query<{ id: string }>('INSERT INTO users DEFAULT VALUES RETURNING id')).rows[0].id;
const moderator = (userId: string, boardId = firstBoard) => ({ userId, roleCode: 'BOARD_MODERATOR', scope: 'BOARD', boardId, grantedById: actor, grantReason: '测试板块授权' });
const globalRole = (userId: string, roleCode = 'DATA_EDITOR') => ({ userId, roleCode, scope: 'GLOBAL', grantedById: actor, grantReason: '测试全局角色授权' });
const lookup = (userId: string, boardId = firstBoard) => ({ userId, scope: 'BOARD', boardId });
const revoke = (id: string, expectedRevision = 1) => ({ id, expectedRevision, revokedById: actor, revokeReason: '测试撤销授权' });

beforeAll(async () => {
  db = await PGlite.create();
  for (const migration of ['0_init', '20261028080000_consent_records']) await db.exec(await readFile(new URL(`../prisma/migrations/${migration}/migration.sql`, import.meta.url), 'utf8'));
  legacyUser = await user();
  await appendConsentRecord(db, { userId: legacyUser, documentType: 'USER_AGREEMENT', documentVersion: 'test-v1', decision: 'ACCEPTED' });
  await db.exec(await readFile(new URL('../prisma/migrations/20261028090000_scoped_roles/migration.sql', import.meta.url), 'utf8'));
  actor = await user();
  const boards = await db.query<{ id: string }>("INSERT INTO boards (slug, name) VALUES ('test-a', '测试板块甲'), ('test-b', '测试板块乙') RETURNING id");
  [firstBoard, secondBoard] = boards.rows.map(board => board.id);
}, 30000);
afterAll(async () => { await db?.close(); });

it('增量迁移保留同意记录，初始化四种角色但不给任何用户自动授权', async () => {
  expect((await db.query('SELECT id FROM consent_records WHERE user_id = $1', [legacyUser])).rows).toHaveLength(1);
  expect((await db.query<{ code: string }>('SELECT code FROM roles ORDER BY code')).rows.map(row => row.code)).toEqual(['BOARD_MODERATOR', 'DATA_EDITOR', 'OPERATOR', 'SUPER_ADMIN']);
  expect(await readActiveRoleGrants(db, { userId: legacyUser, scope: 'GLOBAL' })).toEqual([]);
});

it('名称或资料不赋予权限，只有显式授予记录才会返回', async () => {
  const id = await user();
  await db.query('INSERT INTO profiles (user_id, nickname) VALUES ($1, $2)', [id, '官方管理员']);
  expect(await readActiveRoleGrants(db, { userId: id, scope: 'GLOBAL' })).toEqual([]);
  const grant = await recordRoleGrant(db, globalRole(id));
  expect(grant).toMatchObject({ userId: id, roleCode: 'DATA_EDITOR', scope: 'GLOBAL', boardId: null, grantedById: actor, revision: 1, revokedAt: null });
  expect(Object.isFrozen(grant)).toBe(true);
  expect(grant).not.toHaveProperty('phone');
  expect(grant).not.toHaveProperty('permissions');
});

it('板块甲版主只在精确的甲范围返回，不扩展为乙或全局授权', async () => {
  const id = await user();
  const first = await recordRoleGrant(db, moderator(id));
  expect((await readActiveRoleGrants(db, lookup(id))).map(grant => grant.id)).toEqual([first.id]);
  expect(await readActiveRoleGrants(db, lookup(id, secondBoard))).toEqual([]);
  expect(await readActiveRoleGrants(db, { userId: id, scope: 'GLOBAL' })).toEqual([]);
  await recordRoleGrant(db, moderator(id, secondBoard));
  expect(await readActiveRoleGrants(db, lookup(id, secondBoard))).toHaveLength(1);
});

it('全局角色精确查询且用户隔离，不自动转换成任何板块角色', async () => {
  const id = await user();
  await recordRoleGrant(db, globalRole(id, 'SUPER_ADMIN'));
  const result = await readActiveRoleGrants(db, { userId: id, scope: 'GLOBAL' });
  expect(result.map(grant => grant.roleCode)).toEqual(['SUPER_ADMIN']);
  expect(Object.isFrozen(result)).toBe(true);
  expect(await readActiveRoleGrants(db, lookup(id))).toEqual([]);
  expect(await readActiveRoleGrants(db, { userId: await user(), scope: 'GLOBAL' })).toEqual([]);
});

it('重复有效授予受部分唯一索引约束，全局 NULL 板块同样不能重复', async () => {
  const id = await user();
  await recordRoleGrant(db, moderator(id));
  await expect(recordRoleGrant(db, moderator(id))).rejects.toMatchObject({ code: '23505' });
  await recordRoleGrant(db, globalRole(id));
  await expect(recordRoleGrant(db, globalRole(id))).rejects.toMatchObject({ code: '23505' });
});

it('撤销记录操作者与原因，立即退出有效查询，再次授予保留旧历史', async () => {
  const id = await user();
  const before = await recordRoleGrant(db, moderator(id));
  const revoked = await recordRoleRevocation(db, revoke(before.id));
  expect(revoked).toMatchObject({ id: before.id, grantedById: actor, grantReason: before.grantReason, revokedById: actor, revokeReason: '测试撤销授权', revision: 2 });
  expect(revoked?.revokedAt).not.toBeNull();
  expect(await readActiveRoleGrants(db, lookup(id))).toEqual([]);
  const next = await recordRoleGrant(db, moderator(id));
  expect(next.id).not.toBe(before.id);
  expect((await db.query('SELECT id FROM user_roles WHERE user_id = $1', [id])).rows).toHaveLength(2);
});

it('旧修订、重复撤销和不存在记录均不覆盖首次撤销依据', async () => {
  const grant = await recordRoleGrant(db, globalRole(await user()));
  expect(await recordRoleRevocation(db, revoke(grant.id, 2))).toBeNull();
  expect((await readActiveRoleGrants(db, { userId: grant.userId, scope: 'GLOBAL' }))).toHaveLength(1);
  const first = await recordRoleRevocation(db, revoke(grant.id));
  expect(await recordRoleRevocation(db, { ...revoke(grant.id), revokeReason: '不能覆盖首次理由' })).toBeNull();
  expect(await recordRoleRevocation(db, revoke(fakeId))).toBeNull();
  expect((await db.query<{ revoke_reason: string }>('SELECT revoke_reason FROM user_roles WHERE id = $1', [first!.id])).rows[0].revoke_reason).toBe('测试撤销授权');
});

it('账号限制、注销中与删除状态读取不到有效角色，恢复 ACTIVE 后重新读取', async () => {
  const id = await user();
  await recordRoleGrant(db, globalRole(id));
  for (const status of ['RESTRICTED', 'DELETION_PENDING', 'DELETED']) {
    await db.query('UPDATE users SET status = $2 WHERE id = $1', [id, status]);
    expect(await readActiveRoleGrants(db, { userId: id, scope: 'GLOBAL' })).toEqual([]);
  }
  await db.query("UPDATE users SET status = 'ACTIVE' WHERE id = $1", [id]);
  expect(await readActiveRoleGrants(db, { userId: id, scope: 'GLOBAL' })).toHaveLength(1);
  await db.query('UPDATE users SET deleted_at = now() WHERE id = $1', [id]);
  expect(await readActiveRoleGrants(db, { userId: id, scope: 'GLOBAL' })).toEqual([]);
});

it('数据库角色/范围组合及 GLOBAL/BOARD 对空板块的约束不可绕过', async () => {
  const id = await user();
  const raw = 'INSERT INTO user_roles (user_id, role_id, scope, board_id, granted_by_id, grant_reason) SELECT $1, id, $3::"RoleScope", $4::uuid, $5, $6 FROM roles WHERE code = $2';
  await expect(db.query(raw, [id, 'BOARD_MODERATOR', 'BOARD', null, actor, '测试'])).rejects.toMatchObject({ code: '23514' });
  await expect(db.query(raw, [id, 'DATA_EDITOR', 'GLOBAL', firstBoard, actor, '测试'])).rejects.toMatchObject({ code: '23514' });
  await expect(db.query(raw, [id, 'BOARD_MODERATOR', 'GLOBAL', null, actor, '测试'])).rejects.toMatchObject({ code: '23503' });
  await expect(db.query("UPDATE roles SET scope = 'BOARD' WHERE code = 'OPERATOR'")).rejects.toMatchObject({ code: '23514' });
});

it('用户、板块与操作人外键真实存在，删除板块也不能抹去授权记录', async () => {
  await expect(recordRoleGrant(db, moderator(fakeId))).rejects.toMatchObject({ code: '23503' });
  await expect(recordRoleGrant(db, moderator(await user(), fakeId))).rejects.toMatchObject({ code: '23503' });
  await expect(recordRoleGrant(db, { ...moderator(await user()), grantedById: fakeId })).rejects.toMatchObject({ code: '23503' });
  const grant = await recordRoleGrant(db, moderator(await user()));
  await expect(recordRoleRevocation(db, { ...revoke(grant.id), revokedById: fakeId })).rejects.toMatchObject({ code: '23503' });
  await expect(db.query('DELETE FROM boards WHERE id = $1', [firstBoard])).rejects.toMatchObject({ code: '23503' });
});

it('数据库拒绝空理由、不完整撤销记录和倒置时间', async () => {
  const grant = await recordRoleGrant(db, globalRole(await user()));
  for (const grantReason of ['', ' \t\n']) await expect(db.query('UPDATE user_roles SET grant_reason = $2 WHERE id = $1', [grant.id, grantReason])).rejects.toMatchObject({ code: '23514' });
  await expect(db.query('UPDATE user_roles SET revoked_at = now() WHERE id = $1', [grant.id])).rejects.toMatchObject({ code: '23514' });
  await expect(db.query("UPDATE user_roles SET revoked_at = granted_at - interval '1 second', revoked_by_id = $2, revoke_reason = '测试' WHERE id = $1", [grant.id, actor])).rejects.toMatchObject({ code: '23514' });
});

it('无效或可提权输入在 SQL 前拒绝，不默认全局范围或接受任意角色名', async () => {
  const client = { query: vi.fn().mockResolvedValue({ rows: [] }) };
  for (const value of [null, { ...moderator(actor), scope: undefined }, { ...moderator(actor), boardId: undefined }, { ...moderator(actor), roleCode: 'ADMIN' }, { ...globalRole(actor), roleCode: 'DATA_EDITOR', scope: 'BOARD', boardId: firstBoard }, { ...globalRole(actor), grantReason: ' ' }, { ...globalRole(actor), grantReason: '😀'.repeat(501) }, { ...globalRole(actor), grantReason: '\uD800' }]) {
    await expect(recordRoleGrant(client, value)).rejects.toBeInstanceOf(ContractValidationError);
  }
  await expect(recordRoleRevocation(client, { ...revoke(fakeId), expectedRevision: 0 })).rejects.toBeInstanceOf(ContractValidationError);
  await expect(readActiveRoleGrants(client, { userId: actor })).rejects.toBeInstanceOf(ContractValidationError);
  expect(client.query).not.toHaveBeenCalled();
});

it('写入只读取已定义字段，500 码点理由有效，结果不返回额外私人字段', async () => {
  const grant = await recordRoleGrant(db, { ...globalRole(await user()), grantReason: '😀'.repeat(500), get phone() { throw new Error('Do not read phone'); }, get permissions() { throw new Error('Do not trust permissions'); } });
  expect([...grant.grantReason]).toHaveLength(500);
  expect(grant).not.toHaveProperty('phone');
  expect(grant).not.toHaveProperty('permissions');
});

it('调用者事务失败时撤销/授予都回滚，不留下部分角色变更', async () => {
  const id = await user();
  await expect(db.transaction(async tx => {
    const grant = await recordRoleGrant(tx, globalRole(id));
    await recordRoleRevocation(tx, revoke(grant.id));
    await recordRoleGrant(tx, moderator(id, fakeId));
  })).rejects.toMatchObject({ code: '23503' });
  expect((await db.query('SELECT id FROM user_roles WHERE user_id = $1', [id])).rows).toHaveLength(0);
});
