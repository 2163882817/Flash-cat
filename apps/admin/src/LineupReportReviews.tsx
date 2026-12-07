import {useEffect, useRef, useState} from 'react';
import {decodeLineupReportDecision, REPORT_REASONS, REPORT_STATES, REPORT_STATE_LABELS} from '@lumi/contracts';
import type {AdminLineupReportCase, ReportState} from '@lumi/contracts';
import {AdminError, decideLineupReportCase, readLineupReportCases} from './admin-client';

const message = (error: unknown) =>
  error instanceof AdminError && [409, 412].includes(error.status)
    ? '案件或登录身份已变化，请刷新后重新核对。'
    : error instanceof AdminError && error.status === 400
      ? '请填写有效的处理状态和1—500字结果。'
      : '举报处理暂未完成，结果输入已保留，请重试或先刷新核对。';

export function LineupReportReviews({login, expired}: {login: string; expired: () => void}) {
  const [state, setState] = useState<ReportState>('SUBMITTED');
  const [items, setItems] = useState<AdminLineupReportCase[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [selected, setSelected] = useState<AdminLineupReportCase | null>(null);
  const [decision, setDecision] = useState<ReportState>('PROCESSING');
  const [result, setResult] = useState('');
  const mounted = useRef(false);
  const generation = useRef(0);
  const working = useRef(false);

  async function load(filter: ReportState, next?: string, preserve = false) {
    const ticket = ++generation.current;
    setBusy(true);
    if (!preserve) setError('');
    setSelected(null);
    if (!next) {
      setItems([]);
      setCursor(null);
    }
    try {
      const page = await readLineupReportCases(filter, login, next);
      if (mounted.current && ticket === generation.current) {
        setItems(previous => next ? [...previous, ...page.items] : page.items);
        setCursor(page.nextCursor);
      }
    } catch (cause) {
      if (mounted.current && ticket === generation.current) {
        if (cause instanceof AdminError && cause.status === 401) expired();
        else {
          setItems([]);
          setCursor(null);
          setError(message(cause));
        }
      }
    } finally {
      if (mounted.current && ticket === generation.current) setBusy(false);
    }
  }

  useEffect(() => {
    mounted.current = true;
    void load('SUBMITTED');
    return () => {
      mounted.current = false;
      generation.current++;
    };
  }, [login]);

  async function decide() {
    if (!selected || working.current) return;
    let input: ReturnType<typeof decodeLineupReportDecision>;
    try {
      input = decodeLineupReportDecision({expectedVersion: selected.version, status: decision, result});
    } catch {
      setError('请填写1—500字的处理结果。');
      return;
    }
    working.current = true;
    const ticket = ++generation.current;
    setBusy(true);
    setError('');
    setNotice('');
    let conflict = false;
    try {
      await decideLineupReportCase(selected.id, input, login);
      if (mounted.current && ticket === generation.current) {
        setSelected(null);
        setResult('');
        setItems(previous => previous.filter(item => item.id !== selected.id));
        setNotice(
          input.status === 'ACTIONED'
            ? '目标阵容修订已停止公开，回执与审计已一并更新。'
            : '举报状态及本人回执已更新。',
        );
      }
    } catch (cause) {
      if (mounted.current && ticket === generation.current) {
        if (cause instanceof AdminError && cause.status === 401) expired();
        else {
          setError(message(cause));
          conflict = cause instanceof AdminError && [409, 412, 404].includes(cause.status);
        }
      }
    } finally {
      working.current = false;
      if (mounted.current && ticket === generation.current) {
        setBusy(false);
        if (conflict) setError('案件或新举报已变化，请主动刷新核对；输入仍保留。');
      }
    }
  }

  let valid = false;
  if (selected) {
    try {
      decodeLineupReportDecision({expectedVersion: selected.version, status: decision, result});
      valid = true;
    } catch {}
  }

  return <section className="admin-panel audit-panel post-reports lineup-report-cases">
    <div className="section-heading">
      <div>
        <h2>阵容举报处理</h2>
        <p className="intro">
          同一公开阵容修订的举报聚合处理，提交举报不会自动隐藏。处理结果会显示在举报人的回执中，请勿填写内部信息或他人身份。
        </p>
      </div>
      <button className="button secondary" disabled={busy} onClick={() => void load(state)}>刷新阵容举报队列</button>
    </div>
    <label className="post-review-filter">
      举报状态
      <select value={state} disabled={busy} onChange={event => {
        const value = event.target.value as ReportState;
        setState(value);
        setNotice('');
        void load(value);
      }}>
        {REPORT_STATES.map(value => <option key={value} value={value}>{REPORT_STATE_LABELS[value]}</option>)}
      </select>
    </label>
    {error && <p className="admin-feedback" role="alert">{error}</p>}
    {notice && <p className="admin-notice" role="status">{notice}</p>}
    {busy && !items.length
      ? <p role="status">正在读取举报…</p>
      : !items.length && !error
        ? <p className="intro">当前状态下暂无举报。</p>
        : <ol className="audit-list">
            {items.map(item => <li key={item.id}>
              <div className="audit-heading">
                <strong>{item.title}</strong>
                <span>{REPORT_STATE_LABELS[item.status]} · {item.count}份举报</span>
              </div>
              <p className="review-line">
                修订状态：{item.hidden ? '已隐藏' : '公开中'} · 修订 {item.revision} · 玩法 {item.gameplayId}
                {item.gameVersion ? ` · 版本 ${item.gameVersion}` : ''}
              </p>
              <p className="review-line">阵容：{item.lineupId} · 修订ID：{item.revisionId}</p>
              <details>
                <summary>核对最近20份举报说明</summary>
                <ol className="post-review-history">
                  {item.submissions.map((submission, index) => <li key={index}>
                    <strong>{REPORT_REASONS[submission.reason]}</strong>
                    <p>{submission.details || '未附说明'}</p>
                    <p>{submission.evidence || '未附文字证据'}</p>
                  </li>)}
                </ol>
              </details>
              <details>
                <summary>最近10次处理记录</summary>
                <ol className="post-review-history">
                  {item.history.map((event, index) => <li key={index}>
                    {REPORT_STATE_LABELS[event.toState]}
                    <p>{event.result}</p>
                  </li>)}
                </ol>
              </details>
              {item.result && <p className="review-line">最近处理结果：{item.result}</p>}
              {['SUBMITTED', 'PROCESSING'].includes(item.status) && (
                <button className="button secondary" disabled={busy} onClick={() => {
                  setSelected(item);
                  setDecision(item.status === 'SUBMITTED' ? 'PROCESSING' : 'ACTIONED');
                  setResult('');
                }}>处理举报…</button>
              )}
              {selected?.id === item.id && (
                <div className="review-confirm" role="group" aria-label="阵容举报处理确认">
                  <label>
                    处理方式
                    <select value={decision} disabled={busy} onChange={event => setDecision(event.target.value as ReportState)}>
                      {(item.status === 'SUBMITTED'
                        ? ['PROCESSING', 'ACTIONED', 'NO_VIOLATION', 'CLOSED']
                        : ['ACTIONED', 'NO_VIOLATION', 'CLOSED']
                      ).map(value => (
                        <option key={value} value={value}>
                          {value === 'ACTIONED' ? '隐藏目标阵容修订并标记已处置' : REPORT_STATE_LABELS[value as ReportState]}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="review-reason-label">
                    给举报人的处理结果
                    <textarea value={result} maxLength={1000} rows={4} disabled={busy}
                      onChange={event => setResult(event.target.value)}/>
                  </label>
                  <p className="field-help">
                    1—500字。
                    {decision === 'ACTIONED'
                      ? '确认后立即停止公开目标阵容修订，若存在更早合规版本将自动回退公开。'
                      : '本次只更新举报处理状态。'}
                  </p>
                  <div className="form-actions">
                    <button className="button secondary" disabled={busy} onClick={() => setSelected(null)}>取消</button>
                    <button className="button primary" disabled={busy || !valid} onClick={() => void decide()}>确认处理举报</button>
                  </div>
                </div>
              )}
            </li>)}
          </ol>}
    {cursor && <button className="button secondary" disabled={busy} onClick={() => void load(state, cursor)}>加载更多举报</button>}
  </section>;
}
