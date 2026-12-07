import { Controller, Get, Header, HttpException, Inject, Module, Req } from '@nestjs/common';
import type { DynamicModule } from '@nestjs/common';
import {
  decodeAdminHealthMetrics,
  evaluateAdminHealthAlerts,
} from '@lumi/contracts';
import type {
  AdminHealthErasure,
  AdminHealthFailures,
  AdminHealthQueues,
  AdminHealthSupply24h,
} from '@lumi/contracts';
import type { FastifyRequest } from 'fastify';
import { adminLoginName, AdminAuthService } from './admin-service.js';

const activeUser = "u.status='ACTIVE' AND u.deleted_at IS NULL";
const openReportStatus = "status IN ('SUBMITTED','PROCESSING')";
const failingTask = "state='PENDING' AND last_error IS NOT NULL";

const metricsSql = `SELECT
  statement_timestamp() AS captured_at,
  jsonb_build_object(
    'pendingPostReviews', (SELECT count(*)::int FROM post_review_cases c JOIN posts p ON p.id=c.post_id
      JOIN users u ON u.id=p.author_id WHERE c.state='PENDING_REVIEW' AND p.status<>'DELETED'
      AND c.revision_no IN (p.revision,p.published_revision) AND ${activeUser}),
    'pendingCommentReviews', (SELECT count(*)::int FROM comments WHERE status='PENDING_REVIEW'),
    'pendingProfileReviews', (SELECT count(*)::int FROM profile_revisions r JOIN profiles p ON p.user_id=r.user_id
      WHERE r.status='PENDING_REVIEW'),
    'pendingLineupReviews', (SELECT count(*)::int FROM lineup_revisions r JOIN lineups l ON l.id=r.lineup_id
      JOIN users u ON u.id=l.author_id LEFT JOIN lineup_review_decisions d ON d.revision_id=r.id
      WHERE d.revision_id IS NULL AND ${activeUser}),
    'openPostReports', (SELECT count(*)::int FROM post_report_cases WHERE ${openReportStatus}),
    'openCommentReports', (SELECT count(*)::int FROM comment_report_cases WHERE ${openReportStatus}),
    'openLineupReports', (SELECT count(*)::int FROM lineup_report_cases WHERE ${openReportStatus}),
    'openProfileReports', (SELECT count(*)::int FROM profile_report_cases WHERE ${openReportStatus}),
    'openCommentAppeals', (SELECT count(*)::int FROM comment_appeals WHERE ${openReportStatus}),
    'catalogReviews', (SELECT count(*)::int FROM catalog_edit_submissions s
      WHERE s.version=(SELECT max(latest.version) FROM catalog_edit_submissions latest WHERE latest.entry_id=s.entry_id)
      AND NOT EXISTS(SELECT 1 FROM catalog_edit_reviews r WHERE r.submission_id=s.id)),
    'catalogCorrections', (SELECT count(*)::int FROM catalog_correction_cases WHERE state IN ('SUBMITTED','NEEDS_INFO'))
  ) AS queues,
  jsonb_build_object(
    'publicationFailures', (SELECT count(*)::int FROM outbox_events WHERE ${failingTask}),
    'interactionNotificationFailures', (SELECT count(*)::int FROM reply_notification_events WHERE ${failingTask}),
    'searchFailures', (SELECT count(*)::int FROM search_index_objects WHERE last_error IS NOT NULL)
  ) AS failures,
  jsonb_build_object(
    'newPosts', (SELECT count(*)::int FROM posts WHERE status<>'DELETED' AND created_at >= statement_timestamp() - interval '24 hours'),
    'publishedPosts', (SELECT count(*)::int FROM post_publications WHERE published_at >= statement_timestamp() - interval '24 hours'),
    'newComments', (SELECT count(*)::int FROM comments WHERE created_at >= statement_timestamp() - interval '24 hours'),
    'newLineupRevisions', (SELECT count(*)::int FROM lineup_revisions WHERE submitted_at >= statement_timestamp() - interval '24 hours'),
    'newUsers', (SELECT count(*)::int FROM users WHERE status<>'DELETED' AND created_at >= statement_timestamp() - interval '24 hours')
  ) AS supply24h,
  jsonb_build_object(
    'pendingRequests', (SELECT count(*)::int FROM account_deletion_requests WHERE status='PENDING'),
    'dueRequests', (SELECT count(*)::int FROM account_deletion_requests WHERE status='PENDING' AND withdraw_until <= statement_timestamp()),
    'ledgerEntries', (SELECT count(*)::int FROM account_deletion_ledger),
    'lastReplayedAt', (SELECT max(replayed_at) FROM account_deletion_ledger)
  ) AS erasure`;

type MetricsRow = {
  captured_at: Date | string;
  queues: AdminHealthQueues;
  failures: AdminHealthFailures;
  supply24h: AdminHealthSupply24h;
  erasure: {
    pendingRequests: number;
    dueRequests: number;
    ledgerEntries: number;
    lastReplayedAt: string | Date | null;
  };
};

/** Read-only operational metrics & system health service for OPERATOR / SUPER_ADMIN. */
export class AdminMetricsService {
  constructor(private readonly auth: AdminAuthService) {}

  readHealth(cookie: string | undefined, expected: unknown, requestId?: string) {
    const login = adminLoginName(expected);
    return this.auth.withPermission(this.auth.readCookie(cookie), 'READ_METRICS', [], async (tx, permit) => {
      const identity = await tx.query('SELECT login_name FROM admin_accounts WHERE id=$1', [permit.adminId]);
      if ((identity.rows[0] as { login_name: string } | undefined)?.login_name !== login) {
        throw new HttpException('后台登录身份已变化', 412);
      }
      const pingStarted = performance.now();
      await tx.query('SELECT 1', []);
      const latencyMs = Math.max(0, Math.round(performance.now() - pingStarted));
      const result = await tx.query(metricsSql, []);
      const row = result.rows[0] as MetricsRow;
      const erasure: AdminHealthErasure = {
        pendingRequests: row.erasure.pendingRequests,
        dueRequests: row.erasure.dueRequests,
        ledgerEntries: row.erasure.ledgerEntries,
        lastReplayedAt: row.erasure.lastReplayedAt
          ? (new Date(row.erasure.lastReplayedAt).toISOString() as AdminHealthErasure['lastReplayedAt'])
          : null,
      };
      const alerts = evaluateAdminHealthAlerts({
        queues: row.queues,
        failures: row.failures,
        erasure,
      });
      return decodeAdminHealthMetrics({
        capturedAt: new Date(row.captured_at).toISOString(),
        database: { ok: true, latencyMs },
        queues: row.queues,
        failures: row.failures,
        supply24h: row.supply24h,
        erasure,
        alerts,
      });
    }, requestId);
  }
}

@Controller('metrics')
class AdminMetricsController {
  constructor(@Inject(AdminMetricsService) private readonly service: AdminMetricsService) {}

  @Get('health')
  @Header('Cache-Control', 'private, no-store')
  health(@Req() request: FastifyRequest) {
    return this.service.readHealth(request.headers.cookie, request.headers['x-expected-admin'], request.id);
  }
}

@Module({})
export class AdminMetricsModule {
  static configure(auth?: AdminAuthService): DynamicModule {
    return auth
      ? {
          module: AdminMetricsModule,
          controllers: [AdminMetricsController],
          providers: [{ provide: AdminMetricsService, useValue: new AdminMetricsService(auth) }],
        }
      : { module: AdminMetricsModule };
  }
}
