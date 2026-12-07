import {afterEach, describe, expect, it, vi} from 'vitest';

const id = '11111111-1111-4111-8111-111111111111';
const lineupId = '22222222-2222-4222-8222-222222222222';
const revisionId = '33333333-3333-4333-8333-333333333333';
const timestamp = '2026-12-07T10:00:00.000Z';
const caseItem = {
  id,
  lineupId,
  revisionId,
  revision: 1,
  version: 1,
  status: 'SUBMITTED',
  result: null,
  createdAt: timestamp,
  updatedAt: timestamp,
  title: '公开测试阵容',
  gameplayId: 'synthetic-mode',
  gameVersion: '1.0',
  hidden: false,
  count: 1,
  submissions: [{reason: 'SPAM', details: '说明', evidence: '证据'}],
  history: [],
};

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.resetModules();
});

describe('admin lineup report client', () => {
  it('reads and decides lineup report cases', async () => {
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({data: {items: [caseItem], hasMore: false, nextCursor: null}})))
      .mockResolvedValueOnce(new Response(JSON.stringify({data: {enabled: true, csrfToken: 'admin-csrf'}})))
      .mockResolvedValueOnce(new Response(JSON.stringify({
        data: {
          ...caseItem,
          version: 2,
          status: 'ACTIONED',
          result: '已停止公开目标阵容修订',
          hidden: true,
          history: [{fromState: 'SUBMITTED', toState: 'ACTIONED', result: '已停止公开目标阵容修订', createdAt: timestamp}],
        },
      })));
    vi.stubGlobal('fetch', fetcher);
    const client = await import('./admin-client');
    const page = await client.readLineupReportCases('SUBMITTED', 'ops_admin');
    expect(page.items[0]?.id).toBe(id);
    const updated = await client.decideLineupReportCase(
      id,
      {expectedVersion: 1, status: 'ACTIONED', result: '已停止公开目标阵容修订'},
      'ops_admin',
    );
    expect(updated.hidden).toBe(true);
    expect(updated.status).toBe('ACTIONED');
  });
});
