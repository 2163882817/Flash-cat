import {useEffect, useRef, useState} from 'react';
import {decodeLineupReviewDecision} from '@lumi/contracts';
import type {LineupReviewItem} from '@lumi/contracts';
import {AdminError, decideLineupReview, readLineupReview, readLineupReviews} from './admin-client';

const investments = {LOW: '低投入参考', MEDIUM: '中等投入参考', HIGH: '高投入参考', UNSPECIFIED: '未说明'};

function Snapshot({item}: {item: LineupReviewItem}) {
  const draft = item.payload;
  const conditions = [
    ['赛季', draft.season], ['适用阶段', draft.stage], ['投入标签', investments[draft.investment]],
    ['投入条件', draft.investmentNotes], ['操作顺序', draft.sequence], ['局限', draft.limitations], ['实测说明', draft.testingNotes],
    ['关联帖子', draft.relatedPostId],
  ];
  return <>
    <p className="review-line">{draft.gameplayId} · 游戏版本 {draft.gameVersion ?? '未知'} · 修订 {item.revision}</p>
    {item.attribution && <p className="review-line">引用自社区阵容 · 原作者：{item.attribution.original
      ? item.attribution.original.nickname ?? '社区玩家' : '来源暂不可用'}</p>}
    <p className="post-review-body">{draft.strategy}</p>
    {conditions.map(([label, value]) => value && <p className="review-line" key={label}>{label}：{value}</p>)}
    {[{label: '槽位', slots: draft.slots}, {label: '替代位', slots: draft.alternatives}].map(({label, slots}) => !!slots.length &&
      <div key={label}><strong>{label}</strong>
        <ul>{slots.map((slot, index) => <li key={index}>
          {slot.slotKey} · {item.catalogNames?.[slot.entryId] ?? slot.entryId}
          {Object.entries(slot.build).map(([field, value]) => ` · ${field} ${value}`)}
          {slot.notes && ` · ${slot.notes}`}
        </li>)}</ul>
      </div>)}
  </>;
}

export function LineupReviews({login, expired}: {login: string; expired: () => void}) {
  const [items, setItems] = useState<Awaited<ReturnType<typeof readLineupReviews>>['items']>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [item, setItem] = useState<LineupReviewItem | null>(null);
  const [action, setAction] = useState<'approve' | 'reject'>('approve');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const current = useRef<AbortController | null>(null);

  async function run(operation: (signal: AbortSignal) => Promise<void>) {
    current.current?.abort();
    const request = new AbortController();
    current.current = request;
    setBusy(true);
    setError('');
    try { await operation(request.signal); }
    catch (failure) {
      if (request.signal.aborted) return;
      if (failure instanceof AdminError && failure.status === 401) expired();
      else setError(failure instanceof AdminError && failure.status === 403
        ? '无法审核此阵容，请检查权限。作者不能审核自己的阵容。'
        : failure instanceof AdminError && failure.status === 409
          ? '此修订已被处理，请刷新待审队列。' : '阵容审核请求未完成，请稍后重试。');
    } finally {
      if (!request.signal.aborted) setBusy(false);
    }
  }

  const load = (after: string | null = null) => run(async signal => {
    const page = await readLineupReviews(login, after, signal);
    if (signal.aborted) return;
    setItems(previous => after ? [...previous, ...page.items] : page.items);
    setCursor(page.nextCursor);
    if (!after) setItem(null);
  });

  useEffect(() => {
    void load();
    return () => current.current?.abort();
  }, [login]);

  const open = (id: string) => run(async signal => {
    const selected = await readLineupReview(login, id, signal);
    if (signal.aborted) return;
    setItem(selected);
    setAction('approve');
    setReason('');
    setNotice('');
  });

  const decide = () => {
    if (!item || busy) return;
    let input: ReturnType<typeof decodeLineupReviewDecision>;
    try { input = decodeLineupReviewDecision({action, reason}); }
    catch { setError('请填写 1–500 字的审核理由。'); return; }
    void run(async signal => {
      const result = await decideLineupReview(login, item.id, input, signal);
      if (signal.aborted) return;
      setItems(previous => previous.filter(row => row.id !== item.id));
      setItem(null);
      setNotice(result.state === 'APPROVED' ? '已通过该阵容修订的审核。' : '已驳回该阵容修订。');
    });
  };

  return <section className="admin-panel audit-panel post-reviews">
    <div className="section-heading"><h2>阵容审核</h2>
      <button type="button" className="button secondary" disabled={busy} onClick={() => void load()}>刷新阵容队列</button>
    </div>
    {error && <p className="admin-feedback" role="alert">{error}</p>}
    {notice && <p className="admin-notice" role="status">{notice}</p>}
    {busy && !items.length ? <p role="status">正在读取阵容队列…</p> : !items.length && !error && <p className="intro">暂无待审阵容。</p>}
    <ol className="audit-list">{items.map(row => <li key={row.id}>
      <div className="audit-heading"><strong>{row.title}</strong><span>待审核 · 修订 {row.revision}</span></div>
      {item?.id === row.id ? <div>
        <Snapshot item={item}/>
        {item.state !== 'PENDING_REVIEW' ? <p>此修订已处理，请刷新待审队列。</p>
          : <form className="review-confirm" onSubmit={event => {event.preventDefault(); decide();}}>
            <label className="review-reason-label">审核结果<select disabled={busy} value={action}
              onChange={event => setAction(event.target.value === 'reject' ? 'reject' : 'approve')}>
              <option value="approve">通过</option><option value="reject">驳回</option>
            </select></label>
            <label className="review-reason-label">审核理由（作者可见）<textarea required maxLength={500} rows={3}
              disabled={busy} value={reason} onChange={event => setReason(event.target.value)}/></label>
            <div className="form-actions">
              <button type="button" className="button secondary" disabled={busy} onClick={() => setItem(null)}>取消</button>
              <button type="submit" className="button primary" disabled={busy || !reason.trim()}>确认审核结果</button>
            </div>
          </form>}
      </div> : <button type="button" className="button secondary" disabled={busy} onClick={() => void open(row.id)}>查看送审内容</button>}
    </li>)}</ol>
    {cursor && <button type="button" className="button secondary" disabled={busy} onClick={() => void load(cursor)}>加载更多阵容</button>}
  </section>;
}
