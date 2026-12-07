import {expect, test} from '@playwright/test';

const USER_ID = '11111111-1111-4111-8111-111111111111';
const TARGET_USER_ID = '66666666-6666-4666-8666-666666666666';
const PUB_ID = '77777777-7777-4777-8777-777777777777';
const RECEIPT_ID = '88888888-8888-4888-8888-888888888888';
const CASE_ID = '99999999-9999-4999-8999-999999999999';

test.describe('S8-1c 用户主页举报与处理回执', () => {
  test('客户端：公开玩家主页进入举报、提交并查看本人主页举报回执', async ({page}) => {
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
      if (url.includes(`/users/${TARGET_USER_ID}`)) {
        return route.fulfill({
          json: {
            data: {
              userId: TARGET_USER_ID,
              nickname: '疑似冒充官方',
              avatarMediaId: null,
              bio: '私下交易引流说明',
              interestIds: [],
            },
          },
        });
      }
      if (url.includes('/profile-reports') && method === 'POST') {
        return route.fulfill({
          status: 201,
          json: {
            data: {
              id: RECEIPT_ID,
              targetUserId: TARGET_USER_ID,
              reason: 'FRAUD',
              details: '冒充官方诱导私下交易',
              evidence: '简介截图说明',
              status: 'SUBMITTED',
              result: null,
              createdAt: '2026-12-07T12:00:00.000Z',
              updatedAt: '2026-12-07T12:00:00.000Z',
            },
          },
        });
      }
      if (url.includes('/me/profile-reports')) {
        return route.fulfill({
          json: {
            data: {
              items: [
                {
                  id: RECEIPT_ID,
                  targetUserId: TARGET_USER_ID,
                  reason: 'FRAUD',
                  details: '冒充官方诱导私下交易',
                  evidence: '简介截图说明',
                  status: 'ACTIONED',
                  result: '确认违规，已下线目标公开主页快照。',
                  createdAt: '2026-12-07T12:00:00.000Z',
                  updatedAt: '2026-12-07T12:30:00.000Z',
                },
              ],
              hasMore: false,
              nextCursor: null,
            },
          },
        });
      }
      if (url.includes('/me/blocks/')) {
        return route.fulfill({json: {data: {blocked: false}}});
      }
      if (url.includes('/me/follows/')) {
        return route.fulfill({json: {data: {following: false}}});
      }
      return route.fulfill({json: {data: {items: [], hasMore: false, nextCursor: null}}});
    });

    await page.setViewportSize({width: 1440, height: 900});
    await page.goto(`http://127.0.0.1:4173/users/${TARGET_USER_ID}`);
    await expect(page.getByText('疑似冒充官方')).toBeVisible();
    await page.getByRole('link', {name: '举报该主页'}).click();

    await expect(page).toHaveURL(new RegExp(`/users/${TARGET_USER_ID}/report`));
    await expect(page.getByRole('heading', {name: '举报该玩家主页'})).toBeVisible();

    await page.getByLabel('举报原因').selectOption('FRAUD');
    await page.getByLabel(/补充说明/).fill('冒充官方诱导私下交易');
    await page.getByLabel(/文字证据/).fill('简介截图说明');
    await page.getByRole('button', {name: '提交举报'}).click();

    await expect(page.getByRole('heading', {name: '举报已提交'})).toBeVisible();
    await expect(page.getByText(RECEIPT_ID)).toBeVisible();

    await page.getByRole('link', {name: '查看我的主页举报'}).click();
    await expect(page).toHaveURL(/\/me\/reports\?kind=profile/);
    await expect(page.getByRole('link', {name: '主页举报'})).toHaveAttribute('aria-current', 'page');
    await expect(page.getByText('确认违规，已下线目标公开主页快照。')).toBeVisible();

    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await page.setViewportSize({width: 375, height: 812});
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  });

  test('运营后台：工作台显示用户主页举报待处理并在队列中下线公开快照', async ({page}) => {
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
              capturedAt: '2026-12-07T12:00:00.000Z',
              counts: {
                postReviews: 0,
                commentReviews: 0,
                profileReviews: 0,
                lineupReviews: 0,
                postReports: 0,
                commentReports: 0,
                lineupReports: 0,
                profileReports: 3,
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
      if (url.includes(`/profile-report-cases/${CASE_ID}/decide`) && route.request().method() === 'POST') {
        return route.fulfill({
          json: {
            data: {
              id: CASE_ID,
              targetUserId: TARGET_USER_ID,
              publicationId: PUB_ID,
              version: 2,
              status: 'ACTIONED',
              result: '确认违规，已下线目标公开主页快照。',
              createdAt: '2026-12-07T12:00:00.000Z',
              updatedAt: '2026-12-07T12:30:00.000Z',
              nickname: '疑似冒充官方',
              bio: '私下交易引流说明',
              hidden: true,
              count: 1,
              submissions: [{reason: 'FRAUD', details: '冒充官方诱导私下交易', evidence: '简介截图说明'}],
              history: [
                {
                  fromState: 'SUBMITTED',
                  toState: 'ACTIONED',
                  result: '确认违规，已下线目标公开主页快照。',
                  createdAt: '2026-12-07T12:30:00.000Z',
                },
              ],
            },
          },
        });
      }
      if (url.includes('/profile-report-cases')) {
        return route.fulfill({
          json: {
            data: {
              items: [
                {
                  id: CASE_ID,
                  targetUserId: TARGET_USER_ID,
                  publicationId: PUB_ID,
                  version: 1,
                  status: 'SUBMITTED',
                  result: null,
                  createdAt: '2026-12-07T12:00:00.000Z',
                  updatedAt: '2026-12-07T12:00:00.000Z',
                  nickname: '疑似冒充官方',
                  bio: '私下交易引流说明',
                  hidden: false,
                  count: 1,
                  submissions: [{reason: 'FRAUD', details: '冒充官方诱导私下交易', evidence: '简介截图说明'}],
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

    await page.setViewportSize({width: 1440, height: 900});
    await page.goto('http://127.0.0.1:4174/');
    await expect(page.getByRole('link', {name: /用户主页举报待处理\s*3/})).toBeVisible();

    const panel = page.locator('.profile-report-cases');
    await expect(panel.getByText('疑似冒充官方')).toBeVisible();
    await panel.getByRole('button', {name: '处理举报…'}).click();

    const confirm = panel.getByRole('group', {name: '主页举报处理确认'});
    await confirm.getByLabel('处理方式').selectOption('ACTIONED');
    await confirm.getByLabel('给举报人的处理结果').fill('确认违规，已下线目标公开主页快照。');
    await confirm.getByRole('button', {name: '确认处理举报'}).click();

    await expect(panel.getByText('目标公开主页快照已下线，回执与审计已一并更新。')).toBeVisible();

    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await page.setViewportSize({width: 375, height: 812});
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  });
});
