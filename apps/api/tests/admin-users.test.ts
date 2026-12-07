import {afterAll, beforeAll, describe, expect, it} from 'vitest';
import {randomBytes, randomUUID} from 'node:crypto';
import {createStoredSession, recordRoleGrant} from '@lumi/database';
import {createAuthDatabase} from '../src/identity/auth-database.js';
import type {AuthDatabase, AuthSettings} from '../src/identity/auth-types.js';
import type {AdminSettings} from '../src/admin/admin-config.js';
import {createCredentialIssuer} from '../src/identity/credentials.js';
import {createEmailProtector} from '../src/identity/email-protection.js';
import {EmailAuthService} from '../src/identity/email-auth.js';
import {QuestionService} from '../src/questions/question.service.js';
import {PublicQuestionService} from '../src/questions/public-question.service.js';
import {CommentService} from '../src/comments/comment.service.js';
import {AdminAuthService, provisionAdmin} from '../src/admin/admin-service.js';
import {AdminPostReviewService} from '../src/admin/admin-post-review.js';
import {AdminUserService} from '../src/admin/admin-users.js';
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
const emailProtector = createEmailProtector({
  namespace: settings.namespace,
  activeEncryptionKeyId: 'v1',
  encryptionKeys: [{id: 'v1', secret: settings.encryptionKey}],
  lookupKey: {id: 'v1', secret: settings.lookupKey},
});
const password = 'IsolatedAdminUser#2026';

let db: AuthDatabase;
let app: Awaited<ReturnType<typeof createApiApplication>>;
let backend: Awaited<ReturnType<typeof createApiApplication>>;
let csrf: string;
let adminCsrf: string;
let operator: Reviewer;
let dataEditor: Reviewer;
let clockOffsetMs = 0;

