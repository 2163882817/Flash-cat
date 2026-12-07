import { describe, expect, it } from 'vitest';
import {
  ADMIN_HEALTH_THRESHOLDS,
  decodeAdminHealthMetrics,
  evaluateAdminHealthAlerts,
} from '../src/index.ts';

const baseMetrics = {
  capturedAt: '2026-12-07T12:00:00.000Z',
  database: { ok: true, latencyMs: 4 },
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
    newPosts: 3,
    publishedPosts: 2,
    newComments: 5,
    newLineupRevisions: 1,
    newUsers: 4,
  },
  erasure: {
    pendingRequests: 1,
    dueRequests: 0,
    ledgerEntries: 2,
    lastReplayedAt: '2026-12-07T11:30:00.000Z',
  },
};

describe('admin health metrics contracts', () => {
  it('evaluates healthy, warning, and critical alert levels', () => {
    const healthy = evaluateAdminHealthAlerts(baseMetrics);
    expect(healthy).toEqual({ level: 'healthy', items: [] });

    const warning = evaluateAdminHealthAlerts({
      queues: { ...baseMetrics.queues, pendingPostReviews: ADMIN_HEALTH_THRESHOLDS.pendingReviewsWarning },
      failures: baseMetrics.failures,
      erasure: { dueRequests: 0 },
    });
    expect(warning.level).toBe('warning');
    expect(warning.items.map(item => item.code)).toEqual(['PENDING_REVIEWS_HIGH']);

    const critical = evaluateAdminHealthAlerts({
      queues: baseMetrics.queues,
      failures: { ...baseMetrics.failures, searchFailures: ADMIN_HEALTH_THRESHOLDS.taskFailuresCritical },
      erasure: { dueRequests: ADMIN_HEALTH_THRESHOLDS.dueDeletionsWarning },
    });
    expect(critical.level).toBe('critical');
    expect(critical.items.map(item => item.code)).toEqual(['TASK_FAILURES_NONZERO', 'DUE_DELETIONS_BACKLOG']);
  });

  it('decodes valid payloads and rejects negative or malformed fields', () => {
    const decoded = decodeAdminHealthMetrics({
      ...baseMetrics,
      alerts: evaluateAdminHealthAlerts(baseMetrics),
    });
    expect(decoded.database.latencyMs).toBe(4);
    expect(decoded.erasure.lastReplayedAt).toBe('2026-12-07T11:30:00.000Z');

    expect(() =>
      decodeAdminHealthMetrics({
        ...baseMetrics,
        queues: { ...baseMetrics.queues, pendingPostReviews: -1 },
        alerts: { level: 'healthy', items: [] },
      }),
    ).toThrow();
    expect(() =>
      decodeAdminHealthMetrics({
        ...baseMetrics,
        erasure: { ...baseMetrics.erasure, lastReplayedAt: 'not-a-timestamp' },
        alerts: { level: 'healthy', items: [] },
      }),
    ).toThrow();
  });
});
