import {afterAll, beforeAll, describe, expect, it} from 'vitest';
import {randomBytes, randomUUID} from 'node:crypto';
import {createStoredSession, recordRoleGrant} from '@lumi/database';
import {createAuthDatabase} from '../src/identity/auth-database.js';
import type {AuthDatabase, AuthSettings} from '../src/identity/auth-types.js';
import type {AdminSettings} from '../src/admin/admin-config.js';
import {createCredentialIssuer} from '../src/identity/credentials.js';
import {EmailAuthService} from '../src/identity/email-auth.js';
import {ProfileService} from '../src/profile/profile.service.js';
import {BlockService} from '../src/relationships/block.service.js';
import {ProfileReportService} from '../src/reports/profile-report.service.js';
import {AdminAuthService, provisionAdmin} from '../src/admin/admin-service.js';
import {AdminProfileReportService} from '../src/admin/admin-profile-reports.js';
import {AdminModule} from '../src/admin/admin-module.js';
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

const adminSettings: AdminSettings = {
  enabled: true,
  origin: 'http://127.0.0.1:5174',
  namespace: 'local',
  secureCookie: false,
  sessionKey: randomBytes(32),
  signingKey: randomBytes(32),
};

const issuer = createCredentialIssuer({
  namespace: 'local',
  activeKeyId: 'v1',
  keys: [{id: 'v1', secret: settings.credentialKey}],
});
const password = 'IsolatedProfile#2026pass';

let db: AuthDatabase;
let app: Awaited<ReturnType<typeof createApiApplication>>;
let backend: Awaited<ReturnType<typeof createApiApplication>>;
let csrf: string;
let adminCsrf: string;
let operator: Reviewer;

