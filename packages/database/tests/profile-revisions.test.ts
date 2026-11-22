import { PGlite } from '@electric-sql/pglite';
import { readFile, readdir } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, expect, it } from 'vitest';
import {
  approveProfileRevision, listPendingProfileRevisions,
  readLatestProfileRevision, readPendingProfileRevision, rejectProfileRevision,
  submitProfileRevision, withdrawPendingProfileRevision,
} from '../src/index.ts';
import { ContractValidationError } from '@lumi/contracts';

const root = new URL('../prisma/migrations/', import.meta.url);
let db: PGlite, adminId: string, adminUser: string;
async function account(nickname = '营地冒险家') {
  // 默认昵称会由 F04 迁移触发器自动初始化公开快照，贴近真实新账号状态。
  const id = randomUUID();
  await db.query('INSERT INTO users(id) VALUES($1)', [id]);
  await db.query('INSERT INTO profiles(user_id,nickname) VALUES($1,$2)', [id, nickname]);
  return id;
}
const submit = (userId: string, nickname: string, bio = '', misleading = false) =>
  submitProfileRevision(db, { userId, nickname, bio, avatarMediaId: null, interestIds: [], misleading });
const pendingRows = (userId: string) =>
  db.query<{ status: string }>('SELECT status FROM profile_revisions WHERE user_id=$1 ORDER BY created_at', [userId]);

beforeAll(async () => {
  db = await PGlite.create();
  const directories = (await readdir(root, { withFileTypes: true })).filter(entry => entry.isDirectory()).map(entry => entry.name).sort();
  for (const directory of directories) {
    await db.exec(await readFile(new URL(directory + '/migration.sql', root), 'utf8'));
  }
  adminUser = randomUUID();
  await db.query('INSERT INTO users(id) VALUES($1)', [adminUser]);
  await db.query('INSERT INTO profiles(user_id,nickname) VALUES($1,$2)', [adminUser, '营地冒险家']);
  // DATA_EDITOR 角色由 scoped_roles 迁移种子化，这里只查找并授予。
  const role = (await db.query<{ id: string }>("SELECT id FROM roles WHERE code='DATA_EDITOR'")).rows[0].id;
  await db.query('INSERT INTO user_roles(user_id,role_id,scope,granted_by_id,grant_reason) VALUES($1,$2,$3,$1,$4)',
    [adminUser, role, 'GLOBAL', '隔离测试授权']);
  adminId = randomUUID();
  await db.query('INSERT INTO admin_accounts(id,user_id,login_name,password_hash) VALUES($1,$2,$3,$4)',
    [adminId, adminUser, 'reviewer-test', 'scrypt1.' + 'a'.repeat(22) + '.' + 'b'.repeat(43)]);
}, 30000);
afterAll(async () => { await db?.close(); });

it('替换待审时旧版本撤回并生成新ID，审核者不能批准未见过的新内容', async () => {
  const userId = await account();
  const first = await submit(userId, '第一次昵称', '第一版简介');
  expect(first.status).toBe('PENDING_REVIEW');
  expect(first.nickname).toBe('第一次昵称');
  expect((await readPendingProfileRevision(db, { userId }))?.bio).toBe('第一版简介');
  const second = await submit(userId, '第二次昵称', '第二版简介');
  expect(second.id).not.toBe(first.id);
  const rows = await pendingRows(userId);
  expect(rows.rows).toHaveLength(2);
  expect(rows.rows.map(row=>row.status).sort()).toEqual(['PENDING_REVIEW','WITHDRAWN']);
  await expect(approveProfileRevision(db, {revisionId:first.id,adminId})).rejects.toMatchObject({code:'PROFILE_REVISION_NOT_PENDING'});
  expect(await readPendingProfileRevision(db, {userId})).toMatchObject({id:second.id,nickname:'第二次昵称',bio:'第二版简介'});
  const profile=(await db.query<{nickname:string}>('SELECT nickname FROM profiles WHERE user_id=$1',[userId])).rows[0];
  expect(profile.nickname).toBe('营地冒险家');
});

it('误导昵称标记入库，公开快照不受待审影响', async () => {
  const userId = await account();
  const before = (await db.query<{ id: string }>('SELECT public_revision_id FROM profiles WHERE user_id=$1', [userId])).rows[0];
  const revision = await submit(userId, '官方客服小助手', '', true);
  expect(revision.misleading).toBe(true);
  const after = (await db.query<{ id: string }>('SELECT public_revision_id FROM profiles WHERE user_id=$1', [userId])).rows[0];
  expect(after.id).toBe(before.id);
});

