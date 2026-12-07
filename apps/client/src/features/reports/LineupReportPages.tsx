import {useEffect, useRef, useState} from 'react';
import {Link, useLocation, useParams, useSearchParams} from 'react-router-dom';
import {decodeLineupReportInput, REPORT_REASONS, REPORT_STATE_LABELS} from '@lumi/contracts';
import type {LineupReportReceipt, PublicLineupDetail} from '@lumi/contracts';
import {useAccount} from '../auth/AccountContext';
import {loginUrlFromLocation} from '../auth/login-return';
import {lineupUrl, readPublicLineup} from '../lineups/public-lineup-client';
import {readLineupReportReceipts, submitLineupReport} from './lineup-report-client';
import '../questions/questions.css';

const date = (value: string) =>
  new Intl.DateTimeFormat('zh-CN', {timeZone: 'Asia/Shanghai', dateStyle: 'medium', timeStyle: 'short'}).format(new Date(value));

function LoginRequired() {
  const location = useLocation();
  return <div className="question-state">
    <p>登录后可以提交阵容举报并查看自己的处理回执。</p>
    <Link className="button primary" to={loginUrlFromLocation(location)}>前往邮箱登录</Link>
  </div>;
}

export function ReportLineupPage() {
  const {id} = useParams();
  const [query] = useSearchParams();
  const {user, loading} = useAccount();
  const revision = query.get('revision') ?? undefined;
  const backUrl = id ? lineupUrl(id, revision) : '/lineups';
  return <section className="surface question-page">
    <Link className="question-back" to={backUrl}>返回阵容详情</Link>
    <h1>举报这条公开阵容</h1>
    <p className="question-intro">
      请指出具体问题，并提供便于核对的文字证据。举报不直接等于违规判定，也不会自动隐藏阵容。请勿填写密码或无关人员的私人信息。
    </p>
    {loading
      ? <p role="status">正在确认登录状态…</p>
      : user
        ? <LineupReportForm key={`${user.id}:${id ?? ''}:${revision ?? ''}`} owner={user.id} lineupId={id ?? ''} revision={revision}/>
        : <LoginRequired/>}
  </section>;
}

