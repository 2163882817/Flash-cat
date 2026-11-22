import {PostBody} from './PostBody';
import {postDisplayTitle,POST_TYPE_LABELS} from '@lumi/contracts';
import {useEffect,useRef,useState} from 'react';
import {REPORT_REASONS,REPORT_STATES,REPORT_STATE_LABELS,decodePostReportDecision} from '@lumi/contracts';
import type {AdminReportCase,ReportState} from '@lumi/contracts';
import {AdminError,readReportCases,decideReportCase,readPostReviewImage} from './admin-client';
function ReportImage({id,login,position=0}:{id:string;login:string;position?:number}){
 const [url,setUrl]=useState(''),[error,setError]=useState('');
 useEffect(()=>{let active=true,objectUrl='';const controller=new AbortController();readPostReviewImage(id,login,controller.signal,position).then(blob=>{if(active){objectUrl=URL.createObjectURL(blob);setUrl(objectUrl);}}).catch(()=>{if(active)setError('无配图或配图暂不可读取，可在帖子审核中核对。');});return()=>{active=false;controller.abort();if(objectUrl)URL.revokeObjectURL(objectUrl);};},[id,login,position]);
 return url?<img className="post-review-image" src={url} alt="被举报帖子的安全配图"/>:<p className="intro">{error||'正在读取安全配图…'}</p>;
}
const message=(e:unknown)=>e instanceof AdminError&&[409,412].includes(e.status)?'案件或登录身份已变化，请刷新后重新核对。':e instanceof AdminError&&e.status===400?'请填写有效的处理状态和1—500字结果。':'举报处理暂未完成，结果输入已保留，请重试或先刷新核对。';
export function ReportReviews({login,expired}:{login:string;expired:()=>void}){
 const [state,setState]=useState<ReportState>('SUBMITTED'),[items,setItems]=useState<AdminReportCase[]>([]),[cursor,setCursor]=useState<string|null>(null),[busy,setBusy]=useState(true),[error,setError]=useState(''),[notice,setNotice]=useState('');
 const [selected,setSelected]=useState<AdminReportCase|null>(null),[decision,setDecision]=useState<ReportState>('PROCESSING'),[result,setResult]=useState('');
 const mounted=useRef(false),generation=useRef(0),working=useRef(false);
 async function load(filter:ReportState,next?:string,preserve=false){const ticket=++generation.current;setBusy(true);if(!preserve)setError('');setSelected(null);if(!next){setItems([]);setCursor(null);}
  try{const page=await readReportCases(filter,login,next);if(mounted.current&&ticket===generation.current){setItems(old=>next?[...old,...page.items]:page.items);setCursor(page.nextCursor);}}
  catch(e){if(mounted.current&&ticket===generation.current){if(e instanceof AdminError&&e.status===401)expired();else{setItems([]);setCursor(null);setError(message(e));}}}
  finally{if(mounted.current&&ticket===generation.current)setBusy(false);}
 }
 useEffect(()=>{mounted.current=true;void load('SUBMITTED');return()=>{mounted.current=false;generation.current++;};},[login]);
 async function decide(){if(!selected||working.current)return;let input:ReturnType<typeof decodePostReportDecision>;try{input=decodePostReportDecision({expectedVersion:selected.version,status:decision,result});}catch{setError('请填写1—500字的处理结果。');return;}
  working.current=true;const ticket=++generation.current;setBusy(true);setError('');setNotice('');let conflict=false;
  try{await decideReportCase(selected.id,input,login);if(mounted.current&&ticket===generation.current){setSelected(null);setResult('');setItems(old=>old.filter(item=>item.id!==selected.id));setNotice(input.status==='ACTIONED'?'帖子已隐藏，举报回执与审计已一并更新。':'举报状态及本人回执已更新。');}}
  catch(e){if(mounted.current&&ticket===generation.current){if(e instanceof AdminError&&e.status===401)expired();else{setError(message(e));conflict=e instanceof AdminError&&[409,412,404].includes(e.status);}}}
  finally{working.current=false;if(mounted.current&&ticket===generation.current){setBusy(false);if(conflict)void load(state,undefined,true);}}
 }
 let valid=false;if(selected)try{decodePostReportDecision({expectedVersion:selected.version,status:decision,result});valid=true;}catch{}
 return <section className="admin-panel audit-panel post-reports"><div className="section-heading"><div><h2>帖子举报处理</h2><p className="intro">同一帖子的举报聚合处理，提交举报不会自动隐藏。处理结果会显示在举报人的回执中，请勿填写内部信息或他人身份。</p></div><button className="button secondary" disabled={busy} onClick={()=>void load(state)}>刷新举报队列</button></div>
 <label className="post-review-filter">举报状态<select value={state} disabled={busy} onChange={e=>{const value=e.target.value as ReportState;setState(value);setNotice('');void load(value);}}>{REPORT_STATES.map(value=><option key={value} value={value}>{REPORT_STATE_LABELS[value]}</option>)}</select></label>
 {error&&<p className="admin-feedback" role="alert">{error}</p>}{notice&&<p className="admin-notice" role="status">{notice}</p>}
 {busy&&!items.length?<p role="status">正在读取举报…</p>:!items.length&&!error?<p className="intro">当前状态下暂无举报。</p>:<ol className="audit-list">{items.map(item=><li key={item.id}><div className="audit-heading"><strong>{postDisplayTitle(item)}</strong><span>{REPORT_STATE_LABELS[item.status]} · {item.count}份举报</span></div>
 <p className="review-line">{POST_TYPE_LABELS[item.type??'QUESTION']} · 举报针对修订 {item.revision}；当前公开修订 {item.publishedRevision??'无'}；最新修订 {item.latestRevision}。隐藏处置作用于整条帖子，包括当前公开版。</p><details><summary>核对被举报内容与最近20份说明</summary><div className="post-review-body"><PostBody body={item.body} document={item.document} image={id=><ReportImage id={item.reviewCaseId} login={login} position={item.images?.indexOf(id)}/>}/></div>{(item.images??[]).map((id,position)=>item.document?.blocks.some(b=>b.type==='image'&&b.mediaId===id)?null:<ReportImage key={id} id={item.reviewCaseId} login={login} position={position}/>)}<ol className="post-review-history">{item.submissions.map((submission,index)=><li key={index}><strong>{REPORT_REASONS[submission.reason]}</strong><p>{submission.details||'未附说明'}</p><p>{submission.evidence||'未附文字证据'}</p></li>)}</ol></details>
 {item.result&&<p className="review-line">最近处理结果：{item.result}</p>}{['SUBMITTED','PROCESSING'].includes(item.status)&&<button className="button secondary" disabled={busy} onClick={()=>{setSelected(item);setDecision(item.status==='SUBMITTED'?'PROCESSING':'ACTIONED');setResult('');}}>处理举报…</button>}
 {selected?.id===item.id&&<div className="review-confirm" role="group" aria-label="举报处理确认"><label>处理方式<select value={decision} disabled={busy} onChange={e=>setDecision(e.target.value as ReportState)}>{(item.status==='SUBMITTED'?['PROCESSING','ACTIONED','NO_VIOLATION','CLOSED']:['ACTIONED','NO_VIOLATION','CLOSED']).map(value=><option key={value} value={value}>{value==='ACTIONED'?'隐藏帖子并标记已处置':REPORT_STATE_LABELS[value as ReportState]}</option>)}</select></label><label className="review-reason-label">给举报人的处理结果<textarea value={result} maxLength={1000} rows={4} disabled={busy} onChange={e=>setResult(e.target.value)}/></label><p className="field-help">1—500字。{decision==='ACTIONED'?'确认后隐藏整条帖子及当前公开／最新修订，所有公开图文入口将不可读。':'本次不会改变帖子公开状态。'}</p><div className="form-actions"><button className="button secondary" disabled={busy} onClick={()=>setSelected(null)}>取消</button><button className="button primary" disabled={busy||!valid} onClick={()=>void decide()}>确认处理举报</button></div></div>}
 </li>)}</ol>}{cursor&&<button className="button secondary" disabled={busy} onClick={()=>void load(state,cursor)}>加载更多举报</button>}
 </section>;
}
