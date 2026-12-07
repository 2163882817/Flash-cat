import { expect, test } from '@playwright/test';

const TIMESTAMP_INITIAL = '2026-12-07T12:00:00.000Z';
const TIMESTAMP_REFRESHED = '2026-12-07T12:05:00.000Z';

test.describe('S9-1 后台数据与健康监控面板', () => {
  test('运营管理员查看系统健康、告警阈值提示并一键刷新指标', async ({ page }) => {
    let callCount = 0;

    await page.route('**/api/admin/v1/**', route => {
      const url = route.request().url();
      if (url.includes('/auth/config')) {
        return route.fulfill({ json: { data: { enabled: true, csrfToken: 'admin-csrf' } } });
      }
      if (url.includes('/auth/session')) {
        return route.fulfill({
          json: {
            data: {
              authenticated: true,
              identity: {
                loginName: 'ops_admin',
                roles: [{ code: 'OPERATOR', scope: 'GLOBAL', boardId: null, boardName: null }],
                expiresAt: '2026-12-07T20:00:00.000Z',
                freshPasswordUntil: '2026-12-07T19:00:00.000Z',
              },
            },
          },
        });
      }
      if (url.includes('/workbench')) {
        return route.fulfill({ json: { data: { capturedAt: TIMESTAMP_INITIAL, counts: { postReviews: 3 } } } });
      }
      if (url.includes('/metrics/health')) {
        callCount += 1;
        if (callCount === 1) {
          return route.fulfill({
            json: {
              data: {
                capturedAt: TIMESTAMP_INITIAL,
                database: { ok: true, latencyMs: 6 },
                queues: {
                  pendingPostReviews: 3,
                  pendingCommentReviews: 2,
                  pendingProfileReviews: 1,
                  pendingLineupReviews: 4,
                  openPostReports: 1,
                  openCommentReports: 0,
                  openLineupReports: 2,
                  openProfileReports: 0,
                  openCommentAppeals: 1,
                  catalogReviews: 0,
                  catalogCorrections: 0,
                },
                failures: {
                  publicationFailures: 2,
                  interactionNotificationFailures: 0,
                  searchFailures: 1,
                },
                supply24h: {
                  newPosts: 18,
                  publishedPosts: 14,
                  newComments: 42,
                  newLineupRevisions: 7,
                  newUsers: 9,
                },
                erasure: {
                  pendingRequests: 2,
                  dueRequests: 1,
                  ledgerEntries: 5,
                  lastReplayedAt: '2026-12-07T10:00:00.000Z',
                },
                alerts: {
                  level: 'warning',
                  items: [
                    {
                      code: 'TASK_FAILURES_NONZERO',
                      severity: 'warning',
                      message: '异步任务存在失败重试超过关注阈值（当前 3，阈值 1）',
                      value: 3,
                      threshold: 1,
                    },
                    {
                      code: 'DUE_DELETIONS_BACKLOG',
                      severity: 'warning',
                      message: '已过冷静期账号待执行注销清理超过关注阈值（当前 1，阈值 1）',
                      value: 1,
                      threshold: 1,
                    },
                  ],
                },
              },
            },
          });
        }
        return route.fulfill({
          json: {
            data: {
              capturedAt: TIMESTAMP_REFRESHED,
              database: { ok: true, latencyMs: 3 },
              queues: {
                pendingPostReviews: 0,
                pendingCommentReviews: 0,
                pendingProfileReviews: 0,
                pendingLineupReviews: 0,
                openPostReports: 0,
                openCommentReports: 0,
                openLineupReports: 0,
                openProfileReports: 0,
                openCommentAppeals: 0,
                catalogReviews: 0,
                catalogCorrections: 0,
              },
              failures: {
                publicationFailures: 0,
                interactionNotificationFailures: 0,
                searchFailures: 0,
              },
              supply24h: {
                newPosts: 21,
                publishedPosts: 17,
                newComments: 49,
                newLineupRevisions: 8,
                newUsers: 11,
              },
              erasure: {
                pendingRequests: 1,
                dueRequests: 0,
                ledgerEntries: 6,
                lastReplayedAt: TIMESTAMP_REFRESHED,
              },
              alerts: {
                level: 'healthy',
                items: [],
              },
            },
          },
        });
      }
      if (url.includes('/recommendation')) {
        return route.fulfill({
          json: { data: { version: 1, featuredPostIds: [], weights: { recency: 1, helpful: 1, likes: 1 }, history: [] } },
        });
      }
      return route.fulfill({ json: { data: { items: [], hasMore: false, nextCursor: null } } });
    });

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('http://127.0.0.1:4174/');

    const panel = page.locator('.health-metrics-panel');
    await expect(panel.getByRole('heading', { name: '数据与健康面板' })).toBeVisible();
    await expect(panel.getByText('存在关注告警')).toBeVisible();
    await expect(panel.getByText('异步任务存在失败重试超过关注阈值（当前 3，阈值 1）')).toBeVisible();
    await expect(panel.getByText('已过冷静期账号待执行注销清理超过关注阈值（当前 1，阈值 1）')).toBeVisible();
    await expect(panel.getByText('正常（6 ms）', { exact: true })).toBeVisible();
    await expect(panel.getByText('18', { exact: true })).toBeVisible();

    await panel.getByRole('button', { name: '刷新指标' }).click();
    await expect(panel.getByText('系统健康', { exact: true })).toBeVisible();
    await expect(panel.getByText('核心审核队列、异步任务与账号注销清理任务均在正常阈值范围内。')).toBeVisible();
    await expect(panel.getByText('正常（3 ms）', { exact: true })).toBeVisible();
    await expect(panel.getByText('21', { exact: true })).toBeVisible();
    expect(callCount).toBe(2);

    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  });
});