it('重新提交与公开相同的内容视为撤回；撤回后可再次提交新行', async () => {
  const userId = await account();
  const first = await submit(userId, '要撤回的昵称');
  expect(await withdrawPendingProfileRevision(db, { userId })).toBe(true);
  expect(await withdrawPendingProfileRevision(db, { userId })).toBe(false);
  expect(await readPendingProfileRevision(db, { userId })).toBeNull();
  const latest = await readLatestProfileRevision(db, { userId });
  expect(latest?.status).toBe('WITHDRAWN');
  expect(latest?.reviewedAt).toBeTypeOf('string');
  expect(latest?.rejectReason).toBeNull();
  const again = await submit(userId, '撤回后的新昵称');
  expect(again.id).not.toBe(first.id);
});

it('批准生成新的不可变公开快照、切换指针并递增修订，重复批准拒绝', async () => {
  const userId = await account();
  const original = (await db.query<{ id: string; revision: number }>('SELECT public_revision_id,revision FROM profiles WHERE user_id=$1', [userId])).rows[0];
  await submit(userId, '批准后的昵称', '批准后的简介');
  const { revision, publicationId } = await approveProfileRevision(db, { revisionId: (await readPendingProfileRevision(db, { userId }))!.id, adminId });
  expect(revision.nickname).toBe('批准后的昵称');
  expect(publicationId).not.toBe(original.id);
  const profile = (await db.query<{ public_revision_id: string; nickname: string; bio: string; revision: number }>(
    'SELECT public_revision_id,nickname,bio,revision FROM profiles WHERE user_id=$1', [userId])).rows[0];
  expect(profile.public_revision_id).toBe(publicationId);
  expect(profile.nickname).toBe('批准后的昵称');
  expect(profile.bio).toBe('批准后的简介');
  expect(profile.revision).toBe(original.revision + 1);
  const publication = (await db.query<{ nickname: string; user_id: string }>('SELECT nickname,user_id FROM profile_publications WHERE id=$1', [publicationId])).rows[0];
  expect(publication).toEqual({ nickname: '批准后的昵称', user_id: userId });
  await expect(db.query('UPDATE profile_publications SET nickname=$1 WHERE id=$2', ['篡改', publicationId])).rejects.toThrow('PROFILE_PUBLICATION_IMMUTABLE');
  await expect(approveProfileRevision(db, { revisionId: revision.id, adminId })).rejects.toMatchObject({ code: 'PROFILE_REVISION_NOT_PENDING' });
});

it('驳回必填理由并保留旧公开版本，玩家可读到驳回原因', async () => {
  const userId = await account();
  const publication = (await db.query<{ id: string }>('SELECT public_revision_id FROM profiles WHERE user_id=$1', [userId])).rows[0].id;
  for (const reason of ['', '   ', 'x'.repeat(501), 123, null]) {
    await expect(rejectProfileRevision(db, { revisionId: randomUUID(), adminId, reason })).rejects.toThrow();
  }
  const revision = await submit(userId, '会被驳回的昵称');
  await expect(rejectProfileRevision(db, { revisionId: revision.id, adminId, reason: '' })).rejects.toThrow(ContractValidationError);
  const decided = await rejectProfileRevision(db, { revisionId: revision.id, adminId, reason: ' 昵称含易误导表述 ' });
  expect(decided.nickname).toBe('会被驳回的昵称');
  expect((await db.query<{ id: string }>('SELECT public_revision_id FROM profiles WHERE user_id=$1', [userId])).rows[0].id).toBe(publication);
  const latest = await readLatestProfileRevision(db, { userId });
  expect(latest?.status).toBe('REJECTED');
  expect(latest?.rejectReason).toBe('昵称含易误导表述');
  expect(await readPendingProfileRevision(db, { userId })).toBeNull();
});

