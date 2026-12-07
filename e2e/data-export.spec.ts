import {expect, test} from '@playwright/test';

const USER_ID = '11111111-1111-4111-8111-111111111111';
const EXPORT_ID = '22222222-2222-4222-8222-222222222222';

test.describe('S8-2 & S8-3 账号注销说明与个人数据副本导出', () => {
  test('客户端：从注销页进入数据导出页并生成24小时有效副本', async ({page}) => {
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
      if (url.includes('/me/data-exports') && method === 'POST') {
        return route.fulfill({
          status: 201,
          json: {
            data: {
              id: EXPORT_ID,
              status: 'READY',
              createdAt: '2026-12-07T12:00:00.000Z',
              expiresAt: '2026-12-08T12:00:00.000Z',
              downloadedAt: null,
            },
          },
        });
      }
      if (url.includes('/me/data-exports')) {
        return route.fulfill({json: {data: {items: []}}});
      }
      return route.fulfill({json: {data: {items: [], hasMore: false, nextCursor: null}}});
    });

    await page.setViewportSize({width: 1440, height: 900});
    await page.goto('http://127.0.0.1:4173/settings/deletion');
    await expect(page.getByText('超过 7 天撤回窗口后，系统将执行最终清理')).toBeVisible();
    await page.getByRole('link', {name: '导出个人数据副本'}).click();

    await expect(page).toHaveURL(/\/settings\/export/);
    await expect(page.getByRole('heading', {name: '个人数据副本导出'})).toBeVisible();
    await page.getByRole('button', {name: '生成个人数据副本'}).click();

    await expect(page.getByText('个人数据副本已生成，请在 24 小时内下载保存。')).toBeVisible();
    await expect(page.getByRole('button', {name: '下载 JSON 副本'})).toBeVisible();

    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await page.setViewportSize({width: 375, height: 812});
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  });
});
