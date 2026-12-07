import {afterAll, beforeAll, describe, expect, it} from 'vitest';
import {randomBytes, randomUUID} from 'node:crypto';
import {createStoredSession} from '@lumi/database';
import {createAuthDatabase} from '../src/identity/auth-database.js';
import type {AuthDatabase, AuthSettings} from '../src/identity/auth-types.js';
import {createCredentialIssuer} from '../src/identity/credentials.js';
import {EmailAuthService} from '../src/identity/email-auth.js';
import {DataExportService} from '../src/privacy/data-export.service.js';
import {finalizeDueAccountDeletions, replayDeletionLedger} from '../src/privacy/account-erasure.js';
import {AppModule} from '../src/app.module.js';
import {createApiApplication} from '../src/application.js';

const settings: AuthSettings = {
  channel: 'smtp',
  namespace: 'local',
  environment: 'test',
  secureCookie: false,
  origins: ['http://127.0.0.1:5173'],
  policy: {
    userAgreementVersion: 'v1',
    privacyPolicyVersion: 'v1',
    userAgreementUrl: '/terms',
    privacyPolicyUrl: '/privacy',
  },
  encryptionKey: randomBytes(32),
  lookupKey: randomBytes(32),
  credentialKey: randomBytes(32),
  otpKey: randomBytes(32),
  sourceKey: randomBytes(32),
  csrfKey: randomBytes(32),
};

const issuer = createCredentialIssuer({
  namespace: 'local',
  activeKeyId: 'v1',
  keys: [{id: 'v1', secret: settings.credentialKey}],
});

let db: AuthDatabase;
let app: Awaited<ReturnType<typeof createApiApplication>>;
let csrf: string;

async function account(nickname = '隐私测试玩家') {
  const id = randomUUID();
  await db.query('INSERT INTO users(id) VALUES($1)', [id]);
  await db.query('INSERT INTO profiles(user_id,nickname,bio) VALUES($1,$2,$3)', [id, nickname, '个人简介']);
  const pub = await db.query(
    'INSERT INTO profile_publications(user_id,nickname,bio) VALUES($1,$2,$3) RETURNING id',
    [id, nickname, '个人简介'],
  );
  await db.query('UPDATE profiles SET public_revision_id=$2 WHERE user_id=$1', [id, (pub.rows[0] as {id: string}).id]);
  const credential = issuer.issue('WEB_SESSION');
  await createStoredSession(db, {
    userId: id,
    deviceId: randomUUID(),
    refreshHash: credential.storageHash(),
    lifetimeSeconds: 3600,
  });
  return {id, cookie: 'lumi_session=' + credential.reveal()};
}

type Actor = Awaited<ReturnType<typeof account>>;
const headers = (actor: Actor) => ({
  origin: settings.origins[0],
  'x-csrf-token': csrf,
  cookie: actor.cookie + '; lumi_csrf=' + csrf,
  'x-expected-account': actor.id,
});

beforeAll(async () => {
  db = await createAuthDatabase({driver: 'pglite', environment: 'test'});
  const auth = new EmailAuthService(db, {async send() { throw Error('external mail forbidden'); }}, settings);
  app = await createApiApplication(AppModule.configure(
    {channel: 'smtp', environment: 'test'},
    auth,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    new DataExportService(db, auth),
  ));
  csrf = (await app.inject({method: 'GET', url: '/api/v1/auth/config'})).json().data.csrfToken;
}, 60000);

afterAll(async () => {
  await app?.close();
  await db?.close();
});