async function account(nickname = '公开玩家', published = true, bio = '公开简介') {
  const id = randomUUID();
  await db.query('INSERT INTO users(id) VALUES($1)', [id]);
  await db.query('INSERT INTO profiles(user_id,nickname,bio) VALUES($1,$2,$3)', [id, nickname, bio]);
  if (published) {
    const pub = await db.query(
      'INSERT INTO profile_publications(user_id,nickname,bio) VALUES($1,$2,$3) RETURNING id',
      [id, nickname, bio],
    );
    await db.query('UPDATE profiles SET public_revision_id=$2 WHERE user_id=$1', [id, (pub.rows[0] as {id: string}).id]);
  }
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
let serial = 0;

async function reviewer(role: 'OPERATOR' | 'BOARD_MODERATOR' = 'OPERATOR') {
  const user = await account('后台运营', false);
  const login = 'profile-report-op-' + (++serial);
  const board = role === 'BOARD_MODERATOR' ? randomUUID() : null;
  if (board) {
    await db.query('INSERT INTO boards(id,slug,name) VALUES($1,$2,$3)', [board, 'test-' + board.slice(0, 8), '测试板块']);
  }
  await recordRoleGrant(db, {
    userId: user.id,
    grantedById: user.id,
    roleCode: role,
    scope: board ? 'BOARD' : 'GLOBAL',
    boardId: board,
    grantReason: '隔离测试',
  });
  const provisioned = await provisionAdmin(db, {userId: user.id, loginName: login, password, reason: '隔离测试'});
  const res = await backend.inject({
    method: 'POST',
    url: '/api/admin/v1/auth/login',
    headers: {origin: adminSettings.origin, 'x-csrf-token': adminCsrf, cookie: 'lumi_admin_csrf=' + adminCsrf},
    payload: {loginName: login, password},
  });
  expect(res.statusCode).toBe(200);
  const setCookie = res.headers['set-cookie'];
  const cookies = Array.isArray(setCookie) ? setCookie : [String(setCookie)];
  return {
    id: provisioned.id,
    login,
    cookie: cookies.find(item => item.startsWith('lumi_admin_session='))!.split(';')[0]!,
  };
}

type Reviewer = Awaited<ReturnType<typeof reviewer>>;

const headers = (actor: Actor, key: string = randomUUID()) => ({
  origin: settings.origins[0],
  'x-csrf-token': csrf,
  cookie: actor.cookie + '; lumi_csrf=' + csrf,
  'idempotency-key': key,
  'x-expected-account': actor.id,
});

const adminHeaders = (actor: Reviewer) => ({
  origin: adminSettings.origin,
  'x-csrf-token': adminCsrf,
  cookie: actor.cookie + '; lumi_admin_csrf=' + adminCsrf,
  'x-expected-admin': actor.login,
});

const reportProfile = (
  actor: Actor,
  targetUserId: string,
  key: string = randomUUID(),
  details = '冒充官方说明',
) => app.inject({
  method: 'POST',
  url: '/api/v1/profile-reports',
  headers: headers(actor, key),
  payload: {targetUserId, reason: 'FRAUD', details, evidence: '隔离文字证据'},
});

const readReceipts = (actor: Actor, query = '') => app.inject({
  method: 'GET',
  url: '/api/v1/me/profile-reports' + query,
  headers: {cookie: actor.cookie, 'x-expected-account': actor.id},
});

const readCases = (actor: Reviewer, query = '') => backend.inject({
  method: 'GET',
  url: '/api/admin/v1/profile-report-cases' + query,
  headers: {cookie: actor.cookie, 'x-expected-admin': actor.login},
});

const decideCase = (actor: Reviewer, id: string, expectedVersion: number, status = 'ACTIONED', result = '确认违规，已下线目标公开主页快照') =>
  backend.inject({
    method: 'POST',
    url: `/api/admin/v1/profile-report-cases/${id}/decide`,
    headers: adminHeaders(actor),
    payload: {expectedVersion, status, result},
  });

beforeAll(async () => {
  db = await createAuthDatabase({driver: 'pglite', environment: 'test'});
  const auth = new EmailAuthService(db, {async send() { throw Error('external mail forbidden'); }}, settings);
  const admin = new AdminAuthService(db, adminSettings);
  app = await createApiApplication(AppModule.configure(
    {channel: 'smtp', environment: 'test'},
    auth,
    new ProfileService(db, auth),
    new BlockService(db, auth, settings.sourceKey, settings.namespace),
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
    new ProfileReportService(db, auth, settings.sourceKey, settings.namespace),
  ));
  backend = await createApiApplication(
    AdminModule.configure(
      admin,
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
      new AdminProfileReportService(db, admin, adminSettings.signingKey, adminSettings.namespace),
    ),
    undefined,
    'api/admin/v1',
  );
  csrf = (await app.inject({method: 'GET', url: '/api/v1/auth/config'})).json().data.csrfToken;
  adminCsrf = (await backend.inject({method: 'GET', url: '/api/admin/v1/auth/config'})).json().data.csrfToken;
  operator = await reviewer('OPERATOR');
}, 60000);

afterAll(async () => {
  await backend?.close();
  await app?.close();
  await db?.close();
});

describe('用户主页举报与处理回执', () => {
  it('拒绝举报自己和无公开快照目标，校验本人回执隔离与工作台计数', async () => {
    const target = await account('违规昵称玩家', true, '违规简介');
    const unpublished = await account('未公开玩家', false);
    const reporterA = await account('举报人A');
    const reporterB = await account('举报人B');

    expect((await reportProfile(target, target.id)).statusCode).toBe(400);
    expect((await reportProfile(reporterA, unpublished.id)).statusCode).toBe(404);

    const created = await reportProfile(reporterA, target.id);
    expect(created.statusCode).toBe(201);
    const receipt = created.json().data;
    expect(receipt).toMatchObject({targetUserId: target.id, status: 'SUBMITTED'});
    expect((await readReceipts(reporterA)).body).toContain(receipt.id);
    expect((await readReceipts(reporterB)).body).not.toContain(receipt.id);

    const workbench = await backend.inject({
      method: 'GET',
      url: '/api/admin/v1/workbench',
      headers: {cookie: operator.cookie, 'x-expected-admin': operator.login},
    });
    expect(workbench.statusCode).toBe(200);
    expect(workbench.json().data.counts.profileReports).toBeGreaterThanOrEqual(1);
  });

  it('多人举报聚合同一快照案件，旧版本冲突 409，处置 ACTIONED 原子下线公开主页并保留幂等重放', async () => {
    const target = await account('待下线主页', true, '存在诈骗引流');
    const a = await account('举报者1');
    const b = await account('举报者2');
    const key = randomUUID();

    const first = await reportProfile(a, target.id, key, '第一份说明');
    expect(first.statusCode).toBe(201);
    expect((await reportProfile(a, target.id, key, '第一份说明')).json().data.id).toBe(first.json().data.id);
    expect((await reportProfile(a, target.id, key, '异体说明')).statusCode).toBe(409);

    const stale = (await readCases(operator)).json().data.items.find((item: {targetUserId: string}) => item.targetUserId === target.id);
    expect(stale).toBeTruthy();

    expect((await reportProfile(b, target.id, randomUUID(), '第二份说明')).statusCode).toBe(201);
    expect((await decideCase(operator, stale.id, stale.version, 'PROCESSING', '核查中')).statusCode).toBe(409);

    const latest = (await readCases(operator)).json().data.items.find((item: {id: string}) => item.id === stale.id);
    expect(latest.count).toBe(2);

    const moderator = await reviewer('BOARD_MODERATOR');
    expect((await readCases(moderator)).statusCode).toBe(403);
    expect((await decideCase(moderator, latest.id, latest.version)).statusCode).toBe(403);

    const actioned = await decideCase(operator, latest.id, latest.version, 'ACTIONED', '确认违规，已下线公开主页');
    expect(actioned.statusCode).toBe(200);
    expect(actioned.json().data.hidden).toBe(true);

    // 目标公开主页立即返回 404，但本人仍可读私人资料
    expect((await app.inject({method: 'GET', url: '/api/v1/users/' + target.id})).statusCode).toBe(404);
    const ownProfile = await app.inject({method: 'GET', url: '/api/v1/me/profile', headers: {cookie: target.cookie}});
    expect(ownProfile.statusCode).toBe(200);
    expect(ownProfile.json().data.publishedProfile).toBeNull();

    // 举报人回执更新，已提交幂等键可重放，新举报返回 404
    expect((await readReceipts(a)).body).toContain('确认违规，已下线公开主页');
    expect((await reportProfile(a, target.id, key, '第一份说明')).json().data.id).toBe(first.json().data.id);
    expect((await reportProfile(await account('新举报者'), target.id)).statusCode).toBe(404);
  });

  it('双向拉黑拒绝新举报，且跨类型每小时 10 次限流生效', async () => {
    const target = await account('被拉黑主页');
    const reporter = await account('拉黑发起者');
    expect((await app.inject({
      method: 'PUT',
      url: '/api/v1/me/blocks/' + reporter.id,
      headers: headers(target),
      payload: {},
    })).statusCode).toBe(200);
    expect((await reportProfile(reporter, target.id)).statusCode).toBe(404);

    const spammer = await account('高频举报者');
    for (let index = 0; index < 10; index++) {
      const victim = await account('目标玩家' + index);
      expect((await reportProfile(spammer, victim.id)).statusCode).toBe(201);
    }
    const eleventh = await account('目标玩家11');
    expect((await reportProfile(spammer, eleventh.id)).statusCode).toBe(429);
  });
});