function LineupReportForm({owner, lineupId, revision}: {owner: string; lineupId: string; revision?: string}) {
  const [reason, setReason] = useState<keyof typeof REPORT_REASONS>('OTHER');
  const [details, setDetails] = useState('');
  const [evidence, setEvidence] = useState('');
  const [key] = useState(() => crypto.randomUUID());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [receipt, setReceipt] = useState<LineupReportReceipt | null>(null);
  const [target, setTarget] = useState<PublicLineupDetail | null>(null);
  const [checking, setChecking] = useState(true);
  const [attempt, setAttempt] = useState(0);
  const mounted = useRef(false);
  const working = useRef(false);

  useEffect(() => {
    let active = true;
    mounted.current = true;
    setChecking(true);
    setTarget(null);
    setError('');
    const controller = new AbortController();
    readPublicLineup(lineupId, revision, controller.signal).then(data => {
      if (active) setTarget(data);
    }).catch(() => {
      if (active) setError('暂时无法核对这条公开阵容，请重试或返回公开详情确认当前状态。');
    }).finally(() => {
      if (active) setChecking(false);
    });
    return () => {
      active = false;
      mounted.current = false;
      controller.abort();
    };
  }, [lineupId, revision, attempt]);

  async function submit() {
    if (working.current || !target) return;
    let input: ReturnType<typeof decodeLineupReportInput>;
    try {
      input = decodeLineupReportInput({
        lineupId: target.id,
        revisionId: target.revisionId,
        reason,
        details,
        evidence,
      });
    } catch {
      setError('请检查举报原因，说明与文字证据各不超过1000字。');
      return;
    }
    working.current = true;
    setBusy(true);
    setError('');
    try {
      const value = await submitLineupReport(input, key, owner);
      if (mounted.current) setReceipt(value);
    } catch (cause) {
      if (mounted.current) setError(cause instanceof Error ? cause.message : '提交暂未完成。');
    } finally {
      working.current = false;
      if (mounted.current) setBusy(false);
    }
  }

  if (checking) return <p role="status">正在核对公开阵容…</p>;
  if (receipt) {
    return <div className="question-state">
      <h2>举报已提交</h2>
      <p role="status">处理状态：{REPORT_STATE_LABELS[receipt.status]}。你可以在“我的举报”刷新查看结果。</p>
      <p className="question-help">回执编号：{receipt.id} · 修订 {receipt.revision}</p>
      <Link className="button primary" to="/me/reports?kind=lineup">查看我的阵容举报</Link>
    </div>;
  }

  return <form className="question-form" aria-busy={busy} onSubmit={event => { event.preventDefault(); void submit(); }}>
    {target && <div className="question-state">
      <strong>{target.title}</strong>
      <p className="question-help">{target.gameplayId} · {target.gameVersion ?? '游戏版本未知'} · 修订 {target.revision}</p>
    </div>}
    <label htmlFor="lineup-report-reason">举报原因</label>
    <select id="lineup-report-reason" className="text-input" value={reason} disabled={busy || !target}
      onChange={event => setReason(event.target.value as keyof typeof REPORT_REASONS)}>
      {Object.entries(REPORT_REASONS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
    </select>
    <label htmlFor="lineup-report-details">补充说明（选填） <span>{[...details.trim()].length}/1000</span></label>
    <textarea id="lineup-report-details" className="text-input" rows={5} maxLength={2000} value={details}
      disabled={busy} onChange={event => setDetails(event.target.value)}/>
    <label htmlFor="lineup-report-evidence">文字证据或链接说明（选填） <span>{[...evidence.trim()].length}/1000</span></label>
    <textarea id="lineup-report-evidence" className="text-input" rows={4} maxLength={2000} value={evidence}
      disabled={busy} onChange={event => setEvidence(event.target.value)}/>
    <p className="question-help">当前支持文字证据，链接按文字保存，不会自动访问。同一阵容的同一修订，每个账号保留一份举报回执。</p>
    {error && <div className="question-feedback" role="alert">
      <p>{error}</p>
      {!target && <button type="button" className="button secondary" disabled={busy}
        onClick={() => setAttempt(value => value + 1)}>重新核对阵容</button>}
      <Link to="/me/reports?kind=lineup" target="_blank" rel="noopener">在新页面核对我的阵容举报</Link>
    </div>}
    <div className="question-actions">
      <Link className="button secondary" to="/me/reports?kind=lineup">我的举报</Link>
      <button className="button primary"
        disabled={busy || !target || [...details.trim()].length > 1000 || [...evidence.trim()].length > 1000}>
        {busy ? '正在提交…' : '提交举报'}
      </button>
    </div>
  </form>;
}

export function LineupReportReceipts({owner}: {owner: string}) {
  const [items, setItems] = useState<LineupReportReceipt[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');
  const mounted = useRef(false);
  const generation = useRef(0);

  async function load(next?: string) {
    const ticket = ++generation.current;
    setBusy(true);
    setError('');
    if (!next) {
      setItems([]);
      setCursor(null);
    }
    try {
      const page = await readLineupReportReceipts(owner, next);
      if (mounted.current && ticket === generation.current) {
        setItems(previous => next ? [...previous, ...page.items] : page.items);
        setCursor(page.nextCursor);
      }
    } catch (cause) {
      if (mounted.current && ticket === generation.current) {
        setError(cause instanceof Error ? cause.message : '回执暂不可读。');
      }
    } finally {
      if (mounted.current && ticket === generation.current) setBusy(false);
    }
  }

  useEffect(() => {
    mounted.current = true;
    void load();
    return () => {
      mounted.current = false;
      generation.current++;
    };
  }, [owner]);

  return <>
    <button className="button secondary" disabled={busy} onClick={() => void load()}>刷新举报回执</button>
    {error && <p className="question-feedback" role="alert">{error}</p>}
    {busy && !items.length
      ? <p className="question-state" role="status">正在读取回执…</p>
      : !items.length && !error
        ? <p className="question-state">你还没有提交阵容举报。</p>
        : <ul className="question-list">
            {items.map(item => <li key={item.id}>
              <h2>{REPORT_REASONS[item.reason]} · {REPORT_STATE_LABELS[item.status]}</h2>
              <p>{date(item.createdAt)} · 修订 {item.revision}</p>
              <p className="question-help">回执编号：{item.id}</p>
              {item.result && <p className="question-feedback">处理结果：{item.result}</p>}
              <details>
                <summary>查看本人提交的说明与证据</summary>
                <p className="question-body">{item.details || '未附说明'}</p>
                <p className="question-body">{item.evidence || '未附文字证据'}</p>
              </details>
              <Link to={lineupUrl(item.lineupId, item.revisionId)}>查看阵容当前状态</Link>
            </li>)}
          </ul>}
    {cursor && <button className="button secondary" disabled={busy} onClick={() => void load(cursor)}>加载更多回执</button>}
  </>;
}
