import {useEffect, useRef, useState} from 'react';
import {Link, useSearchParams} from 'react-router-dom';
import type {PublicLineupDetail, PublicLineupPage, PublicLineupSlot, PublicLineupSummary} from '@lumi/contracts';
import {Breadcrumb, Empty, Tag} from '../../components';
import {LineupInteractions} from './LineupInteractions';
import {CopyLineupDraft} from './CopyLineupDraft';
import {LineupOrigin} from './LineupOrigin';
import {lineupUrl, listLineupHistory, listPublicLineups, PublicLineupError, readPublicLineup} from './public-lineup-client';
import './public-lineup.css';

const investment = {LOW: '低投入参考', MEDIUM: '中等投入参考', HIGH: '高投入参考', UNSPECIFIED: '未说明'};
const version = (item: PublicLineupSummary) => item.gameVersion ?? '游戏版本未知';

function useLineupPages(read: (signal: AbortSignal, cursor?: string) => Promise<PublicLineupPage>, open = true) {
  const [items, setItems] = useState<PublicLineupSummary[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [busy, setBusy] = useState(open);
  const [error, setError] = useState(false);
  const request = useRef<AbortController | null>(null);

  async function load(next?: string) {
    request.current?.abort();
    const active = new AbortController();
    request.current = active;
    setBusy(true);
    setError(false);
    try {
      const data = await read(active.signal, next);
      if (active.signal.aborted) return;
      setItems(previous => next ? [...previous, ...data.items] : data.items);
      setCursor(data.nextCursor);
    } catch {
      if (!active.signal.aborted) setError(true);
    } finally {
      if (!active.signal.aborted) setBusy(false);
    }
  }

  useEffect(() => {
    if (open) void load();
    return () => request.current?.abort();
  }, [open]);

  return {items, cursor, busy, error, load};
}

export function PublishedLineupList() {
  const {items, cursor, busy, error, load} = useLineupPages(listPublicLineups);
  return <section className="published-lineups" aria-labelledby="published-lineups-title">
    <h2 id="published-lineups-title">公开阵容</h2>
    {!items.length && (busy ? <p role="status">正在读取阵容…</p>
      : !error && <p className="fine-print">暂无公开阵容，欢迎先分享配队心得。</p>)}
    {!!items.length && <ul className="published-lineup-list">
      {items.map(item => <li key={item.id}><Link className="surface published-lineup-link" to={lineupUrl(item.id)}>
        <strong>{item.title}</strong><span>{item.gameplayId} · {version(item)} · 修订 {item.revision}</span>
      </Link></li>)}
    </ul>}
    {error && <p role="alert">暂时无法读取公开阵容。 <button className="text-button" onClick={() => void load(cursor ?? undefined)}>重试</button></p>}
    {cursor && !error && <button className="button secondary" disabled={busy} onClick={() => void load(cursor)}>加载更多阵容</button>}
  </section>;
}

function SlotList({slots}: {slots: PublicLineupSlot[]}) {
  return <ul className="published-slot-list">{slots.map((slot, index) => <li key={index}>
    <strong>{slot.label}</strong>
    {slot.character
      ? <span>{slot.character.name}</span>
      : <span className="fine-print">{slot.unavailable ? '资料暂不可用' : '空位'}</span>}
    {slot.build.length > 0 && <dl className="published-build">
      {slot.build.map((field, position) => <div key={position}><dt>{field.label}</dt><dd>{field.value}</dd></div>)}
    </dl>}
    {slot.notes && <p className="published-lineup-text">{slot.notes}</p>}
  </li>)}</ul>;
}

function History({item}: {item: PublicLineupDetail}) {
  const [open, setOpen] = useState(false);
  const {items, cursor, error, busy, load} = useLineupPages((signal, before) => listLineupHistory(item.id, signal, before), open);
  return <details className="published-lineup-section" onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>查看历史版本</summary>
    {open && <>
      {busy && !items.length && <p role="status">正在读取历史版本…</p>}
      <ul className="published-slot-list">{items.map(revision => <li key={revision.revisionId}>
        <Link className="text-link" aria-current={revision.revisionId === item.revisionId ? 'page' : undefined}
          to={lineupUrl(item.id, revision.revisionId)}>修订 {revision.revision} · {revision.title}</Link>
        <span className="fine-print">{version(revision)}{revision.revisionId === item.currentRevisionId ? ' · 当前版本' : ''}</span>
      </li>)}</ul>
      {error && <p role="alert">暂时无法读取历史版本。 <button className="text-button" onClick={() => void load(cursor ?? undefined)}>重试</button></p>}
      {cursor && !error && <button className="button secondary" disabled={busy} onClick={() => void load(cursor)}>加载更多版本</button>}
    </>}
  </details>;
}

function Share({item}: {item: PublicLineupDetail}) {
  const [copied, setCopied] = useState(false);
  const [manual, setManual] = useState(false);
  const url = new URL(lineupUrl(item.id, item.revisionId), window.location.origin).href;
  return <div className="published-lineup-section">
    <div className="button-row">
      <CopyLineupDraft id={item.id} revision={item.revisionId}/>
      <button type="button" className="button secondary" onClick={async () => {
        try { await navigator.clipboard.writeText(url); setCopied(true); }
        catch { setManual(true); }
      }}>复制此版本链接</button>
      <Link className="button secondary" to={`/lineups/${encodeURIComponent(item.id)}/report?revision=${encodeURIComponent(item.revisionId)}`}>举报此版本</Link>
      {copied && <span role="status">固定版本链接已复制。</span>}
    </div>
    {manual && <label className="lineup-share-field">固定版本链接
      <input readOnly value={url} onFocus={event => event.target.select()}/>
    </label>}
  </div>;
}

function Revision({id, revision}: {id: string; revision?: string}) {
  const [item, setItem] = useState<PublicLineupDetail | null>(null);
  const [result, setResult] = useState<'loading' | 'ready' | 'missing' | 'error'>('loading');
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const request = new AbortController();
    void readPublicLineup(id, revision, request.signal).then(data => {
      if (request.signal.aborted) return;
      setItem(data);
      setResult('ready');
    }, failure => {
      if (request.signal.aborted) return;
      setResult(failure instanceof PublicLineupError && failure.status === 404 ? 'missing' : 'error');
    });
    return () => request.abort();
  }, [id, revision, attempt]);

  if (result === 'loading') return <p role="status">正在读取阵容…</p>;
  if (result === 'missing') return <Empty title="阵容或版本暂不可用" description="请核对分享链接。"
    action={<Link className="button secondary" to="/lineups">返回阵容交流</Link>}/>;
  if (result === 'error' || !item) return <Empty title="暂时无法读取阵容" description="可以重新读取当前链接。"
    action={<button className="button secondary" onClick={() => {
    setResult('loading');
    setAttempt(value => value + 1);
  }}>重试</button>}/>;

  const historical = item.currentRevisionId !== item.revisionId;
  const conditions = [
    ['赛季', item.conditions.season], ['适用阶段', item.conditions.stage],
    ['投入标签', investment[item.conditions.investment]], ['投入条件', item.conditions.investmentNotes],
    ['局限', item.conditions.limitations], ['实测说明', item.conditions.testingNotes],
  ];
  return <><Breadcrumb label="阵容交流"/><article className="surface article-panel published-lineup">
    {historical && <Tag>历史配置</Tag>}
    <h1>{item.title}</h1>
    <p className="article-byline">{item.gameplayId} · {version(item)} · 规则版本 {item.rulesetVersion} · 修订 {item.revision}</p>
    {item.attribution && <LineupOrigin attribution={item.attribution}/>}
    {historical && <Link className="text-link" to={lineupUrl(item.id)}>查看当前版本</Link>}
    <section className="published-lineup-section">
      <h2>适用条件与局限</h2>
      <dl className="published-build">{conditions.map(([label, value]) => value &&
        <div key={label}><dt>{label}</dt><dd className="published-lineup-text">{value}</dd></div>)}</dl>
    </section>
    <section className="published-lineup-section"><h2>阵容槽位</h2><SlotList slots={item.slots}/></section>
    <section className="published-lineup-section"><h2>核心思路</h2><p className="published-lineup-text">{item.strategy}</p>
      {item.sequence && <><h3>操作顺序</h3><p className="published-lineup-text">{item.sequence}</p></>}
    </section>
    {item.alternatives.length > 0 && <section className="published-lineup-section"><h2>替代位</h2><SlotList slots={item.alternatives}/></section>}
    {(item.relatedPost || item.relatedPostUnavailable) && <section className="published-lineup-section">
      <h2>关联讨论</h2>
      {item.relatedPost ? <Link className="text-link" to={'/posts/' + item.relatedPost.id}>{item.relatedPost.title}</Link>
        : <p className="fine-print">关联讨论暂不可用</p>}
    </section>}
    <History item={item}/>
    <Share item={item}/>
    <LineupInteractions id={item.id}/>
    <Link className="text-link" to="/lineups">返回阵容交流</Link>
  </article></>;
}

export function PublicLineupView({id}: {id: string}) {
  const [query] = useSearchParams();
  const versions = query.getAll('revision');
  if (versions.length > 1 || versions[0] === '') return <Empty title="阵容版本暂不可用" description="请核对分享链接。"
    action={<Link className="button secondary" to="/lineups">返回阵容交流</Link>}/>;
  return <Revision key={`${id}:${versions[0] ?? ''}`} id={id} revision={versions[0]}/>;
}
