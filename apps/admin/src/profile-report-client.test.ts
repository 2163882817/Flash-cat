import {afterEach, describe, expect, it, vi} from 'vitest';

const id = '11111111-1111-4111-8111-111111111111';
const targetUserId = '22222222-2222-4222-8222-222222222222';
const publicationId = '33333333-3333-4333-8333-333333333333';
const timestamp = '2026-12-07T12:00:00.000Z';
const caseItem = {
  id,
  targetUserId,
  publicationId,
  version: 1,
  status: 'SUBMITTED',
  result: null,
  createdAt: timestamp,
  updatedAt: timestamp,
  nickname: '违规昵称',
  bio: '违规简介',
  hidden: false,
  count: 1,
  submissions: [{reason: 'FRAUD', details: '冒充官方', evidence: ''}],
  history: [],
};

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.resetModules();
});

describe('admin profile report client', () => {
  it('reads and decides profile report cases', async () => {
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({data: {items: [caseItem], hasMore: false, nextCursor: null}})))
      .mockResolvedValueOnce(new Response(JSON.stringify({data: {enabled: true, csrfToken: 'admin-csrf'}})))
      .mockResolvedValueOnce(new Response(JSON.stringify({
        data: {
          ...caseItem,
          version: 2,
          status: 'ACTIONED',
          result: '确认违规，已下线公开主页快照',
          hidden: true,
          history: [{fromState: 'SUBMITTED', toState: 'ACTIONED', result: '确认违规，已下线公开主页快照', createdAt: timestamp}],
        },
      })));
    vi.stubGlobal('fetch', fetcher);
    const client = await import('./admin-client');
    expect((await client.readProfileReportCases('SUBMITTED', 'ops_admin')).items[0]?.id).toBe(id);
    const updated = await client.decideProfileReportCase(
      id,
      {expectedVersion: 1, status: 'ACTIONED', result: '确认违规，已下线公开主页快照'},
      'ops_admin',
    );
    expect(updated.hidden).toBe(true);
    expect(updated.status).toBe('ACTIONED');
  });
});