it('已决行整体冻结，待审行归属不可改但服务可替换提交内容', async () => {
  const userId = await account();
  const revision = await submit(userId, '待冻结昵称');
  await expect(db.query("UPDATE profile_revisions SET user_id=$1 WHERE id=$2", [randomUUID(), revision.id])).rejects.toThrow('PROFILE_REVISION_IMMUTABLE_SUBMISSION');
  await expect(db.query('UPDATE profile_revisions SET nickname=$1 WHERE id=$2', ['私自更换昵称', revision.id])).rejects.toThrow('PROFILE_REVISION_IMMUTABLE_SUBMISSION');
  await expect(db.query('UPDATE profile_revisions SET bio=$1 WHERE id=$2', ['私自更换简介', revision.id])).rejects.toThrow('PROFILE_REVISION_IMMUTABLE_SUBMISSION');
  await expect(db.query('UPDATE profile_revisions SET id=$1 WHERE id=$2', [randomUUID(), revision.id])).rejects.toThrow('PROFILE_REVISION_IMMUTABLE_SUBMISSION');
  await submit(userId, '替换后的昵称', '替换后的简介');
  expect((await readPendingProfileRevision(db, { userId }))?.nickname).toBe('替换后的昵称');
  const pendingId = (await readPendingProfileRevision(db, { userId }))!.id;
  await approveProfileRevision(db, { revisionId: pendingId, adminId });
  await expect(db.query("UPDATE profile_revisions SET status='PENDING_REVIEW' WHERE id=$1", [pendingId])).rejects.toThrow('PROFILE_REVISION_ALREADY_DECIDED');
  await expect(db.query("UPDATE profile_revisions SET nickname=$1 WHERE id=$2", ['篡改已决', pendingId])).rejects.toThrow('PROFILE_REVISION_ALREADY_DECIDED');
});

it('状态结论 CHECK 拒绝不完整或越权的审核记录', async () => {
  const userId = await account();
  const revision = await submit(userId, '约束检查昵称');
  await expect(db.query("UPDATE profile_revisions SET status='APPROVED',reviewed_at=CURRENT_TIMESTAMP WHERE id=$1", [revision.id])).rejects.toThrow();
  await expect(db.query("UPDATE profile_revisions SET status='REJECTED',reject_reason='理由',reviewed_at=CURRENT_TIMESTAMP WHERE id=$1", [revision.id])).rejects.toThrow();
  await expect(db.query("UPDATE profile_revisions SET status='WITHDRAWN',reviewed_at=CURRENT_TIMESTAMP,reviewed_by_admin_id=$2 WHERE id=$1", [revision.id, adminId])).rejects.toThrow();
});

it('受限账号不能批准但可以驳回清理队列', async () => {
  const userId = await account();
  await submit(userId, '受限账号昵称');
  const pendingId = (await readPendingProfileRevision(db, { userId }))!.id;
  await db.query("UPDATE users SET status='RESTRICTED' WHERE id=$1", [userId]);
  await expect(approveProfileRevision(db, { revisionId: pendingId, adminId })).rejects.toMatchObject({ code: 'PROFILE_REVISION_USER_UNAVAILABLE' });
  await rejectProfileRevision(db, { revisionId: pendingId, adminId, reason: '账号受限，先清理队列' });
});

it('待审队列附当前公开版本；签名分页由服务层负责，这里验证 after 过滤', async () => {
  const first = await account();
  const second = await account();
  await submit(first, '队列昵称甲');
  await submit(second, '队列昵称乙');
  const rows = await listPendingProfileRevisions(db, {});
  expect(rows.length).toBeGreaterThanOrEqual(2);
  const target = rows.find(row => row.userId === second)!;
  expect(target.currentPublic?.nickname).toBe('营地冒险家');
  expect(target.misleading).toBe(false);
  const rest = await listPendingProfileRevisions(db, { after: target.id });
  expect(rest.some(row => row.id === target.id)).toBe(false);
});

it('审核人外键 RESTRICT：删除带审核记录的管理员被拒绝', async () => {
  const userId = await account();
  const revision = await submit(userId, '审计归属昵称');
  await rejectProfileRevision(db, { revisionId: revision.id, adminId, reason: '外键测试' });
  await expect(db.query('DELETE FROM admin_accounts WHERE id=$1', [adminId])).rejects.toThrow();
});

it('不存在或非待审修订统一拒绝，错误类型可区分', async () => {
  await expect(approveProfileRevision(db, { revisionId: randomUUID(), adminId })).rejects.toMatchObject({ code: 'PROFILE_REVISION_NOT_PENDING' });
  await expect(rejectProfileRevision(db, { revisionId: 'not-uuid', adminId, reason: 'x' })).rejects.toThrow(ContractValidationError);
});
