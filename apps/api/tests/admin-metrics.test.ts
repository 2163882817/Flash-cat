import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomBytes, randomUUID } from 'node:crypto';
import { recordRoleGrant } from '@lumi/database';
import { decodeAdminHealthMetrics } from '@lumi/contracts';
import { createAuthDatabase } from '../src/identity/auth-database.js';
import type { AuthDatabase } from '../src/identity/auth-types.js';
import type { AdminSettings } from '../src/admin/admin-config.js';
import { AdminAuthService, provisionAdmin } from '../src/admin/admin-service.js';
import { AdminMetricsModule } from '../src/admin/admin-metrics.js';
import { createApiApplication } from '../src/application.js';

const settings: AdminSettings = {
  enabled: true,
  origin: 'http://127.0.0.1:5174',
  namespace: 'local',
  secureCookie: false,
  sessionKey: randomBytes(32),
  signingKey: randomBytes(32),
};

type Admin = { login: string; cookie: string; id: string; userId: string };

let db: AuthDatabase;
let auth: AdminAuthService;
let app: Awaited<ReturnType<typeof createApiApplication>>;
let operator: Admin;
let editor: Admin;
let superAdmin: Admin;
let moderator: Admin;

async function makeAdmin(role: 'OPERATOR' | 'SUPER_ADMIN' | 'DATA_EDITOR' | 'BOARD_MODERATOR'): Promise<Admin> {
  const userId = randomUUID();
  const login = 'metrics-' + userId.slice(0, 8);
  const boardId = role === 'BOARD_MODERATOR' ? randomUUID() : null;
  await db.query('INSERT INTO users(id) VALUES($1)', [userId]);
  if (boardId) {
    await db.query('INSERT INTO boards(id,slug,name) VALUES($1,$2,$3)', [
      boardId,
      'metrics-' + boardId.slice(0, 8),
      '测试板块',
    ]);
  }
  await recordRoleGrant(db, {
    userId,
    grantedById: userId,
    roleCode: role,
    scope: boardId ? 'BOARD' : 'GLOBAL',
    boardId,
    grantReason: 'S9指标测试',
  });
  const admin = await provisionAdmin(db, {
    userId,
    loginName: login,
    password: 'TestMetrics#2026Pass',
    reason: 'S9指标测试',
  });
  const session = await auth.login({ loginName: login, password: 'TestMetrics#2026Pass' }, '127.0.0.1', 'test');
  return { id: admin.id, userId, login, cookie: 'lumi_admin_session=' + session.credential };
}

const readHealth = (who: Admin, expected = who.login) =>
  app.inject({
    method: 'GET',
    url: '/api/admin/v1/metrics/health',
    headers: { cookie: who.cookie, 'x-expected-admin': expected },
  });

beforeAll(async () => {
  const url = process.env.LUMI_RECRUITMENT_TEST_DATABASE_URL;
  if (url) {
    const parsed = new URL(url);
    if (!['127.0.0.1', 'localhost', '[::1]'].includes(parsed.hostname) || parsed.pathname !== '/lumi_s6_test') {
      throw Error('需使用本机独立测试库');
    }
  }
  db = url
    ? await createAuthDatabase({ driver: 'postgres', url, environment: 'test' })
    : await createAuthDatabase({ driver: 'pglite', environment: 'test' });
  auth = new AdminAuthService(db, settings);
  app = await createApiApplication(AdminMetricsModule.configure(auth), undefined, 'api/admin/v1');
  operator = await makeAdmin('OPERATOR');
  editor = await makeAdmin('DATA_EDITOR');
  superAdmin = await makeAdmin('SUPER_ADMIN');
  moderator = await makeAdmin('BOARD_MODERATOR');
}, 120000);

afterAll(async () => {
  await app?.close();
  await db?.close();
});