describe('账号注销最终清理、删除清单重放与个人数据副本导出', () => {
  it('个人数据副本仅本人可下载、24小时失效(410)、24小时最多3次且不含他人隐私', async () => {
    const owner = await account('导出本人');
    const other = await account('无关他人');

    // 创建个人数据导出
    const created = await app.inject({method: 'POST', url: '/api/v1/me/data-exports', headers: headers(owner)});
    expect(created.statusCode).toBe(201);
    const exportId = created.json().data.id as string;

    // 列表可见
    const list = await app.inject({
      method: 'GET',
      url: '/api/v1/me/data-exports',
      headers: {cookie: owner.cookie, 'x-expected-account': owner.id},
    });
    expect(list.statusCode).toBe(200);
    expect(list.json().data.items[0]?.id).toBe(exportId);

    // 他人无法下载（404）
    const crossDownload = await app.inject({
      method: 'GET',
      url: `/api/v1/me/data-exports/${exportId}/download`,
      headers: {cookie: other.cookie, 'x-expected-account': other.id},
    });
    expect(crossDownload.statusCode).toBe(404);

    // 本人下载成功且不含他人信息
    const download = await app.inject({
      method: 'GET',
      url: `/api/v1/me/data-exports/${exportId}/download`,
      headers: {cookie: owner.cookie, 'x-expected-account': owner.id},
    });
    expect(download.statusCode).toBe(200);
    expect(download.headers['cache-control']).toBe('private, no-store');
    expect(download.body).toContain('导出本人');
    expect(download.body).not.toContain('无关他人');

    // 模拟 25 小时后过期，再次下载返回 410 Gone
    await db.query(
      "UPDATE user_data_exports SET created_at=clock_timestamp()-interval '25 hours', expires_at=clock_timestamp()-interval '1 hour' WHERE id=$1",
      [exportId],
    );
    const expiredDownload = await app.inject({
      method: 'GET',
      url: `/api/v1/me/data-exports/${exportId}/download`,
      headers: {cookie: owner.cookie, 'x-expected-account': owner.id},
    });
    expect(expiredDownload.statusCode).toBe(410);

    // 24小时内最多生成 3 次（上面第一条已移至25小时前，连续生成3次成功，第4次429）
    for (let i = 0; i < 3; i++) {
      expect((await app.inject({method: 'POST', url: '/api/v1/me/data-exports', headers: headers(owner)})).statusCode).toBe(201);
    }
    expect((await app.inject({method: 'POST', url: '/api/v1/me/data-exports', headers: headers(owner)})).statusCode).toBe(429);
  });

  it('7天窗口到期执行最终清理并记入删除清单，模拟备份恢复后重放删除清单生效', async () => {
    const user = await account('即将注销玩家');
    const postId = randomUUID();
    await db.transaction(async tx => {
      await tx.query("INSERT INTO posts(id,author_id,status) VALUES($1,$2,'PENDING_REVIEW')", [postId, user.id]);
      await tx.query(
        `INSERT INTO post_revisions(post_id,title,plain_text,body_json,version_label,template_data)
          VALUES($1,'即将注销的公开帖','这是用于注销清理与删除清单重放测试的正文。','{"type":"plain-text","text":"这是用于注销清理与删除清单重放测试的正文。"}'::jsonb,'v1','{"gameplay":"测试玩法"}'::jsonb)`,
        [postId],
      );
    });
    await db.query("UPDATE users SET status='DELETION_PENDING',notifications_suspended=true WHERE id=$1", [user.id]);
    await db.query(
      `INSERT INTO account_deletion_requests(user_id,requested_at,withdraw_until,status)
        SELECT $1, t - interval '8 days', (t - interval '8 days') + interval '7 days', 'PENDING'
        FROM (SELECT clock_timestamp() AS t) clock`,
      [user.id],
    );

    const finalized = await finalizeDueAccountDeletions(db);
    expect(finalized.finalized.some(item => item.userId === user.id)).toBe(true);

    const afterUser = (await db.query('SELECT status, deleted_at FROM users WHERE id=$1', [user.id])).rows[0] as {status: string; deleted_at: Date | null};
    expect(afterUser.status).toBe('DELETED');
    expect(afterUser.deleted_at).not.toBeNull();
    const afterProfile = (await db.query('SELECT public_revision_id, nickname FROM profiles WHERE user_id=$1', [user.id])).rows[0] as {public_revision_id: string | null; nickname: string};
    expect(afterProfile.public_revision_id).toBeNull();
    expect(afterProfile.nickname).toBe('已注销用户');
    const afterPost = (await db.query('SELECT status FROM posts WHERE id=$1', [postId])).rows[0] as {status: string};
    expect(afterPost.status).toBe('DELETED');

    // 模拟数据库备份恢复：已删账号和帖子被回滚到 ACTIVE / PENDING_REVIEW
    await db.query("UPDATE users SET status='ACTIVE', deleted_at=NULL WHERE id=$1", [user.id]);
    await db.query("UPDATE posts SET status='PENDING_REVIEW' WHERE id=$1", [postId]);

    // 执行删除清单重放，验证自动重新清理
    const replayed = await replayDeletionLedger(db);
    expect(replayed.replayed).toBeGreaterThanOrEqual(1);
    const replayedUser = (await db.query('SELECT status FROM users WHERE id=$1', [user.id])).rows[0] as {status: string};
    expect(replayedUser.status).toBe('DELETED');
    const replayedPost = (await db.query('SELECT status FROM posts WHERE id=$1', [postId])).rows[0] as {status: string};
    expect(replayedPost.status).toBe('DELETED');
  });
});
