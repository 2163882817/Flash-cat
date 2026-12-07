import {expect, test} from '@playwright/test';

const USER_ID = '11111111-1111-4111-8111-111111111111';
const SANCTION_ID = '22222222-2222-4222-8222-222222222222';
const TIMESTAMP = '2026-12-07T12:00:00.000Z';

test.describe('S8-1d 后台用户管理与处置', () => {
  test('运营后台：查看掩码邮箱、施加禁言并解除处置', async ({page}) => {
    await page.route('**/api/admin/v1/**', route => {
      const url = route.request().url();
      const method = route.request().method();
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
        return route.fulfill({json: {data: {capturedAt: TIMESTAMP, counts: {postReports: 0}}}});
      }
      if (url.includes(`/users/${USER_ID}/sanctions/${SANCTION_ID}/lift`) && method === 'POST') {
        return route.fulfill({
          json: {
            data: {
              id: USER_ID,
              nickname: '活跃玩家小明',
              status: 'ACTIVE',
              maskedEmail: 'xi***@example.com',
              createdAt: TIMESTAMP,
              sanctions: [
                {
                  id: SANCTION_ID,
                  kind: 'MUTE',
                  permanent: false,
                  active: false,
                  expiresAt: '2026-12-08T12:00:00.000Z',
                  reason: '刷屏禁言24小时',
                  createdAt: TIMESTAMP,
                  liftedAt: '2026-12-07T13:00:00.000Z',
                  liftReason: '核实后提前解除',
                },
              ],
            },
          },
        });
      }
      if (url.includes(`/users/${USER_ID}/sanctions`) && method === 'POST') {
        return route.fulfill({
          json: {
            data: {
              id: USER_ID,
              nickname: '活跃玩家小明',
              status: 'ACTIVE',
              maskedEmail: 'xi***@example.com',
              createdAt: TIMESTAMP,
              sanctions: [
                {
                  id: SANCTION_ID,
                  kind: 'MUTE',
                  permanent: false,
                  active: true,
                  expiresAt: '2026-12-08T12:00:00.000Z',
                  reason: '刷屏禁言24小时',
                  createdAt: TIMESTAMP,
                  liftedAt: null,
                  liftReason: null,
                },
              ],
            },
          },
        });
      }
      if (url.includes('/users')) {
        return route.fulfill({
          json: {
            data: {
              items: [
                {
                  id: USER_ID,
                  nickname: '活跃玩家小明',
                  status: 'ACTIVE',
                  maskedEmail: 'xi***@example.com',
                  createdAt: TIMESTAMP,
                  sanctions: [],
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

    const panel = page.locator('.user-management');
    await expect(panel.getByRole('heading', {name: '用户管理'})).toBeVisible();
    await expect(panel.getByText('活跃玩家小明')).toBeVisible();
    await expect(panel.getByText('xi***@example.com')).toBeVisible();

    // 施加禁言处置
    await panel.getByRole('button', {name: '施加处置…'}).click();
    const applyGroup = panel.getByRole('group', {name: '施加用户处置确认'});
    await applyGroup.getByLabel('处置类型').selectOption('MUTE');
    await applyGroup.getByLabel(/处置理由/).fill('刷屏禁言24小时');
    await applyGroup.getByRole('button', {name: '确认施加处置'}).click();
    await expect(panel.getByText('已对 活跃玩家小明 施加禁言处置并记录审计。')).toBeVisible();

    // 解除处置
    await panel.getByRole('button', {name: '解除处置…'}).click();
    const liftGroup = panel.getByRole('group', {name: '解除用户处置确认'});
    await liftGroup.getByLabel(/解除理由/).fill('核实后提前解除');
    await liftGroup.getByRole('button', {name: '确认解除处置'}).click();
    await expect(panel.getByText('已解除 活跃玩家小明 的禁言处置并记录审计。')).toBeVisible();

    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await page.setViewportSize({width: 375, height: 812});
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  });
});