describe('后台数据与系统健康面板接口', () => {
  it('校验登录会话、预期管理员身份，并仅允许全局 OPERATOR / SUPER_ADMIN 读取', async () => {
    const unauth = await app.inject({
      method: 'GET',
      url: '/api/admin/v1/metrics/health',
      headers: { 'x-expected-admin': operator.login },
    });
    expect(unauth.statusCode).toBe(401);
    expect((await readHealth(operator, editor.login)).statusCode).toBe(412);
    expect((await readHealth(moderator)).statusCode).toBe(403);
    expect((await readHealth(editor)).statusCode).toBe(403);

    const opRes = await readHealth(operator);
    const superRes = await readHealth(superAdmin);
    expect(opRes.statusCode).toBe(200);
    expect(superRes.statusCode).toBe(200);
    expect(opRes.headers['cache-control']).toContain('no-store');

    const payload = decodeAdminHealthMetrics(opRes.json().data);
    expect(payload.database.ok).toBe(true);
    expect(payload.database.latencyMs).toBeGreaterThanOrEqual(0);
    expect(JSON.stringify(payload)).not.toContain(operator.userId);
    expect(JSON.stringify(payload)).not.toContain(operator.login);
  });

  it('聚合真实队列积压、失败任务、24h 供给与注销清理台账并触发告警阈值', async () => {
    const before = decodeAdminHealthMetrics((await readHealth(superAdmin)).json().data);

    const owner = randomUUID();
    const postId = randomUUID();
    const target = randomUUID();
    const deletedUser = randomUUID();
    const deletionReqId = randomUUID();
    const dueUser = randomUUID();
    const dueReqId = randomUUID();

    await db.query('INSERT INTO users(id) VALUES($1),($2),($3)', [owner, deletedUser, dueUser]);
    await db.transaction(async tx => {
      await tx.query('INSERT INTO posts(id,author_id) VALUES($1,$2)', [postId, owner]);
      await tx.query(
        'INSERT INTO post_revisions(post_id,title,plain_text,body_json,version_label,template_data) VALUES($1,$2,$3,$4,$5,$6)',
        [
          postId,
          '监控聚合测试帖',
          '这是一段用于验证监控指标聚合的正文内容。',
          JSON.stringify({ type: 'plain-text', text: '这是一段用于验证监控指标聚合的正文内容。' }),
          'v1',
          JSON.stringify({ gameplay: '测试' }),
        ],
      );
    });

    await db.query(
      "INSERT INTO outbox_events(post_id,review_version,event_type,state,last_error) VALUES($1,2,'POST_PUBLISHED','PENDING','TIMEOUT')",
      [postId],
    );
    await db.query(
      "INSERT INTO search_index_objects(kind,target_id,last_error) VALUES('posts',$1,'INDEX_FAIL')",
      [target],
    );

    const now = Date.now();
    const pastRequested = new Date(now - 9 * 24 * 3600 * 1000).toISOString();
    const pastWithdraw = new Date(now - 2 * 24 * 3600 * 1000).toISOString();
    await db.query(
      `INSERT INTO account_deletion_requests(id,user_id,requested_at,withdraw_until,status)
       VALUES($1,$2,$3,$4,'PENDING')`,
      [dueReqId, dueUser, pastRequested, pastWithdraw],
    );
    await db.query(
      `INSERT INTO account_deletion_requests(id,user_id,requested_at,withdraw_until,completed_at,status)
       VALUES($1,$2,$3,$4,$4,'COMPLETED')`,
      [deletionReqId, deletedUser, pastRequested, pastWithdraw],
    );
    await db.query(
      `INSERT INTO account_deletion_ledger(user_id,request_id,replayed_at,summary)
       VALUES($1,$2,clock_timestamp(),$3::jsonb)`,
      [deletedUser, deletionReqId, JSON.stringify({ revokedSessions: 1 })],
    );

    const after = decodeAdminHealthMetrics((await readHealth(superAdmin)).json().data);

    expect(after.queues.pendingPostReviews - before.queues.pendingPostReviews).toBe(1);
    expect(after.failures.publicationFailures - before.failures.publicationFailures).toBe(1);
    expect(after.failures.searchFailures - before.failures.searchFailures).toBe(1);
    expect(after.supply24h.newPosts - before.supply24h.newPosts).toBe(1);
    expect(after.supply24h.newUsers - before.supply24h.newUsers).toBe(3);
    expect(after.erasure.pendingRequests - before.erasure.pendingRequests).toBe(1);
    expect(after.erasure.dueRequests - before.erasure.dueRequests).toBe(1);
    expect(after.erasure.ledgerEntries - before.erasure.ledgerEntries).toBe(1);
    expect(after.erasure.lastReplayedAt).not.toBeNull();
    expect(after.alerts.level).toBe('warning');
    expect(after.alerts.items.map(item => item.code)).toContain('TASK_FAILURES_NONZERO');
    expect(after.alerts.items.map(item => item.code)).toContain('DUE_DELETIONS_BACKLOG');
  });
});
