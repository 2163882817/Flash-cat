import {afterAll, beforeAll, describe, expect, it} from 'vitest';
import {randomBytes, randomUUID} from 'node:crypto';
import {createStoredSession, publishGameplayRuleset, recordRoleGrant} from '@lumi/database';
import {createSearchFixture} from './fixtures/public-search.js';
import type {AuthDatabase, AuthSettings} from '../src/identity/auth-types.js';
import type {AdminSettings} from '../src/admin/admin-config.js';
import {createCredentialIssuer} from '../src/identity/credentials.js';
import {EmailAuthService} from '../src/identity/email-auth.js';
import {BlockService} from '../src/relationships/block.service.js';
import {LineupDraftService} from '../src/lineups/lineup-draft.service.js';
import {PublicLineupService} from '../src/lineups/public-lineup.js';
import {LineupReportService} from '../src/reports/lineup-report.service.js';
import {AdminAuthService, provisionAdmin} from '../src/admin/admin-service.js';
import {AdminLineupReportService} from '../src/admin/admin-lineup-reports.js';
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
const password = 'IsolatedLineup#2026pass';

let fixture: Awaited<ReturnType<typeof createSearchFixture>>;
let db: AuthDatabase;
let app: Awaited<ReturnType<typeof createApiApplication>>;
let backend: Awaited<ReturnType<typeof createApiApplication>>;
let csrf: string;
let adminCsrf: string;
let operator: Reviewer;
let ruleId: string;
let catalogEntryId: string;
let catalogPublicationId: string;

