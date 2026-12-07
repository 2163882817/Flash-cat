import { afterEach, describe, expect, it, vi } from 'vitest';

const timestamp = '2026-12-07T12:00:00.000Z';

const sampleMetrics = {
  capturedAt: timestamp,
  database: { ok: true, latencyMs: 3 },
  queues: {
    pendingPostReviews: 2,
    pendingCommentReviews: 1,
    pendingProfileReviews: 0,
    pendingLineupReviews: 1,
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
    newPosts: 10,
    publishedPosts: 8,
    newComments: 25,
    newLineupRevisions: 4,
    newUsers: 6,
  },
  erasure: {
    pendingRequests: 1,
    dueRequests: 0,
    ledgerEntries: 3,
    lastReplayedAt: timestamp,
  },
  alerts: {
    level: 'healthy',
    items: [],
  },
};

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.resetModules();
});

describe('admin health metrics client', () => {
  it('requests metrics/health with X-Expected-Admin and decodes payload', async () => {
    const fetcher = vi.fn().mockResolvedValueOnce(new Response(JSON.stringify({ data: sampleMetrics })));
    vi.stubGlobal('fetch', fetcher);

    const client = await import('./admin-client');
    const result = await client.readAdminHealthMetrics('ops_admin');

    expect(result.database.ok).toBe(true);
    expect(result.supply24h.newPosts).toBe(10);
    expect(fetcher).toHaveBeenCalledWith(
      '/api/admin/v1/metrics/health',
      expect.objectContaining({
        credentials: 'include',
        cache: 'no-store',
        headers: { 'X-Expected-Admin': 'ops_admin' },
      }),
    );
  });
});
