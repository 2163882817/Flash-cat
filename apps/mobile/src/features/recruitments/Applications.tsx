import {useEffect, useRef, useState} from 'react';
import type {FormEvent} from 'react';
import type {ApplicationStatus, RecruitmentApplication, RecruitmentApplicationReceipt, RecruitmentApplications} from '@lumi/contracts';
import {authenticatedWrite, AuthError} from '../auth/auth-client';
import {Collaboration} from './Collaboration';

const labels: Record<ApplicationStatus,string> = {
  PENDING:'待审批', APPROVED:'已通过', REJECTED:'已拒绝',
  WITHDRAWN:'已撤销', LEFT:'已退出', REMOVED:'已移除', INVALID:'招募失效',
};
const date = new Intl.DateTimeFormat('zh-CN', {dateStyle:'medium', timeStyle:'short'});

export function Applications({id, owner, open, closed, refreshDetail}: {id:string;owner:string;open:boolean;closed:boolean;refreshDetail:()=>void}) {
  const [page,setPage] = useState<RecruitmentApplications>();
  const [pageError,setPageError] = useState('');
  const [error,setError] = useState('');
  const [busy,setBusy] = useState(false);
  const [grant,setGrant] = useState(false);
  const [reload,setReload] = useState(0);
  const [filter,setFilter] = useState('');
  const pending = useRef<AbortController | null>(null);
  const retryKeys = useRef(new Map<string,string>());
  const path = 'recruitments/' + encodeURIComponent(id) + '/applications';

  async function read(signal:AbortSignal,cursor?:string) {
    const params = new URLSearchParams();
    if (cursor) params.set('after',cursor);
    if (open && filter) params.set('state',filter);
    const response = await fetch('/api/v1/' + path + (params.size ? '?'+params : ''),
      {cache:'no-store',headers:{'X-Expected-Account':owner},signal});
    if (!response.ok) {
      if (!signal.aborted && [401,403,404,412].includes(response.status)) setPage(undefined);
      throw new AuthError(response.status);
    }
    const result = await response.json();
    if (signal.aborted) return;
    const data = result.data as RecruitmentApplications;
    if (document.visibilityState==='hidden') return;
    setPage(previous => cursor && previous ? {...data,items:[...previous.items,...data.items]} : data);
  }

  useEffect(() => {
    const controller = new AbortController();
    setPageError('');
    void read(controller.signal).catch(() => {if (!controller.signal.aborted) setPageError('暂时无法读取报名。');});
    return () => controller.abort();
  },[path,owner,open,filter,reload]);
  useEffect(() => () => pending.current?.abort(), []);
  useEffect(() => {
    const refreshPrivateData = () => {
      setPage(previous => previous && {...previous,hostGrant:undefined,
        items:previous.items.map(entry=>({...entry,roleName:null,uid:null}))});
      if (document.visibilityState==='visible') setReload(value=>value+1);
    };
    document.addEventListener('visibilitychange',refreshPrivateData);
    window.addEventListener('pageshow',refreshPrivateData);
    return () => {
      document.removeEventListener('visibilitychange',refreshPrivateData);
      window.removeEventListener('pageshow',refreshPrivateData);
    };
  },[]);

  async function run(task:(signal:AbortSignal)=>Promise<void>) {
    if (pending.current) return;
    const controller = new AbortController();
    pending.current = controller;
    setBusy(true);
    setError('');
    try {
      await task(controller.signal);
    } catch (cause) {
      if (controller.signal.aborted) return;
      const status = cause instanceof AuthError ? cause.status : 0;
      setError(status === 429 ? '撤回或退出 10 分钟后可重新报名。'
        : status === 409 ? '报名状态已变化、名额已满或招募已结束。请刷新后重试。'
        : status === 403 ? '当前无法进行该报名操作。'
        : '暂未确认操作结果。可以重试原操作，或刷新报名状态核对。');
    } finally {
      pending.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  function change(body:{action:string;version:number;applicationId?:string;note?:string;roleName?:string;uid?:string}) {
    void run(async signal => {
      const request = JSON.stringify(body);
      const key = retryKeys.current.get(request) ?? crypto.randomUUID();
      retryKeys.current.set(request,key);
      try {
        const receipt=await authenticatedWrite<RecruitmentApplicationReceipt>('POST',path,body,key,owner,undefined,{signal});
        if (!signal.aborted) setPage(previous=>previous && !previous.owner
          ? {...previous,items:previous.items.map(item=>item.id===receipt.id
            ? {...item,...receipt,...((body.action==='revokeGrant' || body.action==='withdraw' || body.action==='leave')
              ? {roleName:null,uid:null} : {})} : item)} : previous);
      } catch (cause) {
        if (cause instanceof AuthError && cause.status > 0 && cause.status < 500) retryKeys.current.delete(request);
        throw cause;
      }
      retryKeys.current.delete(request);
      if (signal.aborted) return;
      refreshDetail();
      setReload(value => value+1);
    });
  }

  function apply(event:FormEvent<HTMLFormElement>, item?:RecruitmentApplication) {
    event.preventDefault();
    const values = new FormData(event.currentTarget);
    const note = String(values.get('note') ?? '').trim();
    const roleName = String(values.get('roleName') ?? '').trim();
    const uid = String(values.get('uid') ?? '').trim();
    if (!note || [...note].length > 300 || [...roleName].length > 64 || [...uid].length > 64) {
      setError('请填写 1–300 字说明，角色名和 UID 各最多 64 字。');
      return;
    }
    change({action:'apply',version:item?.version ?? 0,note,...(grant && roleName ? {roleName} : {}),...(grant && uid ? {uid} : {})});
  }

  const item = page?.items[0];
  const hostGrant = !closed && (page?.owner || item?.status==='APPROVED') ? page?.hostGrant : undefined;
  function changeHostGrant(values?:FormData) {
    if (!hostGrant) return;
    const roleName = String(values?.get('roleName') ?? '').trim();
    const uid = String(values?.get('uid') ?? '').trim();
    if (values && !roleName && !uid) {
      setError('请填写角色名或 UID。');
      return;
    }
    void run(async signal=>{
      const next=await authenticatedWrite<{version:number}>('POST','recruitments/'+encodeURIComponent(id)+'/contact',
        {version:hostGrant.version,...(roleName && {roleName}),...(uid && {uid})},undefined,owner,undefined,{signal});
      if (signal.aborted) return;
      if (document.visibilityState!=='hidden') {
        setPage(previous=>previous && {...previous,hostGrant:{...next,roleName:roleName||null,uid:uid||null}});
      }
      setReload(value=>value+1);
    });
  }
  const retry = () => {setError(''); setReload(value => value+1); refreshDetail();};
  const canReapply = item?.status === 'WITHDRAWN' || item?.status === 'LEFT';
  return <><section className="recruitment-management" aria-label="招募报名">
    <h2>{page?.owner ? '报名审批' : '报名'}</h2>
    {pageError && <p role="alert">{pageError}</p>}
    {!page && !pageError && <p role="status">正在读取报名…</p>}
    {page?.owner && hostGrant && <details>
      <summary>向本次招募成员授权角色资料</summary>
      <form key={hostGrant.version} className="recruitment-fields" onSubmit={event=>{
        event.preventDefault();
        changeHostGrant(new FormData(event.currentTarget));
      }}>
        <label>角色名（选填）<input name="roleName" defaultValue={hostGrant.roleName??''} maxLength={64}/></label>
        <label>UID（选填）<input name="uid" defaultValue={hostGrant.uid??''} maxLength={64}/></label>
        <div className="recruitment-actions recruitment-wide">
          <button className="button secondary" disabled={busy}>授权已加入成员查看</button>
          {(hostGrant.roleName || hostGrant.uid) && <button type="button" className="button secondary"
            disabled={busy} onClick={()=>changeHostGrant()}>撤回角色资料授权</button>}
        </div>
      </form>
    </details>}
    {page?.owner && <div className="recruitment-list">
      {open && <div className="recruitment-fields"><label>筛选申请<select value={filter} disabled={busy}
        onChange={event=>{setFilter(event.target.value);setPage({...page,items:[],nextCursor:null});}}>
        <option value="">全部申请</option><option value="PENDING">待审批</option><option value="APPROVED">已通过</option>
      </select></label></div>}
      {page.items.length === 0 && <p>暂无报名。</p>}
      {page.items.map(entry => <article key={entry.id} className="recruitment-application">
        <strong>{entry.nickname ?? '营地玩家'} · {labels[entry.status]}</strong>
        <p className="recruitment-description">{entry.note}</p>
        {entry.roleName && <p>授权角色名 {entry.roleName}</p>}
        {entry.uid && <p>授权 UID {entry.uid}</p>}
        {open && entry.status === 'PENDING' && <div className="recruitment-actions">
          <button className="button primary" disabled={busy} onClick={() => change({action:'approve',applicationId:entry.id,version:entry.version})}>通过</button>
          <button className="button secondary" disabled={busy} onClick={() => change({action:'reject',applicationId:entry.id,version:entry.version})}>拒绝</button>
        </div>}
        {!closed && entry.status==='APPROVED' && <button className="button secondary" disabled={busy}
          onClick={() => change({action:'remove',applicationId:entry.id,version:entry.version})}>移除成员</button>}
      </article>)}
      {page.nextCursor && <button className="button secondary" disabled={busy} onClick={() => void run(signal => read(signal,page.nextCursor!))}>加载更多报名</button>}
    </div>}
    {page && !page.owner && <>
      {hostGrant?.roleName && <p>发起人授权角色名 {hostGrant.roleName}</p>}
      {hostGrant?.uid && <p>发起人授权 UID {hostGrant.uid}</p>}
      {item && <div>
        <p role="status">我的报名 · {labels[item.status]}</p>
        <p className="recruitment-description">{item.note}</p>
        {open && item.status === 'PENDING' && <button className="button secondary" disabled={busy} onClick={() => change({action:'withdraw',version:item.version})}>撤回报名</button>}
        {!closed && item.status === 'APPROVED' && <button className="button secondary" disabled={busy} onClick={() => change({action:'leave',version:item.version})}>退出招募</button>}
        {!closed && (item.roleName || item.uid) && <button className="button secondary" disabled={busy}
          onClick={() => change({action:'revokeGrant',version:item.version})}>撤回角色资料授权</button>}
        <details><summary>状态历史</summary><ol>{item.history.map(event =>
          <li key={event.version}>{labels[event.status]} · {date.format(new Date(event.createdAt))}</li>)}</ol></details>
        {open && canReapply && item.retryAt && <p className="fine-print">可重报时间 {date.format(new Date(item.retryAt))}</p>}
      </div>}
      {page.canApply && open && (!item || canReapply) && <form className="recruitment-fields" onSubmit={event => apply(event,item)}>
        <label className="recruitment-wide">报名说明<textarea name="note" required rows={3} placeholder="最多 300 字"/></label>
        <label className="recruitment-consent recruitment-wide"><input type="checkbox" checked={grant} onChange={event => setGrant(event.target.checked)}/>授权发起人查看本次填写的角色资料</label>
        {grant && <>
          <label>角色名（选填）<input name="roleName"/></label>
          <label>UID（选填）<input name="uid"/></label>
        </>}
        <div className="recruitment-wide"><button className="button primary" disabled={busy} type="submit">{item ? '重新报名' : '提交报名'}</button></div>
      </form>}
    </>}
    {error && <p role="alert">{error}</p>}
    {page && <button className="text-button" disabled={busy} onClick={retry}>刷新报名状态</button>}
    {pageError && !page && <button className="button secondary" onClick={retry}>重试</button>}
  </section>
  {!closed && (page?.owner || item?.status==='APPROVED') && <Collaboration id={id} viewer={owner}/>}
  </>;
}