async function account(nickname = '普通玩家', email?: string) {
  const id = randomUUID();
  await db.query('INSERT INTO users(id) VALUES($1)', [id]);
  await db.query('INSERT INTO profiles(user_id,nickname) VALUES($1,$2)', [id, nickname]);
  if (email) {
    const sealed = emailProtector.seal(id, email).storage();
    await db.query(
      "INSERT INTO login_identities(user_id,provider,encrypted_identifier,identifier_hmac) VALUES($1,'email',$2,$3)",
      [id, sealed.encryptedIdentifier, sealed.identifierHmac],
    );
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

async function reviewer(role: 'OPERATOR' | 'DATA_EDITOR') {
  const user = await account('管理员' + (++serial));
  const login = 'user-mgmt-' + serial;
  await recordRoleGrant(db, {
    userId: user.id,
    grantedById: user.id,
    roleCode: role,
    scope: 'GLOBAL',
    boardId: null,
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
    userId: user.id,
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

beforeAll(async () => {
  db = await createAuthDatabase({driver: 'pglite', environment: 'test'});
  const auth = new EmailAuthService(db, {async send() { throw Error('external mail forbidden'); }}, settings);
  const posts = new PublicQuestionService(db, settings.sourceKey, settings.namespace);
  const admin = new AdminAuthService(db, adminSettings, () => new Date(Date.now() + clockOffsetMs));
  app = await createApiApplication(AppModule.configure(
    {channel: 'smtp', environment: 'test'},
    auth,
    undefined,
    undefined,
    new QuestionService(db, auth, settings.sourceKey, settings.namespace),
    undefined,
    posts,
    undefined,
    undefined,
    undefined,
    new CommentService(db, auth, posts, settings.sourceKey, settings.namespace),
  ));
  backend = await createApiApplication(
    AdminModule.configure(
      admin,
      undefined,
      new AdminPostReviewService(db, admin),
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
      new AdminUserService(db, admin, adminSettings.signingKey, adminSettings.namespace, emailProtector),
    ),
    undefined,
    'api/admin/v1',
  );
  csrf = (await app.inject({method: 'GET', url: '/api/v1/auth/config'})).json().data.csrfToken;
  adminCsrf = (await backend.inject({method: 'GET', url: '/api/admin/v1/auth/config'})).json().data.csrfToken;
  operator = await reviewer('OPERATOR');
  dataEditor = await reviewer('DATA_EDITOR');
}, 60000);

afterAll(async () => {
  await backend?.close();
  await app?.close();
  await db?.close();
});

describe('后台用户管理与账号处置', () => {
  it('资料管理员无权读取或处置用户，运营读取仅返回掩码邮箱', async () => {
    const player = await account('掩码测试玩家', 'secret.player@example.com');

    expect((await backend.inject({
      method: 'GET',
      url: '/api/admin/v1/users',
      headers: {cookie: dataEditor.cookie, 'x-expected-admin': dataEditor.login},
    })).statusCode).toBe(403);

    const list = await backend.inject({
      method: 'GET',
      url: '/api/admin/v1/users?q=' + encodeURIComponent('掩码测试玩家'),
      headers: {cookie: operator.cookie, 'x-expected-admin': operator.login},
    });
    expect(list.statusCode).toBe(200);
    expect(list.body).not.toContain('secret.player@example.com');
    expect(list.json().data.items[0]).toMatchObject({
      id: player.id,
      nickname: '掩码测试玩家',
      maskedEmail: 'se***@example.com',
    });
  });

  it('禁言实时拦截发帖与评论，解除后恢复正常发帖', async () => {
    const author = await account('发帖作者');
    const player = await account('被禁言玩家');

    // 先创建一个公开帖用于测试评论拦截
    const createdPost = await app.inject({
      method: 'POST',
      url: '/api/v1/posts',
      headers: headers(author),
      payload: {type: 'QUESTION', title: '公开讨论帖', body: '用于验证禁言拦截评论的正文。', version: '版本未说明'},
    });
    expect(createdPost.statusCode).toBe(201);
    const postId = createdPost.json().data.id as string;
    const caseId = ((await db.query('SELECT id FROM post_review_cases WHERE post_id=$1', [postId])).rows[0] as {id: string}).id;
    expect((await backend.inject({
      method: 'POST',
      url: `/api/admin/v1/post-reviews/${caseId}/approve`,
      headers: adminHeaders(operator),
      payload: {expectedVersion: 1, reason: '隔离通过'},
    })).statusCode).toBe(200);

    // 施加 24 小时禁言
    const muted = await backend.inject({
      method: 'POST',
      url: `/api/admin/v1/users/${player.id}/sanctions`,
      headers: adminHeaders(operator),
      payload: {kind: 'MUTE', permanent: false, durationHours: 24, reason: '刷屏禁言'},
    });
    expect(muted.statusCode).toBe(200);
    const sanctionId = muted.json().data.sanctions[0].id as string;

    // 禁言期间发帖和评论均被 403 拒绝
    expect((await app.inject({
      method: 'POST',
      url: '/api/v1/posts',
      headers: headers(player),
      payload: {type: 'QUESTION', title: '禁言期间发帖', body: '应当被服务端拦截的帖子正文。', version: '版本未说明'},
    })).statusCode).toBe(403);
    expect((await app.inject({
      method: 'POST',
      url: `/api/v1/posts/${postId}/comments`,
      headers: headers(player),
      payload: {body: '禁言期间评论'},
    })).statusCode).toBe(403);

    // 解除禁言后恢复正常发帖
    const lifted = await backend.inject({
      method: 'POST',
      url: `/api/admin/v1/users/${player.id}/sanctions/${sanctionId}/lift`,
      headers: adminHeaders(operator),
      payload: {reason: '核实后提前解除'},
    });
    expect(lifted.statusCode).toBe(200);
    expect((await app.inject({
      method: 'POST',
      url: '/api/v1/posts',
      headers: headers(player),
      payload: {type: 'QUESTION', title: '解禁后发帖', body: '解除禁言后应可以正常发布帖子。', version: '版本未说明'},
    })).statusCode).toBe(201);
  });

  it('永久账号限制立即撤销会话，解除永久处置需 5 分钟内管理员密码复验', async () => {
    const player = await account('永久限制目标');

    // 不能处置管理员本人
    expect((await backend.inject({
      method: 'POST',
      url: `/api/admin/v1/users/${operator.userId}/sanctions`,
      headers: adminHeaders(operator),
      payload: {kind: 'MUTE', permanent: false, durationHours: 1, reason: '非法自处'},
    })).statusCode).toBe(403);

    // 施加永久账号限制
    const restricted = await backend.inject({
      method: 'POST',
      url: `/api/admin/v1/users/${player.id}/sanctions`,
      headers: adminHeaders(operator),
      payload: {kind: 'ACCOUNT_RESTRICT', permanent: true, reason: '严重欺诈永久限制'},
    });
    expect(restricted.statusCode).toBe(200);
    expect(restricted.json().data.status).toBe('RESTRICTED');
    const sanctionId = restricted.json().data.sanctions[0].id as string;

    // 活跃会话已被撤销，且持原 Cookie 发帖返回 401
    const activeSessions = await db.query('SELECT id FROM sessions WHERE user_id=$1 AND revoked_at IS NULL', [player.id]);
    expect(activeSessions.rows).toHaveLength(0);
    expect((await app.inject({
      method: 'POST',
      url: '/api/v1/posts',
      headers: headers(player),
      payload: {type: 'QUESTION', title: '限制后尝试发帖', body: '会话撤销后应返回 401。', version: '版本未说明'},
    })).statusCode).toBe(401);

    // 将时钟往前拨 6 分钟（超过 5 分钟密码复验窗口），验证解除永久处置被拒绝（403）
    clockOffsetMs = 6 * 60 * 1000;
    expect((await backend.inject({
      method: 'POST',
      url: `/api/admin/v1/users/${player.id}/sanctions/${sanctionId}/lift`,
      headers: adminHeaders(operator),
      payload: {reason: '尝试未经复验解除'},
    })).statusCode).toBe(403);

    // 重新验证管理员密码后，成功解除永久处置并恢复账号状态 ACTIVE
    const reauth = await backend.inject({
      method: 'POST',
      url: '/api/admin/v1/auth/reauthenticate',
      headers: adminHeaders(operator),
      payload: {password},
    });
    expect(reauth.statusCode).toBe(200);
    const setCookie = reauth.headers['set-cookie'];
    const cookies = Array.isArray(setCookie) ? setCookie : [String(setCookie)];
    operator.cookie = cookies.find(item => item.startsWith('lumi_admin_session='))!.split(';')[0]!;

    const lifted = await backend.inject({
      method: 'POST',
      url: `/api/admin/v1/users/${player.id}/sanctions/${sanctionId}/lift`,
      headers: adminHeaders(operator),
      payload: {reason: '复核申诉后解除永久限制'},
    });
    expect(lifted.statusCode).toBe(200);
    expect(lifted.json().data.status).toBe('ACTIVE');
  });
});
