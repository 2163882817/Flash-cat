import { useEffect, useRef, useState } from 'react';
import { Activity, AlertTriangle, CheckCircle2, RefreshCw } from 'lucide-react';
import { ADMIN_HEALTH_THRESHOLDS } from '@lumi/contracts';
import type { AdminHealthAlertLevel, AdminHealthMetrics } from '@lumi/contracts';
import { AdminError, readAdminHealthMetrics } from './admin-client';
import './operations-workbench.css';

const capturedTime = new Intl.DateTimeFormat('zh-CN', {
  dateStyle: 'medium',
  timeStyle: 'medium',
  timeZone: 'Asia/Shanghai',
});
const countFormat = new Intl.NumberFormat('zh-CN');

const levelText: Record<AdminHealthAlertLevel, string> = {
  healthy: '系统健康',
  warning: '存在关注告警',
  critical: '存在严重告警',
};

/** Displays operational health metrics, 24h supply, failures, erasure ledger, and alert thresholds. */
export function HealthMetricsPanel({ login, expired }: { login: string; expired: () => void }) {
  const [metrics, setMetrics] = useState<AdminHealthMetrics>();
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');
  const request = useRef<AbortController | null>(null);

  async function refresh() {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    setError('');
    try {
      const result = await readAdminHealthMetrics(login, controller.signal);
      if (!controller.signal.aborted) setMetrics(result);
    } catch (cause) {
      if (controller.signal.aborted) return;
      if (cause instanceof AdminError && [401, 412].includes(cause.status)) {
        expired();
        return;
      }
      if (cause instanceof AdminError && cause.status === 403) {
        setMetrics(undefined);
        setError('当前账号无权查看数据与健康面板。');
      } else {
        setError('暂时无法读取数据与健康指标，请重试。');
      }
    } finally {
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  useEffect(() => {
    void refresh();
    return () => request.current?.abort();
  }, [login]);

  const totalPendingReviews = metrics
    ? metrics.queues.pendingPostReviews +
      metrics.queues.pendingCommentReviews +
      metrics.queues.pendingProfileReviews +
      metrics.queues.pendingLineupReviews
    : 0;
  const totalOpenReports = metrics
    ? metrics.queues.openPostReports +
      metrics.queues.openCommentReports +
      metrics.queues.openLineupReports +
      metrics.queues.openProfileReports
    : 0;
  const totalFailures = metrics
    ? metrics.failures.publicationFailures +
      metrics.failures.interactionNotificationFailures +
      metrics.failures.searchFailures
    : 0;

  return (
    <section className="admin-panel health-metrics-panel" aria-labelledby="health-metrics-heading">
      <div className="section-heading">
        <div>
          <h2 id="health-metrics-heading">数据与健康面板</h2>
          {metrics && (
            <p className="field-help">
              采集时间{' '}
              <time dateTime={metrics.capturedAt}>
                {capturedTime.format(new Date(metrics.capturedAt))}
              </time>{' '}
              · 北京时间 · 数据库{metrics.database.ok ? '连接正常' : '异常'}（{countFormat.format(metrics.database.latencyMs)} ms）
            </p>
          )}
        </div>
        <button
          type="button"
          className="button secondary"
          disabled={busy}
          onClick={() => void refresh()}
        >
          <RefreshCw size={16} />
          刷新指标
        </button>
      </div>

      {error && (
        <p className="admin-feedback" role="alert">
          {error}
        </p>
      )}
      {busy && !metrics && <p role="status">正在采集数据与系统健康指标…</p>}

      {metrics && (
        <>
          <div className={`health-status-banner health-status-${metrics.alerts.level}`} role="status">
            <div className="health-status-title">
              {metrics.alerts.level === 'healthy' ? (
                <CheckCircle2 size={18} />
              ) : (
                <AlertTriangle size={18} />
              )}
              <strong>{levelText[metrics.alerts.level]}</strong>
              <span>
                <Activity size={14} /> 待审累计 {countFormat.format(totalPendingReviews)}（关注阈值{' '}
                {ADMIN_HEALTH_THRESHOLDS.pendingReviewsWarning} / 严重阈值{' '}
                {ADMIN_HEALTH_THRESHOLDS.pendingReviewsCritical}）· 未结案举报{' '}
                {countFormat.format(totalOpenReports)} · 失败任务 {countFormat.format(totalFailures)}
              </span>
            </div>
            {metrics.alerts.items.length > 0 ? (
              <ul className="health-alert-list">
                {metrics.alerts.items.map(alert => (
                  <li key={alert.code} className={`health-alert-item health-alert-${alert.severity}`}>
                    {alert.message}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="health-status-note">核心审核队列、异步任务与账号注销清理任务均在正常阈值范围内。</p>
            )}
          </div>

          <div className="operations-workbench-grid">
            <section className="operations-workbench-group" aria-label="审核与举报积压">
              <h3>审核与举报积压</h3>
              <ul>
                <li className="operations-workbench-row">
                  <span>帖子待审</span>
                  <strong>{countFormat.format(metrics.queues.pendingPostReviews)}</strong>
                </li>
                <li className="operations-workbench-row">
                  <span>评论待审</span>
                  <strong>{countFormat.format(metrics.queues.pendingCommentReviews)}</strong>
                </li>
                <li className="operations-workbench-row">
                  <span>资料修改待审</span>
                  <strong>{countFormat.format(metrics.queues.pendingProfileReviews)}</strong>
                </li>
                <li className="operations-workbench-row">
                  <span>阵容待审</span>
                  <strong>{countFormat.format(metrics.queues.pendingLineupReviews)}</strong>
                </li>
                <li className="operations-workbench-row">
                  <span>未结案举报（帖/评/阵/页）</span>
                  <strong>
                    {countFormat.format(metrics.queues.openPostReports)} /{' '}
                    {countFormat.format(metrics.queues.openCommentReports)} /{' '}
                    {countFormat.format(metrics.queues.openLineupReports)} /{' '}
                    {countFormat.format(metrics.queues.openProfileReports)}
                  </strong>
                </li>
                <li className="operations-workbench-row">
                  <span>评论申诉待处理</span>
                  <strong>{countFormat.format(metrics.queues.openCommentAppeals)}</strong>
                </li>
                <li className="operations-workbench-row">
                  <span>资料修订 / 纠错待核查</span>
                  <strong>
                    {countFormat.format(metrics.queues.catalogReviews)} /{' '}
                    {countFormat.format(metrics.queues.catalogCorrections)}
                  </strong>
                </li>
              </ul>
            </section>

            <section className="operations-workbench-group" aria-label="异步任务与系统健康">
              <h3>异步任务与系统健康</h3>
              <ul>
                <li className="operations-workbench-row">
                  <span>数据库连接状态</span>
                  <strong>
                    {metrics.database.ok ? '正常' : '异常'}（{countFormat.format(metrics.database.latencyMs)} ms）
                  </strong>
                </li>
                <li className="operations-workbench-row">
                  <span>内容发布 Outbox 失败</span>
                  <strong>{countFormat.format(metrics.failures.publicationFailures)}</strong>
                </li>
                <li className="operations-workbench-row">
                  <span>互动通知失败</span>
                  <strong>{countFormat.format(metrics.failures.interactionNotificationFailures)}</strong>
                </li>
                <li className="operations-workbench-row">
                  <span>搜索索引失败</span>
                  <strong>{countFormat.format(metrics.failures.searchFailures)}</strong>
                </li>
              </ul>
            </section>

            <section className="operations-workbench-group" aria-label="近 24 小时内容供给">
              <h3>近 24 小时内容供给</h3>
              <ul>
                <li className="operations-workbench-row">
                  <span>新增帖子 / 提问</span>
                  <strong>{countFormat.format(metrics.supply24h.newPosts)}</strong>
                </li>
                <li className="operations-workbench-row">
                  <span>已发布帖子</span>
                  <strong>{countFormat.format(metrics.supply24h.publishedPosts)}</strong>
                </li>
                <li className="operations-workbench-row">
                  <span>新增评论</span>
                  <strong>{countFormat.format(metrics.supply24h.newComments)}</strong>
                </li>
                <li className="operations-workbench-row">
                  <span>新增阵容修订</span>
                  <strong>{countFormat.format(metrics.supply24h.newLineupRevisions)}</strong>
                </li>
                <li className="operations-workbench-row">
                  <span>新注册账号</span>
                  <strong>{countFormat.format(metrics.supply24h.newUsers)}</strong>
                </li>
              </ul>
            </section>

            <section className="operations-workbench-group" aria-label="账号注销清理清单">
              <h3>账号注销清理清单</h3>
              <ul>
                <li className="operations-workbench-row">
                  <span>冷静期待处理申请</span>
                  <strong>{countFormat.format(metrics.erasure.pendingRequests)}</strong>
                </li>
                <li className="operations-workbench-row">
                  <span>已到期等待清理</span>
                  <strong>{countFormat.format(metrics.erasure.dueRequests)}</strong>
                </li>
                <li className="operations-workbench-row">
                  <span>清理台账记录</span>
                  <strong>{countFormat.format(metrics.erasure.ledgerEntries)}</strong>
                </li>
                <li className="operations-workbench-row">
                  <span>最近重放时间</span>
                  <strong>
                    {metrics.erasure.lastReplayedAt
                      ? capturedTime.format(new Date(metrics.erasure.lastReplayedAt))
                      : '暂无重放记录'}
                  </strong>
                </li>
              </ul>
            </section>
          </div>
        </>
      )}
    </section>
  );
}
