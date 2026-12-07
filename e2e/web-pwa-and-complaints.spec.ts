import {expect, test} from '@playwright/test';

test.describe('S8-4 & S8-5 PWA 离线提示与投诉隐私联系入口', () => {
  test('客户端：校验 manifest、关于页投诉与隐私入口、以及断网离线提示与恢复', async ({context, page}) => {
    await page.route('**/api/v1/**', route =>
      route.fulfill({json: {data: {items: [], hasMore: false, nextCursor: null}}}),
    );

    // 1. 校验 manifest.webmanifest 合法可读
    const manifestRes = await page.request.get('http://127.0.0.1:4173/manifest.webmanifest');
    expect(manifestRes.status()).toBe(200);
    const manifest = await manifestRes.json();
    expect(manifest.name).toBe('噜咪营地');
    expect(manifest.display).toBe('standalone');

    // 2. 打开 /about 核对投诉联系入口、服务时段说明与隐私快捷入口
    await page.setViewportSize({width: 1440, height: 900});
    await page.goto('http://127.0.0.1:4173/about');
    await expect(page.getByRole('heading', {name: '举报、投诉与隐私联系'})).toBeVisible();
    await expect(page.getByRole('link', {name: '我的举报回执'})).toBeVisible();
    await expect(page.getByRole('link', {name: '个人数据副本导出'})).toBeVisible();
    await expect(page.getByRole('link', {name: '账号注销与撤回'})).toBeVisible();

    // 3. 模拟浏览器断网，验证离线提示条出现；恢复网络后自动消失
    await context.setOffline(true);
    await expect(page.getByText('当前处于离线状态，已编辑的本机草稿会保存在当前设备，恢复网络后可继续提交。')).toBeVisible();
    await context.setOffline(false);
    await expect(page.getByText('当前处于离线状态，已编辑的本机草稿会保存在当前设备，恢复网络后可继续提交。')).toBeHidden();

    // 4. 校验桌面端与窄屏无横向溢出
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await page.setViewportSize({width: 375, height: 812});
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  });
});
