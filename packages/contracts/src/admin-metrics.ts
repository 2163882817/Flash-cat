import { ContractValidationError, decodeUtcTimestamp } from './core.ts';
import type { UtcTimestamp } from './core.ts';

export const ADMIN_HEALTH_ALERT_LEVELS = ['healthy', 'warning', 'critical'] as const;
export type AdminHealthAlertLevel = typeof ADMIN_HEALTH_ALERT_LEVELS[number];

export const ADMIN_HEALTH_ALERT_CODES = [
  'PENDING_REVIEWS_HIGH',
  'OPEN_REPORTS_HIGH',
  'TASK_FAILURES_NONZERO',
  'DUE_DELETIONS_BACKLOG',
] as const;
export type AdminHealthAlertCode = typeof ADMIN_HEALTH_ALERT_CODES[number];

export const ADMIN_HEALTH_THRESHOLDS = Object.freeze({
  pendingReviewsWarning: 50,
  pendingReviewsCritical: 200,
  openReportsWarning: 20,
  openReportsCritical: 100,
  taskFailuresWarning: 1,
  taskFailuresCritical: 10,
  dueDeletionsWarning: 1,
  dueDeletionsCritical: 10,
});

export interface AdminHealthAlert {
  code: AdminHealthAlertCode;
  severity: 'warning' | 'critical';
  message: string;
  value: number;
  threshold: number;
}

export interface AdminHealthQueues {
  pendingPostReviews: number;
  pendingCommentReviews: number;
  pendingProfileReviews: number;
  pendingLineupReviews: number;
  openPostReports: number;
  openCommentReports: number;
  openLineupReports: number;
  openProfileReports: number;
  openCommentAppeals: number;
  catalogReviews: number;
  catalogCorrections: number;
}

export interface AdminHealthFailures {
  publicationFailures: number;
  interactionNotificationFailures: number;
  searchFailures: number;
}

export interface AdminHealthSupply24h {
  newPosts: number;
  publishedPosts: number;
  newComments: number;
  newLineupRevisions: number;
  newUsers: number;
}

export interface AdminHealthErasure {
  pendingRequests: number;
  dueRequests: number;
  ledgerEntries: number;
  lastReplayedAt: UtcTimestamp | null;
}

export interface AdminHealthMetrics {
  capturedAt: UtcTimestamp;
  database: {
    ok: boolean;
    latencyMs: number;
  };
  queues: AdminHealthQueues;
  failures: AdminHealthFailures;
  supply24h: AdminHealthSupply24h;
  erasure: AdminHealthErasure;
  alerts: {
    level: AdminHealthAlertLevel;
    items: AdminHealthAlert[];
  };
}

/** Evaluates operational alert thresholds from current queue, failure, and erasure counts. */
export function evaluateAdminHealthAlerts(input: {
  queues: AdminHealthQueues;
  failures: AdminHealthFailures;
  erasure: Pick<AdminHealthErasure, 'dueRequests'>;
}): AdminHealthMetrics['alerts'] {
  const items: AdminHealthAlert[] = [];
  const totalPendingReviews =
    input.queues.pendingPostReviews +
    input.queues.pendingCommentReviews +
    input.queues.pendingProfileReviews +
    input.queues.pendingLineupReviews;
  const totalOpenReports =
    input.queues.openPostReports +
    input.queues.openCommentReports +
    input.queues.openLineupReports +
    input.queues.openProfileReports;
  const totalFailures =
    input.failures.publicationFailures +
    input.failures.interactionNotificationFailures +
    input.failures.searchFailures;

  const check = (
    code: AdminHealthAlertCode,
    label: string,
    value: number,
    warningThreshold: number,
    criticalThreshold: number,
  ) => {
    if (value >= criticalThreshold) {
      items.push({
        code,
        severity: 'critical',
        message: `${label}已达严重告警阈值（当前 ${value}，阈值 ${criticalThreshold}）`,
        value,
        threshold: criticalThreshold,
      });
    } else if (value >= warningThreshold) {
      items.push({
        code,
        severity: 'warning',
        message: `${label}超过关注阈值（当前 ${value}，阈值 ${warningThreshold}）`,
        value,
        threshold: warningThreshold,
      });
    }
  };

  check(
    'PENDING_REVIEWS_HIGH',
    '内容与资料待审积压',
    totalPendingReviews,
    ADMIN_HEALTH_THRESHOLDS.pendingReviewsWarning,
    ADMIN_HEALTH_THRESHOLDS.pendingReviewsCritical,
  );
  check(
    'OPEN_REPORTS_HIGH',
    '未结案举报积压',
    totalOpenReports,
    ADMIN_HEALTH_THRESHOLDS.openReportsWarning,
    ADMIN_HEALTH_THRESHOLDS.openReportsCritical,
  );
  check(
    'TASK_FAILURES_NONZERO',
    '异步任务存在失败重试',
    totalFailures,
    ADMIN_HEALTH_THRESHOLDS.taskFailuresWarning,
    ADMIN_HEALTH_THRESHOLDS.taskFailuresCritical,
  );
  check(
    'DUE_DELETIONS_BACKLOG',
    '已过冷静期账号待执行注销清理',
    input.erasure.dueRequests,
    ADMIN_HEALTH_THRESHOLDS.dueDeletionsWarning,
    ADMIN_HEALTH_THRESHOLDS.dueDeletionsCritical,
  );

  const level: AdminHealthAlertLevel = items.some(item => item.severity === 'critical')
    ? 'critical'
    : items.length > 0
      ? 'warning'
      : 'healthy';

  return { level, items };
}