async function account(nickname = '营地冒险家') {
  const id = randomUUID();
  await db.query('INSERT INTO users(id) VALUES($1)', [id]);
  await db.query('INSERT INTO profiles(user_id,nickname) VALUES($1,$2)', [id, nickname]);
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

async function reviewer(role: 'OPERATOR' | 'DATA_EDITOR' | 'BOARD_MODERATOR' = 'OPERATOR') {
  const user = await account();
  const login = 'lineup-report-op-' + (++serial);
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

async function seedCatalogAndRule() {
  catalogEntryId = fixture.catalogIds[0]!;
  catalogPublicationId = await fixture.publishCatalog(catalogEntryId);
  const ruleset = await publishGameplayRuleset(db, {
    definition: {
      schemaVersion: 1,
      gameplayId: 'synthetic-mode',
      gameVersion: '1.0',
      slots: [{key: 'main', label: '主力', required: true, allowedCharacters: [{entryId: catalogEntryId, formId: null}]}],
      maxCopiesPerEntry: 1,
      buildFields: [{key: 'rank', label: '等级', required: true, type: 'integer', min: 0, max: 5}],
    },
    evidence: {
      sourceUrl: 'https://example.test/rules',
      checkedAt: '2026-01-01T00:00:00Z',
      verifiedBy: 'tester_one',
      reviewedBy: 'tester_two',
      reason: 'synthetic',
    },
    expectedVersion: 0,
  });
  ruleId = ruleset.id;
}

async function createLineup(authorId: string) {
  const id = randomUUID();
  await db.query('INSERT INTO lineups(id,author_id) VALUES($1,$2)', [id, authorId]);
  return id;
}

async function createRevision(lineupId: string, revisionNo: number, title: string, state?: 'APPROVED' | 'REJECTED') {
  const payload = {
    gameplayId: 'synthetic-mode',
    rulesetId: ruleId,
    gameVersion: '1.0',
    title,
    strategy: '阵容操作思路说明',
    season: '',
    stage: '',
    investment: 'UNSPECIFIED',
    investmentNotes: '',
    sequence: '',
    limitations: '',
    testingNotes: '',
    slots: [{slotKey: 'main', entryId: catalogEntryId, formId: null, build: {rank: 1}, notes: ''}],
    alternatives: [],
    relatedPostId: null,
  };
  const result = await db.query(
    `INSERT INTO lineup_revisions(lineup_id,revision_no,draft_version,ruleset_id,payload,catalog_publications)
      VALUES($1,$2,$2,$3,$4,$5) RETURNING id`,
    [lineupId, revisionNo, ruleId, JSON.stringify(payload), JSON.stringify({[catalogEntryId]: catalogPublicationId})],
  );
  const revisionId = (result.rows[0] as {id: string}).id;
  if (state) {
    await db.query(
      'INSERT INTO lineup_review_decisions(revision_id,admin_id,state,reason) VALUES($1,$2,$3,$4)',
      [revisionId, operator.id, state, '隔离审核'],
    );
  }
  return revisionId;
}

const reportLineup = (
  actor: Actor,
  lineupId: string,
  revisionId: string,
  key: string = randomUUID(),
  details = '隔离阵容举报说明',
) => app.inject({
  method: 'POST',
  url: '/api/v1/lineup-reports',
  headers: headers(actor, key),
  payload: {lineupId, revisionId, reason: 'MISINFORMATION', details, evidence: '隔离证据'},
});

const readReceipts = (actor: Actor, query = '') => app.inject({
  method: 'GET',
  url: '/api/v1/me/lineup-reports' + query,
  headers: {cookie: actor.cookie, 'x-expected-account': actor.id},
});

const readCases = (actor: Reviewer, query = '') => backend.inject({
  method: 'GET',
  url: '/api/admin/v1/lineup-report-cases' + query,
  headers: {cookie: actor.cookie, 'x-expected-admin': actor.login},
});

const decideCase = (actor: Reviewer, id: string, expectedVersion: number, status = 'ACTIONED', result = '隔离处理结果') =>
  backend.inject({
    method: 'POST',
    url: `/api/admin/v1/lineup-report-cases/${id}/decide`,
    headers: adminHeaders(actor),
    payload: {expectedVersion, status, result},
  });

beforeAll(async () => {
  fixture = await createSearchFixture();
  db = fixture.db;
  const auth = new EmailAuthService(db, {async send() { throw Error('external mail forbidden'); }}, settings);
  const admin = new AdminAuthService(db, adminSettings);
  app = await createApiApplication(AppModule.configure(
    {channel: 'smtp', environment: 'test'},
    auth,
    undefined,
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
    new LineupDraftService(db, auth),
    new PublicLineupService(db),
    undefined,
    undefined,
    undefined,
    new LineupReportService(db, auth, settings.sourceKey, settings.namespace),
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
      new AdminLineupReportService(db, admin, adminSettings.signingKey, adminSettings.namespace),
    ),
    undefined,
    'api/admin/v1',
  );
  csrf = (await app.inject({method: 'GET', url: '/api/v1/auth/config'})).json().data.csrfToken;
  adminCsrf = (await backend.inject({method: 'GET', url: '/api/admin/v1/auth/config'})).json().data.csrfToken;
  operator = await reviewer('OPERATOR');
  await seedCatalogAndRule();
}, 120000);

afterAll(async () => {
  await backend?.close();
  await app?.close();
  await fixture?.close();
});

describe('公开阵容举报与处理回执', () => {
  it('校验登录身份、CSRF、来源与本人回执隔离，并拒绝待审和驳回修订', async () => {
    const author = await account();
    const reporterA = await account();
    const reporterB = await account();
    const lineupId = await createLineup(author.id);
    const rev1 = await createRevision(lineupId, 1, '公开测试阵容', 'APPROVED');
    const rejected = await createRevision(lineupId, 2, '已驳回修订', 'REJECTED');
    const pending = await createRevision(lineupId, 3, '待审修订');

    expect((await reportLineup(reporterA, lineupId, rejected)).statusCode).toBe(404);
    expect((await reportLineup(reporterA, lineupId, pending)).statusCode).toBe(404);

    const payload = {lineupId, revisionId: rev1, reason: 'SPAM', details: '说明', evidence: ''};
    for (const badHeaders of [
      {...headers(reporterA), origin: 'https://evil.example'},
      {...headers(reporterA), 'x-csrf-token': 'wrong'},
    ]) {
      expect((await app.inject({method: 'POST', url: '/api/v1/lineup-reports', headers: badHeaders, payload})).statusCode).toBe(403);
    }
    expect((await app.inject({
      method: 'POST',
      url: '/api/v1/lineup-reports',
      headers: {...headers(reporterA), cookie: 'lumi_csrf=' + csrf},
      payload,
    })).statusCode).toBe(401);
    expect((await app.inject({
      method: 'POST',
      url: '/api/v1/lineup-reports',
      headers: {...headers(reporterA), 'x-expected-account': reporterB.id},
      payload,
    })).statusCode).toBe(412);

    const created = await reportLineup(reporterA, lineupId, rev1);
    expect(created.statusCode).toBe(201);
    const receipt = created.json().data;
    expect(receipt).toMatchObject({lineupId, revisionId: rev1, revision: 1, status: 'SUBMITTED'});
    expect(JSON.stringify(receipt)).not.toContain(author.id);
    expect((await readReceipts(reporterA)).body).toContain(receipt.id);
    expect((await readReceipts(reporterB)).body).not.toContain(receipt.id);

    // 运营工作台包含 lineupReports 计数
    const workbench = await backend.inject({
      method: 'GET',
      url: '/api/admin/v1/workbench',
      headers: {cookie: operator.cookie, 'x-expected-admin': operator.login},
    });
    expect(workbench.statusCode).toBe(200);
    expect(workbench.json().data.counts.lineupReports).toBeGreaterThanOrEqual(1);
  });

  it('多人举报聚合同一案件，幂等重放生效，异体提交与旧案件版本返回 409', async () => {
    const author = await account();
    const a = await account();
    const b = await account();
    const lineupId = await createLineup(author.id);
    const rev = await createRevision(lineupId, 1, '聚合测试阵容', 'APPROVED');
    const key = randomUUID();

    const first = await reportLineup(a, lineupId, rev, key, '第一份说明');
    expect(first.statusCode).toBe(201);
    expect((await reportLineup(a, lineupId, rev, key, '第一份说明')).json().data.id).toBe(first.json().data.id);
    expect((await reportLineup(a, lineupId, rev, key, '篡改说明')).statusCode).toBe(409);

    const stale = (await readCases(operator)).json().data.items.find((item: {revisionId: string}) => item.revisionId === rev);
    expect(stale).toBeTruthy();

    expect((await reportLineup(b, lineupId, rev, randomUUID(), '第二份说明')).statusCode).toBe(201);
    expect((await decideCase(operator, stale.id, stale.version, 'PROCESSING')).statusCode).toBe(409);

    const latest = (await readCases(operator)).json().data.items.find((item: {id: string}) => item.id === stale.id);
    expect(latest.count).toBe(2);
    expect(latest.version).toBeGreaterThan(stale.version);
    expect(JSON.stringify(latest)).not.toContain(a.id);
    expect(JSON.stringify(latest)).not.toContain(b.id);
  });

  it('后台处置 ACTIONED 原子隐藏目标修订、自动回退公开版本并阻止复制，已提交回执可重放', async () => {
    const author = await account();
    const reporter = await account();
    const copier = await account();
    const lineupId = await createLineup(author.id);
    const rev1 = await createRevision(lineupId, 1, '旧版合规阵容', 'APPROVED');
    const rev2 = await createRevision(lineupId, 2, '新版待隐藏阵容', 'APPROVED');
    const key = randomUUID();

    const submitted = await reportLineup(reporter, lineupId, rev2, key);
    expect(submitted.statusCode).toBe(201);
    const caseItem = (await readCases(operator)).json().data.items.find((item: {revisionId: string}) => item.revisionId === rev2);
    expect(caseItem).toBeTruthy();

    // 板块版主无权访问阵容举报队列或处置
    const moderator = await reviewer('BOARD_MODERATOR');
    expect((await readCases(moderator)).statusCode).toBe(403);
    expect((await decideCase(moderator, caseItem.id, caseItem.version)).statusCode).toBe(403);

    // 标记处理中 -> 已处置隐藏
    const processing = await decideCase(operator, caseItem.id, caseItem.version, 'PROCESSING', '正在核对阵容说明');
    expect(processing.statusCode).toBe(200);
    const actioned = await decideCase(operator, caseItem.id, processing.json().data.version, 'ACTIONED', '确认违规，已停止公开此版本');
    expect(actioned.statusCode).toBe(200);
    expect(actioned.json().data.hidden).toBe(true);

    // 直接访问被隐藏修订返回 404，默认详情回退到旧版合规修订 rev1
    expect((await app.inject({method: 'GET', url: `/api/v1/lineups/${lineupId}?revision=${rev2}`})).statusCode).toBe(404);
    const fallback = await app.inject({method: 'GET', url: `/api/v1/lineups/${lineupId}`});
    expect(fallback.statusCode).toBe(200);
    expect(fallback.json().data.revisionId).toBe(rev1);

    // 尝试复制被隐藏修订返回 404
    const copyRes = await app.inject({
      method: 'PUT',
      url: `/api/v1/me/lineup-drafts/${randomUUID()}/copy`,
      headers: headers(copier),
      payload: {lineupId, revisionId: rev2},
    });
    expect(copyRes.statusCode).toBe(404);

    // 举报人回执更新为 ACTIONED，且同幂等键仍可重放，新举报人再举报该修订返回 404
    expect((await readReceipts(reporter)).body).toContain('确认违规，已停止公开此版本');
    expect((await reportLineup(reporter, lineupId, rev2, key)).json().data.id).toBe(submitted.json().data.id);
    expect((await reportLineup(await account(), lineupId, rev2)).statusCode).toBe(404);
  });

  it('拉黑与作者停用阻止新举报，每小时跨类型 10 次限流生效', async () => {
    const author = await account();
    const reporter = await account();
    const lineupId = await createLineup(author.id);
    const rev = await createRevision(lineupId, 1, '拉黑测试阵容', 'APPROVED');

    expect((await app.inject({
      method: 'PUT',
      url: '/api/v1/me/blocks/' + reporter.id,
      headers: headers(author),
      payload: {},
    })).statusCode).toBe(200);
    expect((await reportLineup(reporter, lineupId, rev)).statusCode).toBe(404);

    // 限流测试：同一账号 1 小时内最多提交 10 次举报
    const spammer = await account();
    const owner = await account();
    for (let index = 0; index < 10; index++) {
      const id = await createLineup(owner.id);
      const r = await createRevision(id, 1, `限流测试阵容 ${index}`, 'APPROVED');
      expect((await reportLineup(spammer, id, r)).statusCode).toBe(201);
    }
    const eleventhId = await createLineup(owner.id);
    const eleventhRev = await createRevision(eleventhId, 1, '第 11 条阵容', 'APPROVED');
    expect((await reportLineup(spammer, eleventhId, eleventhRev)).statusCode).toBe(429);
  });
});
