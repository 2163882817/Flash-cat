import {useEffect,useState} from 'react';
import type {FormEvent} from 'react';
import {ContractValidationError,decodeCommunityEventCancellation,decodeCommunityEventInput} from '@lumi/contracts';
import type {AdminCommunityEvent} from '@lumi/contracts';
import {AdminError,cancelCommunityEvent,publishCommunityEvent,readCommunityEvents,saveCommunityEvent} from './admin-client';

type Editor={id:string;saved?:AdminCommunityEvent};
const validationMessages:Record<string,string>={
  'event.sourceUrl':'请输入 HTTPS 来源链接。',
  'event.sourceTimeZone':'请输入有效的来源时区，例如 Asia/Shanghai。',
  'event.startsAt':'请填写带 UTC 偏移的开始时间。',
  'event.endsAt':'请填写晚于开始的截止时间，或留空。',
  'event.checkedAt':'请填写带 UTC 偏移的最近核对时间。',
  'event.server':'填写区服时需要填写平台。',
  'event.cancellationReason':'请填写 1–500 字的公开取消说明。',
};
const timeHint='时间格式示例为 2026-11-22T18:00:00+08:00，也可填写 UTC 时间（Z）。';

export function CommunityEvents({login,expired}:{login:string;expired:()=>void}) {
  const [items,setItems]=useState<AdminCommunityEvent[]>([]);
  const [next,setNext]=useState<string|null>(null);
  const [editor,setEditor]=useState<Editor>();
  const [dirty,setDirty]=useState(false);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const [notice,setNotice]=useState('');

  function failed(cause:unknown) {
    if (cause instanceof AdminError && [401,412].includes(cause.status)) {expired();return;}
    if (cause instanceof ContractValidationError) {
      setError(validationMessages[cause.path]??'请检查活动必填信息和字数。');
      return;
    }
    const status=cause instanceof AdminError?cause.status:0;
    setError(status===409?'活动版本已更新，请刷新列表后重新编辑。'
      : status===400?'请核对来源和活动时间。核对时间不能晚于现在。'
      : status===403?'当前后台身份无法维护活动。':'活动操作未完成，请重试。');
  }

  async function load(after?:string) {
    setBusy(true);
    setError('');
    try {
      const page=await readCommunityEvents(login,after);
      setItems(previous=>after
        ? [...previous,...page.items.filter(item=>!previous.some(row=>row.id===item.id))] : page.items);
      setNext(page.nextCursor);
      if (!after) {setEditor(undefined);setDirty(false);setNotice('');}
    } catch (cause) {failed(cause);}
    finally {setBusy(false);}
  }

  useEffect(()=>{void load();},[login]);

  function select(selection:Editor) {
    setEditor(selection);setDirty(false);setError('');setNotice('');
  }

  function updated(saved:AdminCommunityEvent) {
    setEditor({id:saved.id,saved});
    setDirty(false);
    setItems(previous=>previous.some(item=>item.id===saved.id)
      ? previous.map(item=>item.id===saved.id?saved:item) : [saved,...previous]);
  }

  async function update(task:()=>Promise<AdminCommunityEvent>,message:string) {
    setBusy(true);setError('');setNotice('');
    try {updated(await task());setNotice(message);}
    catch (cause) {failed(cause);}
    finally {setBusy(false);}
  }

  function save(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editor || busy) return;
    const values=new FormData(event.currentTarget);
    const optional=(name:string)=>String(values.get(name)??'').trim()||null;
    let draft;
    try {
      draft=decodeCommunityEventInput({...Object.fromEntries(values),
        platform:optional('platform'),server:optional('server'),endsAt:optional('endsAt')});
    }
    catch (cause) {failed(cause);return;}
    void update(()=>saveCommunityEvent(login,editor.id,editor.saved?.version??0,draft),'活动草稿已保存。');
  }

  const saved=editor?.saved;
  const draft=saved?.draft;
  function cancel(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!saved || busy) return;
    let reason:string;
    try {reason=decodeCommunityEventCancellation(new FormData(event.currentTarget).get('reason'));}
    catch (cause) {failed(cause);return;}
    void update(()=>cancelCommunityEvent(login,saved.id,saved.version,reason),'活动已取消。');
  }
  return <section className="admin-panel audit-panel" aria-labelledby="community-events-title">
    <div className="section-heading"><h2 id="community-events-title">活动发布</h2>
      <button type="button" className="button secondary" disabled={busy}
        onClick={()=>void load()}>{dirty?'放弃未保存修改并刷新':'刷新活动'}</button>
    </div>
    {error && <p className="admin-feedback" role="alert">{error}</p>}
    {notice && <p className="admin-notice" role="status">{notice}</p>}
    <button type="button" className="button secondary" disabled={busy || dirty}
      onClick={()=>select({id:crypto.randomUUID()})}>新建活动</button>
    {items.length===0 && <p className="intro">{busy?'正在读取活动…':'暂无活动。'}</p>}
    <ul className="audit-list">{items.map(item=><li key={item.id}>
      <div className="audit-heading"><strong>{item.draft.title}</strong>
        <button type="button" className="button secondary" disabled={busy || dirty}
          onClick={()=>select({id:item.id,saved:item})}>{item.cancelledAt?'查看取消说明':'编辑活动'}</button>
      </div>
      <p className="review-line">{item.cancelledAt?'已取消':item.publishedVersion===null?'未发布':`已发布版本 ${item.publishedVersion}`}
        {!item.cancelledAt && item.publishedVersion!==item.version && ` · 草稿版本 ${item.version}`}</p>
    </li>)}</ul>
    {next && <button type="button" className="button secondary" disabled={busy} onClick={()=>void load(next)}>加载更多活动</button>}
    {saved?.cancelledAt && <div className="review-confirm"><strong>{saved.draft.title} · 已取消</strong>
      <p>{saved.cancellationReason}</p></div>}
    {editor && !saved?.cancelledAt && <form key={editor.id+':'+(saved?.version??0)} onSubmit={save} onChange={()=>setDirty(true)}>
      <fieldset disabled={busy} className="recommendation-fields">
        <legend>{saved?'编辑活动草稿':'新建活动草稿'}</legend>
        <label>标题<input name="title" defaultValue={draft?.title} maxLength={120} required/></label>
        <label>来源链接<input name="sourceUrl" type="url" defaultValue={draft?.sourceUrl} maxLength={2048} required/></label>
        <label>来源类型<select name="sourceKind" defaultValue={draft?.sourceKind??'COMMUNITY'}>
          <option value="COMMUNITY">社区来源</option><option value="OFFICIAL">游戏官方来源</option>
        </select></label>
        <label>适用版本<input name="gameVersion" defaultValue={draft?.gameVersion} maxLength={100} required/></label>
        <div className="recommendation-weights">
          <label>平台（留空表示全平台）<input name="platform" defaultValue={draft?.platform??''} maxLength={100}/></label>
          <label>区服（留空表示全区服）<input name="server" defaultValue={draft?.server??''} maxLength={100}/></label>
          <label>来源时区<input name="sourceTimeZone" defaultValue={draft?.sourceTimeZone} placeholder="Asia/Shanghai" required/></label>
        </div>
        <p className="field-help" id="event-time-hint">{timeHint}</p>
        {saved?.publishedVersion && <p className="field-help">修改活动时间并发布后，未投递的提醒会按新时间计算。</p>}
        <div className="recommendation-weights">
          <label>开始时间<input name="startsAt" defaultValue={draft?.startsAt} aria-describedby="event-time-hint" required/></label>
          <label>截止时间（待确认时留空）<input name="endsAt" defaultValue={draft?.endsAt??''} aria-describedby="event-time-hint"/></label>
          <label>最近核对时间<input name="checkedAt" defaultValue={draft?.checkedAt} aria-describedby="event-time-hint" required/></label>
        </div>
        <label>参与方式<textarea name="participation" rows={4} maxLength={3000} defaultValue={draft?.participation} required/></label>
        <div className="form-actions">
          <button className="button secondary">保存草稿</button>
          {saved && saved.publishedVersion!==saved.version && <button type="button" className="button primary" disabled={dirty}
            onClick={()=>void update(()=>publishCommunityEvent(login,saved.id,saved.version),'活动已发布。')}>发布已保存草稿</button>}
        </div>
      </fieldset>
    </form>}
    {saved?.publishedVersion && !saved.cancelledAt && <details key={saved.id} className="review-confirm">
      <summary>取消已发布活动</summary>
      <form onSubmit={cancel}>
        <p>取消后停止后续提醒，说明会公开展示并通过站内消息告知符合投递条件的订阅者。</p>
        <label className="review-reason-label">公开取消说明<textarea name="reason" rows={3} maxLength={500} required/></label>
        <div className="form-actions"><button className="button secondary" disabled={busy || dirty}>确认取消活动</button></div>
      </form>
    </details>}
  </section>;
}
