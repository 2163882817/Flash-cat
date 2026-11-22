import {useEffect,useRef,useState} from 'react';
import type {FormEvent} from 'react';
import type {RecruitmentMember,RecruitmentMessagePage,RecruitmentMessageStatus} from '@lumi/contracts';
import {authenticatedWrite,AuthError} from '../auth/auth-client';

const labels:Record<RecruitmentMessageStatus,string>={
  PENDING_REVIEW:'待审核',PUBLISHED:'已发布',REJECTED:'未通过',HIDDEN:'已隐藏',
};
const time=new Intl.DateTimeFormat('zh-CN',{dateStyle:'medium',timeStyle:'short'});

export function Collaboration({id,viewer}:{id:string;viewer:string}) {
  const path='recruitments/'+encodeURIComponent(id);
  const [members,setMembers]=useState<RecruitmentMember[]>();
  const [page,setPage]=useState<RecruitmentMessagePage>();
  const [error,setError]=useState('');
  const [body,setBody]=useState('');
  const [busy,setBusy]=useState(false);
  const operation=useRef<{body:string;key:string}|undefined>(undefined);
  const reading=useRef<AbortController|null>(null);
  const writing=useRef<AbortController|null>(null);

  async function get<T>(suffix:string,signal:AbortSignal):Promise<T> {
    const response=await fetch('/api/v1/'+path+suffix,{cache:'no-store',signal,headers:{'X-Expected-Account':viewer}});
    if (!response.ok) throw new AuthError(response.status);
    return (await response.json()).data as T;
  }

  async function refresh(cursor?:string,clear=false) {
    reading.current?.abort();
    const controller=new AbortController();
    reading.current=controller;
    if (clear) {setMembers(undefined);setPage(undefined);}
    try {
      const [roster,messages]=await Promise.all([
        get<{items:RecruitmentMember[]}>('/members',controller.signal),
        get<RecruitmentMessagePage>('/messages'+(cursor?'?after='+encodeURIComponent(cursor):''),controller.signal),
      ]);
      if (controller.signal.aborted) return;
      setMembers(roster.items);
      setPage(previous=>cursor && previous?{...messages,items:[...previous.items,...messages.items]}:messages);
    } catch (cause) {
      if (controller.signal.aborted) return;
      setMembers(undefined);
      setPage(undefined);
      if (!(cause instanceof AuthError && [401,404,412].includes(cause.status))) setError('暂时无法读取成员协作。');
    } finally {
      if (reading.current===controller) reading.current=null;
    }
  }

  useEffect(()=>{
    void refresh();
    const onVisibility=()=>{
      if (document.visibilityState==='visible') void refresh(undefined,true);
      else {reading.current?.abort();setMembers(undefined);setPage(undefined);}
    };
    const interval=window.setInterval(()=>{
      if (document.visibilityState==='visible' && !reading.current && !writing.current) void refresh();
    },20_000);
    document.addEventListener('visibilitychange',onVisibility);
    return ()=>{reading.current?.abort();writing.current?.abort();window.clearInterval(interval);document.removeEventListener('visibilitychange',onVisibility);};
  },[id,viewer]);

  async function submit(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (writing.current) return;
    const text=body.trim();
    if (!text || [...text].length>500) {setError('请填写 1–500 字留言。');return;}
    const key=operation.current?.body===text?operation.current.key:crypto.randomUUID();
    operation.current={body:text,key};
    const controller=new AbortController();
    writing.current=controller;
    setError('');
    setBusy(true);
    try {
      await authenticatedWrite('POST',path+'/messages',{body:text},key,viewer,undefined,{signal:controller.signal});
      if (controller.signal.aborted) return;
      operation.current=undefined;
      setBody('');
      await refresh();
    } catch (cause) {
      if (controller.signal.aborted) return;
      if (cause instanceof AuthError && [401,404,412].includes(cause.status)) {setPage(undefined);setMembers(undefined);}
      else setError('留言未确认提交。可以重试原内容。');
    } finally {
      writing.current=null;
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  if (!page || !members) return error?<p role="alert">{error} <button className="text-button" onClick={()=>{setError('');void refresh();}}>重试</button></p>:null;
  return <section className="recruitment-management" aria-label="成员协作">
    <h2>成员协作</h2>
    <h3>已加入成员（{members.length}）</h3>
    <ul className="recruitment-member-list">{members.map((member,index)=><li key={index}>{member.nickname}{member.host?'（发起人）':''}</li>)}</ul>
    <h3>招募留言</h3>
    <form className="recruitment-fields" onSubmit={submit}>
      <label className="recruitment-wide">写留言<textarea required rows={3} value={body} disabled={busy}
        onChange={event=>setBody(event.target.value)} placeholder="留言通过审核后，其他成员可见"/></label>
      <div className="recruitment-actions recruitment-wide">
        <button className="button primary" type="submit" disabled={busy}>提交审核</button>
        <button className="button secondary" type="button" disabled={busy} onClick={()=>{setError('');void refresh();}}>刷新留言</button>
      </div>
    </form>
    {error && <p role="alert">{error}</p>}
    {!page.items.length && <p>暂无留言。</p>}
    <div className="recruitment-list">{page.items.map(item=><article className="recruitment-application" key={item.id}>
      <strong>{item.nickname}{item.own?' · '+labels[item.status]:''}</strong>
      <p className="fine-print">{time.format(new Date(item.createdAt))}</p>
      <p className="recruitment-description">{item.body}</p>
      {item.decisionReason && item.status!=='PUBLISHED' && <p className="fine-print">处理说明 {item.decisionReason}</p>}
    </article>)}</div>
    {page.nextCursor && <button className="text-button" onClick={()=>void refresh(page.nextCursor!)}>更早留言</button>}
  </section>;
}
