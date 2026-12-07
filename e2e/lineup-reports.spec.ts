import {expect, test} from '@playwright/test';

const USER_ID = '11111111-1111-4111-8111-111111111111';
const LINEUP_ID = '22222222-2222-4222-8222-222222222222';
const REV_ID = '33333333-3333-4333-8333-333333333333';
const RECEIPT_ID = '44444444-4444-4444-8444-444444444444';
const CASE_ID = '55555555-5555-4555-8555-555555555555';

test.describe('S8-1b 公开阵容举报与处理回执', () => {
  test('客户端：公开阵容详情进入举报、提交并查看本人回执（含桌面/窄屏无溢出检查）', async ({page}) => {
    // 1. 统一拦截并模拟社区端 API，避免未启动真实后端时出现代理报错或路由优先级覆盖
    await page.route('**/api/v1/**', route => {
      const url = route.request().url();
      const method = route.request().method();
      if (url.includes('/auth/config')) {
        return route.fulfill({json: {data: {enabled: true, channel: 'smtp', csrfToken: 'csrf-test'}}});
      }
      if (url.includes('/auth/session')) {
        return route.fulfill({
          json: {
            data: {
              authenticated: true,
              user: {id: USER_ID, nickname: '测试玩家', status: 'ACTIVE', deletionScheduledAt: null},
            },
          },
        });
      }
      if (url.includes(`/lineups/${LINEUP_ID}/interactions`)) {
        return route.fulfill({
          json: {data: {bookmark: {active: false, version: 0}, helpful: {count: 3, marked: false, canMark: true}}},
        });
      }
      if (url.includes(`/lineups/${LINEUP_ID}`)) {
        return route.fulfill({
          json: {
            data: {
              id: LINEUP_ID,
              revisionId: REV_ID,
              currentRevisionId: REV_ID,
              revision: 2,
              title: '火系速推阵容',
              gameplayId: 'synthetic-mode',
              gameVersion: '1.0',
              rulesetVersion: 1,
              publishedAt: '2026-12-07T08:00:00.000Z',
              conditions: {
                season: '',
                stage: '',
                investment: 'LOW',
                investmentNotes: '',
                limitations: '',
                testingNotes: '',
              },
              strategy: '核心思路测试',
              sequence: '',
              slots: [],
              alternatives: [],
              relatedPost: null,
              relatedPostUnavailable: false,
            },
          },
        });
      }
      if (url.includes('/lineup-reports') && method === 'POST') {
        return route.fulfill({
          status: 201,
          json: {
            data: {
              id: RECEIPT_ID,
              lineupId: LINEUP_ID,
              revisionId: REV_ID,
              revision: 2,
              reason: 'MISINFORMATION',
              details: '数值说明错误',
              evidence: '截图链接说明',
              status: 'SUBMITTED',
              result: null,
              createdAt: '2026-12-07T09:00:00.000Z',
              updatedAt: '2026-12-07T09:00:00.000Z',
            },
          },
        });
      }
      if (url.includes('/me/lineup-reports')) {
        return route.fulfill({
          json: {
            data: {
              items: [
                {
                  id: RECEIPT_ID,
                  lineupId: LINEUP_ID,
                  revisionId: REV_ID,
                  revision: 2,
                  reason: 'MISINFORMATION',
                  details: '数值说明错误',
                  evidence: '截图链接说明',
                  status: 'ACTIONED',
                  result: '确认违规，已停止公开目标阵容修订。',
                  createdAt: '2026-12-07T09:00:00.000Z',
                  updatedAt: '2026-12-07T10:00:00.000Z',
                },
              ],
              hasMore: false,
              nextCursor: null,
            },
          },
        });
      }
      return route.fulfill({json: {data: {items: [], hasMore: false, nextCursor: null}}});
    });

    // 2. 打开公开阵容详情并点击「举报此版本」
    await page.setViewportSize({width: 1440, height: 900});
    await page.goto(`http://127.0.0.1:4173/lineups/${LINEUP_ID}`);
    await expect(page.getByRole('heading', {name: '火系速推阵容'})).toBeVisible();
    await page.getByRole('link', {name: '举报此版本'}).click();

    // 3. 核对举报页并填写提交
    await expect(page).toHaveURL(new RegExp(`/lineups/${LINEUP_ID}/report\\?revision=${REV_ID}`));
    await expect(page.getByRole('heading', {name: '举报这条公开阵容'})).toBeVisible();
    await expect(page.getByText('火系速推阵容')).toBeVisible();

    await page.getByLabel('举报原因').selectOption('MISINFORMATION');
    await page.getByLabel(/补充说明/).fill('数值说明错误');
    await page.getByLabel(/文字证据/).fill('截图链接说明');
    await page.getByRole('button', {name: '提交举报'}).click();

    await expect(page.getByRole('heading', {name: '举报已提交'})).toBeVisible();
    await expect(page.getByText(RECEIPT_ID)).toBeVisible();

    // 4. 跳转到「我的举报 → 阵容举报」查看回执
    await page.getByRole('link', {name: '查看我的阵容举报'}).click();
    await expect(page).toHaveURL(/\/me\/reports\?kind=lineup/);
    await expect(page.getByRole('link', {name: '阵容举报'})).toHaveAttribute('aria-current', 'page');
    await expect(page.getByText('确认违规，已停止公开目标阵容修订。')).toBeVisible();

    // 5. 校验桌面端 1440px 与窄屏 375px 无横向溢出
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await page.setViewportSize({width: 375, height: 812});
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  });

  test('运营后台：工作台显示待处理计数并在队列中处置隐藏目标阵容修订', async ({page}) => {
    // 1. 拦截并模拟管理后台 API
    await page.route('**/api/admin/v1/**', route => {
      const url = route.request().url();
      if (url.includes('/auth/config')) {
        return route.fulfill({json: {data: {enabled: true, csrfToken: 'admin-csrf'}}});
      }
      if (url.includes('/auth/session')) {
        return route.fulfill({
          json: {
            data: {
              authenticated: true,
              identity: {
                loginName: 'ops_admin',
                roles: [{code: 'OPERATOR', scope: 'GLOBAL', boardId: null, boardName: null}],
                expiresAt: '2026-12-07T20:00:00.000Z',
                freshPasswordUntil: '2026-12-07T19:00:00.000Z',
              },
            },
          },
        });
      }
      if (url.includes('/workbench')) {
        return route.fulfill({
          json: {
            data: {
              capturedAt: '2026-12-07T10:00:00.000Z',
              counts: {
                postReviews: 0,
                commentReviews: 0,
                profileReviews: 0,
                lineupReviews: 0,
                postReports: 0,
                commentReports: 0,
                lineupReports: 2,
                commentAppeals: 0,
                endedEvents: 0,
                publicationFailures: 0,
                interactionNotificationFailures: 0,
                searchFailures: 0,
              },
            },
          },
        });
      }
      if (url.includes(`/lineup-report-cases/${CASE_ID}/decide`) && route.request().method() === 'POST') {
        return route.fulfill({
          json: {
            data: {
              id: CASE_ID,
              lineupId: LINEUP_ID,
              revisionId: REV_ID,
              revision: 2,
              version: 2,
              status: 'ACTIONED',
              result: '确认违规，已停止公开目标阵容修订。',
              createdAt: '2026-12-07T09:00:00.000Z',
              updatedAt: '2026-12-07T10:00:00.000Z',
              title: '火系速推阵容',
              gameplayId: 'synthetic-mode',
              gameVersion: '1.0',
              hidden: true,
              count: 1,
              submissions: [{reason: 'MISINFORMATION', details: '数值说明错误', evidence: '截图链接说明'}],
              history: [
                {
                  fromState: 'SUBMITTED',
                  toState: 'ACTIONED',
                  result: '确认违规，已停止公开目标阵容修订。',
                  createdAt: '2026-12-07T10:00:00.000Z',
                },
              ],
            },
          },
        });
      }
      if (url.includes('/lineup-report-cases')) {
        return route.fulfill({
          json: {
            data: {
              items: [
                {
                  id: CASE_ID,
                  lineupId: LINEUP_ID,
                  revisionId: REV_ID,
                  revision: 2,
                  version: 1,
                  status: 'SUBMITTED',
                  result: null,
                  createdAt: '2026-12-07T09:00:00.000Z',
                  updatedAt: '2026-12-07T09:00:00.000Z',
                  title: '火系速推阵容',
                  gameplayId: 'synthetic-mode',
                  gameVersion: '1.0',
                  hidden: false,
                  count: 1,
                  submissions: [{reason: 'MISINFORMATION', details: '数值说明错误', evidence: '截图链接说明'}],
                  history: [],
                },
              ],
              hasMore: false,
              nextCursor: null,
            },
          },
        });
      }
      if (url.includes('/recommendation')) {
        return route.fulfill({
          json: {data: {version: 1, featuredPostIds: [], weights: {recency: 1, helpful: 1, likes: 1}, history: []}},
        });
      }
      return route.fulfill({json: {data: {items: [], hasMore: false, nextCursor: null}}});
    });

    // 2. 打开管理后台，核对工作台计数
    await page.setViewportSize({width: 1440, height: 900});
    await page.goto('http://127.0.0.1:4174/');
    await expect(page.getByRole('link', {name: /阵容举报待处理\s*2/})).toBeVisible();

    // 3. 在阵容举报处理队列中处置案件
    const panel = page.locator('.lineup-report-cases');
    await expect(panel.getByText('火系速推阵容')).toBeVisible();
    await panel.getByRole('button', {name: '处理举报…'}).click();

    const confirm = panel.getByRole('group', {name: '阵容举报处理确认'});
    await confirm.getByLabel('处理方式').selectOption('ACTIONED');
    await confirm.getByLabel('给举报人的处理结果').fill('确认违规，已停止公开目标阵容修订。');
    await confirm.getByRole('button', {name: '确认处理举报'}).click();

    await expect(panel.getByText('目标阵容修订已停止公开，回执与审计已一并更新。')).toBeVisible();

    // 4. 校验桌面端 1440px 与窄屏 375px 无横向溢出
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await page.setViewportSize({width: 375, height: 812});
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  });
});