const invalid = (path: string): never => {
  throw new ContractValidationError(path);
};

const asObject = (value: unknown, path: string): Record<string, unknown> => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return invalid(path);
  return value as Record<string, unknown>;
};

const asCount = (value: unknown, path: string): number => {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) return invalid(path);
  return value;
};

const decodeCounts = <const K extends readonly string[]>(
  value: unknown,
  path: string,
  keys: K,
): Record<K[number], number> => {
  const input = asObject(value, path);
  const out = {} as Record<K[number], number>;
  for (const key of keys) {
    out[key as K[number]] = asCount(input[key], `${path}.${key}`);
  }
  return out;
};

/** Validates and normalizes the admin health metrics payload. */
export function decodeAdminHealthMetrics(value: unknown): AdminHealthMetrics {
  const input = asObject(value, 'admin.metrics.health');
  const capturedAt = decodeUtcTimestamp(input.capturedAt);
  const db = asObject(input.database, 'admin.metrics.health.database');
  if (typeof db.ok !== 'boolean') return invalid('admin.metrics.health.database.ok');
  const latencyMs = asCount(db.latencyMs, 'admin.metrics.health.database.latencyMs');

  const queues = decodeCounts(input.queues, 'admin.metrics.health.queues', [
    'pendingPostReviews',
    'pendingCommentReviews',
    'pendingProfileReviews',
    'pendingLineupReviews',
    'openPostReports',
    'openCommentReports',
    'openLineupReports',
    'openProfileReports',
    'openCommentAppeals',
    'catalogReviews',
    'catalogCorrections',
  ] as const);

  const failures = decodeCounts(input.failures, 'admin.metrics.health.failures', [
    'publicationFailures',
    'interactionNotificationFailures',
    'searchFailures',
  ] as const);

  const supply24h = decodeCounts(input.supply24h, 'admin.metrics.health.supply24h', [
    'newPosts',
    'publishedPosts',
    'newComments',
    'newLineupRevisions',
    'newUsers',
  ] as const);

  const erasureObj = asObject(input.erasure, 'admin.metrics.health.erasure');
  const erasureCounts = decodeCounts(erasureObj, 'admin.metrics.health.erasure', [
    'pendingRequests',
    'dueRequests',
    'ledgerEntries',
  ] as const);
  const lastReplayedAt = erasureObj.lastReplayedAt === null
    ? null
    : decodeUtcTimestamp(erasureObj.lastReplayedAt);
  const erasure: AdminHealthErasure = { ...erasureCounts, lastReplayedAt };

  const alertsObj = asObject(input.alerts, 'admin.metrics.health.alerts');
  if (!ADMIN_HEALTH_ALERT_LEVELS.includes(alertsObj.level as AdminHealthAlertLevel)) {
    return invalid('admin.metrics.health.alerts.level');
  }
  if (!Array.isArray(alertsObj.items)) return invalid('admin.metrics.health.alerts.items');
  const items: AdminHealthAlert[] = alertsObj.items.map((item, idx) => {
    const entry = asObject(item, `admin.metrics.health.alerts.items[${idx}]`);
    if (!ADMIN_HEALTH_ALERT_CODES.includes(entry.code as AdminHealthAlertCode)) {
      return invalid(`admin.metrics.health.alerts.items[${idx}].code`);
    }
    if (entry.severity !== 'warning' && entry.severity !== 'critical') {
      return invalid(`admin.metrics.health.alerts.items[${idx}].severity`);
    }
    if (typeof entry.message !== 'string' || !entry.message.trim() || entry.message.length > 300) {
      return invalid(`admin.metrics.health.alerts.items[${idx}].message`);
    }
    return {
      code: entry.code as AdminHealthAlertCode,
      severity: entry.severity,
      message: entry.message,
      value: asCount(entry.value, `admin.metrics.health.alerts.items[${idx}].value`),
      threshold: asCount(entry.threshold, `admin.metrics.health.alerts.items[${idx}].threshold`),
    };
  });

  return {
    capturedAt,
    database: { ok: db.ok, latencyMs },
    queues,
    failures,
    supply24h,
    erasure,
    alerts: {
      level: alertsObj.level as AdminHealthAlertLevel,
      items,
    },
  };
}
