import {useEffect,useRef,useState} from 'react';
import {decodeCatalogPublishInput} from '@lumi/contracts';
import type {CatalogEditSubmission,CatalogPublicationState,CatalogPublishInput} from '@lumi/contracts';
import {AdminError,readCatalogPublication,publishCatalogEdit} from './admin-client';
const stamp=(v:string)=>new Intl.DateTimeFormat('zh-CN',{timeZone:'Asia/Shanghai',dateStyle:'medium',timeStyle:'short'}).format(new Date(v));
const unavailable={NOT_APPROVED:'本次修订尚未通过独立复核，不能发布。',STALE_SOURCE:'来源已更新，请基于新来源重新提交和复核。',SUPERSEDED:'已有较新提交，请重新核对最新修订。',PUBLISHED:'本次修订已有发布记录。',ELIGIBLE:'本次修订已通过独立复核，可发布基础资料。'};
export function CatalogPublicationPanel({submission:s,login,expired}:{submission:CatalogEditSubmission;login:string;expired:()=>void}){
 const [state,setState]=useState<CatalogPublicationState|null>(null),[busy,setBusy]=useState(true),[error,setError]=useState(''),[reason,setReason]=useState(''),[attempt,setAttempt]=useState<CatalogPublishInput|null>(null),[failed,setFailed]=useState(false),[blocked,setBlocked]=useState(false),[conflict,setConflict]=useState(false);
 const mounted=useRef(false),ticket=useRef(0),sending=useRef(false);
 function denied(e:unknown){if(e instanceof AdminError&&[401,403,412].includes(e.status)){setBlocked(true);setState(null);setAttempt(null);setReason('');expired();return true;}return false;}
 async function load(){const current=++ticket.current;setBusy(true);setState(null);setError('');setReason('');setAttempt(null);setFailed(false);setConflict(false);try{const next=await readCatalogPublication(login,s.id);if(mounted.current&&ticket.current===current)setState(next);}catch(e){if(mounted.current&&ticket.current===current&&!denied(e))setError('暂时无法核对发布状态，请重试。');}finally{if(mounted.current&&ticket.current===current)setBusy(false);}}
 useEffect(()=>{mounted.current=true;void load();return()=>{mounted.current=false;ticket.current++;};},[s.id,login]);
 async function publish(){if(!attempt||sending.current||conflict)return;const current=++ticket.current;sending.current=true;setBusy(true);setError('');try{const next=await publishCatalogEdit(login,s.id,attempt);if(mounted.current&&ticket.current===current){setState(next);setAttempt(null);setReason('');setFailed(false);}}catch(e){if(mounted.current&&ticket.current===current&&!denied(e)){setFailed(true);const changed=e instanceof AdminError&&e.status===409;setConflict(changed);setError(changed?'来源、提交或发布状态已变化，请重新核对发布状态。':'发布结果尚未确认，已保留原发布说明，请原样重试。');}}finally{sending.current=false;if(mounted.current&&ticket.current===current)setBusy(false);}}
 if(blocked)return <p role="alert">当前身份无法发布资料，请重新确认后台身份。</p>;
 const p=state?.publication;
 return <section className="catalog-publication" aria-label="资料发布"><h4>发布基础资料</h4><p className="field-help">发布将切换社区“已发布资料”列表与详情中的基础资料。BWIKI 导入快照保留独立浏览入口。</p>
 {busy&&<p role="status">正在核对资料发布…</p>}{error&&<div className="catalog-message catalog-edit-error" role="alert"><strong>发布状态需要核对</strong><p>{error}</p></div>}
 {state&&!p&&<p>{unavailable[state.eligibility]}</p>}
 {p&&<div className="catalog-edit-receipt" aria-label="资料发布回执"><h4>{p.id===state.currentPublicationId?'当前已发布':'曾发布，已有后续版本'}</h4><p>提交版本 {p.version} · 来源修订 {p.baseRevisionNo}</p><p>发布人：{p.publishedBy} · {stamp(p.createdAt)}</p><p>发布说明：{p.reason}</p></div>}
 {state?.eligibility==='ELIGIBLE'&&!p&&<form onSubmit={event=>{event.preventDefault();if(attempt){void publish();return;}try{setAttempt(decodeCatalogPublishInput({expectedVersion:s.version,baseRevisionNo:s.baseRevisionNo,expectedPublicationId:state.currentPublicationId,reason}));setError('');}catch{setError('请填写1至1000字的发布说明。');}}}>
 <fieldset className="catalog-review-decision" disabled={busy||!!attempt}><legend>发布说明</legend><label>发布说明（必填，最多1000字）<textarea required maxLength={2000} rows={3} value={reason} onChange={e=>setReason(e.target.value)}/></label></fieldset>
 {attempt&&<div className="catalog-review-confirm" role="group" aria-label="确认资料发布"><p>确认发布「{s.fields.name}」提交版本 {s.version}？本次发布记录保存后不能改写。</p><p>发布说明：{attempt.reason}</p>{!failed&&<button type="button" className="button secondary" disabled={busy} onClick={()=>setAttempt(null)}>返回修改发布说明</button>}</div>}
 <div className="form-actions"><button className="button primary" disabled={busy||conflict}>{busy?'正在保存…':failed?'原样重试发布':attempt?'确认发布资料':'核对并准备发布'}</button></div></form>}
 <button type="button" className="button secondary" disabled={busy} onClick={()=>void load()}>重新核对发布状态</button><p className="field-help">重新核对、切换修订或刷新会清空未提交的发布说明。</p>
 </section>;
}
