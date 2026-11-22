import {useEffect,useRef,useState} from 'react';
import type {FormEvent} from 'react';
import {decodeCommentDecision} from '@lumi/contracts';
import type {RecruitmentMessageReview} from '@lumi/contracts';
import {AdminError,decideRecruitmentMessage,readRecruitmentMessageReviews} from './admin-client';

type State='PENDING_REVIEW'|'PUBLISHED';
type Action='approve'|'reject'|'hide';
const labels:Record<Action,string>={approve:'通过',reject:'驳回',hide:'隐藏'};
const format=new Intl.DateTimeFormat('zh-CN',{timeZone:'Asia/Shanghai',dateStyle:'medium',timeStyle:'short'});

export function RecruitmentMessageReviews({login,expired}:{login:string;expired:()=>void}) {
  const [filter,setFilter]=useState<State>('PENDING_REVIEW');
  const [page,setPage]=useState<{items:RecruitmentMessageReview[];nextCursor:string|null}>();
  const [decision,setDecision]=useState<{item:RecruitmentMessageReview;action:Action}>();
  const [reason,setReason]=useState('');
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const [notice,setNotice]=useState('');
  const generation=useRef(0);
  const sending=useRef(false);

  function report(cause:unknown) {
    if (cause instanceof AdminError && [401,412].includes(cause.status)) expired();
    else setError(cause instanceof AdminError && cause.status===409?'留言版本或审核状态已变化，请刷新。':'留言审核请求未完成。');
  }

  async function load(section:State,after?:string) {
    const ticket=++generation.current;
    setBusy(true);
    setError('');
    setDecision(undefined);
    if (!after) setPage(undefined);
    try {
      const next=await readRecruitmentMessageReviews(login,section,after);
      if (ticket!==generation.current) return;
      setPage(previous=>after && previous?{...next,items:[...previous.items,...next.items]}:next);
    } catch (cause) {
      if (ticket===generation.current) report(cause);
    } finally {
      if (ticket===generation.current) setBusy(false);
    }
  }

  useEffect(()=>{void load('PENDING_REVIEW');return()=>{generation.current++;};},[login]);

  async function submit(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!decision || sending.current) return;
    let input:ReturnType<typeof decodeCommentDecision>;
    try {input=decodeCommentDecision({expectedVersion:decision.item.version,reason});}
    catch {setError('请填写 1–500 字的处理理由。');return;}
    sending.current=true;
    setBusy(true);
    setError('');
    setNotice('');
    const ticket=++generation.current;
    try {
      await decideRecruitmentMessage(decision.item.id,decision.action,input.expectedVersion,input.reason,login);
      if (ticket!==generation.current) return;
      setNotice('已'+labels[decision.action]+'留言。');
      await load(filter);
    } catch (cause) {
      if (ticket===generation.current) report(cause);
    } finally {
      sending.current=false;
      if (ticket===generation.current) setBusy(false);
    }
  }

  return <section className="admin-panel audit-panel" aria-label="招募留言审核">
    <div className="section-heading">
      <h2>招募留言审核</h2>
      <button className="button secondary" disabled={busy} onClick={()=>void load(filter)}>刷新留言队列</button>
    </div>
    <label className="post-review-filter">留言状态<select value={filter} disabled={busy} onChange={event=>{
      const next=event.target.value as State;setFilter(next);setNotice('');void load(next);
    }}><option value="PENDING_REVIEW">待审核</option><option value="PUBLISHED">已发布</option></select></label>
    {error && <p className="admin-feedback" role="alert">{error}</p>}
    {notice && <p className="admin-notice" role="status">{notice}</p>}
    {busy && !page && <p role="status">正在读取招募留言…</p>}
    {page && page.items.length===0 && <p className="intro">暂无留言。</p>}
    <ol className="audit-list">{page?.items.map(item=><li key={item.id}>
      <div className="audit-heading"><strong>{item.title}</strong><time dateTime={item.createdAt}>{format.format(new Date(item.createdAt))}</time></div>
      <p className="review-line comment-review-text">{item.body}</p>
      <div className="form-actions">{(item.status==='PUBLISHED'?['hide'] as const:['approve','reject'] as const).map(action=>
        <button className="button secondary" key={action} disabled={busy} onClick={()=>{setDecision({item,action});setReason('');setError('');}}>{labels[action]}</button>)}</div>
      {decision?.item.id===item.id && <form className="review-confirm" onSubmit={submit}>
        <label className="review-reason-label">处理理由<textarea value={reason} required rows={3} disabled={busy} onChange={event=>setReason(event.target.value)}/></label>
        <div className="form-actions">
          <button className="button secondary" type="button" disabled={busy} onClick={()=>setDecision(undefined)}>取消</button>
          <button className="button primary" type="submit" disabled={busy}>确认{labels[decision.action]}</button>
        </div>
      </form>}
    </li>)}</ol>
    {page?.nextCursor && <button className="button secondary" disabled={busy} onClick={()=>void load(filter,page.nextCursor!)}>加载更多留言</button>}
  </section>;
}
