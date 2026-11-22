import {useEffect,useRef,useState} from 'react';
import {RefreshCw,Search,ExternalLink} from 'lucide-react';
import type {CatalogCandidateDetail,CatalogCandidateSummary} from '@lumi/contracts';
import {AdminError,readCatalogCandidates,readCatalogCandidate,readCatalogHistory} from './admin-client';
import './catalog-candidates.css';
const time=(v:string)=>new Intl.DateTimeFormat('zh-CN',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit'}).format(new Date(v));
const show=(v:string|number|null|undefined)=>v===null||v===undefined||v===''?'暂无核实资料':v;
export function CatalogCandidates({login,expired}:{login:string;expired:()=>void}){
 const [input,setInput]=useState(''),[q,setQ]=useState(''),[items,setItems]=useState<CatalogCandidateSummary[]>([]),[cursor,setCursor]=useState<string|null>(null),[busy,setBusy]=useState(true),[error,setError]=useState(''),[blocked,setBlocked]=useState(false);
 const [id,setId]=useState<string|null>(null),[revision,setRevision]=useState<number>(),[detail,setDetail]=useState<CatalogCandidateDetail|null>(null),[detailBusy,setDetailBusy]=useState(false),[detailError,setDetailError]=useState(''),[retry,setRetry]=useState(0);
 const [history,setHistory]=useState<CatalogCandidateSummary[]>([]),[historyCursor,setHistoryCursor]=useState<string|null>(null),[historyBusy,setHistoryBusy]=useState(false),[historyError,setHistoryError]=useState('');
 const mounted=useRef(false),listTicket=useRef(0),detailTicket=useRef(0),historyTicket=useRef(0),selected=useRef<string|null>(null),detailPanel=useRef<HTMLDivElement>(null);
 function failure(e:unknown,message:string){if(e instanceof AdminError&&[401,403,412].includes(e.status)){setItems([]);setId(null);setDetail(null);setHistory([]);setBlocked(true);if(e.status!==403)expired();return '当前身份无法读取资料，请重新确认后台身份。';}return message;}
 async function load(query:string,next?:string){const ticket=++listTicket.current;setBusy(true);setError('');if(!next){setItems([]);setCursor(null);setId(null);setDetail(null);setHistory([]);}try{const page=await readCatalogCandidates(login,query,next);if(mounted.current&&ticket===listTicket.current){setItems(old=>next?[...old,...page.items.filter(v=>!old.some(p=>p.id===v.id))]:page.items);setCursor(page.nextCursor);}}catch(e){if(mounted.current&&ticket===listTicket.current)setError(failure(e,'资料列表暂不可用，请重试。'));}finally{if(mounted.current&&ticket===listTicket.current)setBusy(false);}}
 async function loadHistory(entryId:string,next?:string){const ticket=++historyTicket.current;setHistoryBusy(true);setHistoryError('');try{const page=await readCatalogHistory(login,entryId,next);if(mounted.current&&selected.current===entryId&&ticket===historyTicket.current){setHistory(old=>next?[...old,...page.items.filter(v=>!old.some(p=>p.revisionNo===v.revisionNo))]:page.items);setHistoryCursor(page.nextCursor);}}catch(e){if(mounted.current&&selected.current===entryId&&ticket===historyTicket.current)setHistoryError(failure(e,'版本历史暂不可用，请重试。'));}finally{if(mounted.current&&selected.current===entryId&&ticket===historyTicket.current)setHistoryBusy(false);}}
 useEffect(()=>{mounted.current=true;void load('');return()=>{mounted.current=false;listTicket.current++;detailTicket.current++;historyTicket.current++;};},[login]);
 useEffect(()=>{selected.current=id;historyTicket.current++;setHistory([]);setHistoryCursor(null);setHistoryError('');if(id)void loadHistory(id);},[id]);
 useEffect(()=>{
  const ticket=++detailTicket.current;setDetail(null);setDetailError('');if(!id){setDetailBusy(false);return;}setDetailBusy(true);
  void readCatalogCandidate(login,id,revision).then(value=>{if(mounted.current&&ticket===detailTicket.current){setDetail(value);if(window.matchMedia('(max-width:760px)').matches)requestAnimationFrame(()=>{if(mounted.current&&ticket===detailTicket.current)detailPanel.current?.scrollIntoView({block:'start'});});}}).catch(e=>{if(mounted.current&&ticket===detailTicket.current)setDetailError(failure(e,e instanceof AdminError&&e.status===404?'该条资料或版本已不可读取，请刷新列表。':'资料详情暂不可用，请重试。'));}).finally(()=>{if(mounted.current&&ticket===detailTicket.current)setDetailBusy(false);});
  return()=>{detailTicket.current++;};
 },[id,revision,retry,login]);
 const visible=detail?.entry.id===id&&(revision===undefined?detail.entry.revisionNo===detail.currentRevisionNo:detail.entry.revisionNo===revision)?detail:null;
 return <section className="admin-panel catalog-review" aria-labelledby="catalog-review-title">
  <div className="catalog-review-heading"><div><p className="eyebrow">资料管理</p><h2 id="catalog-review-title">资料来源核对</h2><p className="field-help">导入候选尚未复核发布。先核对条目、来源与历史版本。</p></div><button className="button secondary" disabled={busy||blocked} onClick={()=>void load(q)}><RefreshCw size={16}/>刷新列表</button></div>
  {blocked?<div className="catalog-message" role="alert"><p>当前身份无法读取资料。</p><button className="button secondary" onClick={expired}>重新确认身份</button></div>:<>
  <form className="catalog-search" onSubmit={e=>{e.preventDefault();const query=input.trim();setQ(query);void load(query);}}><label htmlFor="catalog-query">查找资料<input id="catalog-query" value={input} maxLength={160} placeholder="名称、链接别名或资料 ID" onChange={e=>setInput(e.target.value)}/></label><button className="button primary" disabled={busy||[...input].length>80}><Search size={16}/>查找</button></form>
  {error&&<div className="catalog-message" role="alert"><p>{error}</p><button className="button secondary" disabled={busy} onClick={()=>void load(q,cursor??undefined)}>重试列表</button></div>}
  <div className="catalog-workspace"><div className="catalog-candidate-list" aria-label="资料候选列表" aria-busy={busy}>
   {!busy&&!error&&items.length===0&&<p className="intro">{q?'没有匹配的资料，请调整查找内容。':'还没有导入资料候选。'}</p>}
   <ol>{items.map(item=><li key={item.id}><button type="button" className="catalog-candidate" aria-pressed={id===item.id} aria-controls="catalog-candidate-detail" onClick={()=>{setRevision(undefined);setId(item.id);}}><strong>{item.name}</strong><span>修订 {item.revisionNo}{item.retired?' · 来源已标记下架':''}</span><small>来源检查 {time(item.checkedAt)}</small></button></li>)}</ol>
   {busy&&<p role="status" className="field-help">正在读取资料…</p>}{cursor&&<button className="button secondary" disabled={busy} onClick={()=>void load(q,cursor)}>加载更多资料</button>}
  </div><div className="catalog-candidate-detail" id="catalog-candidate-detail" ref={detailPanel} aria-live="polite" aria-busy={detailBusy}>
   {!id&&<div className="catalog-detail-empty"><h3>选择一条资料</h3><p>查看来源内容、素材依据和修订历史。</p></div>}
   {id&&detailBusy&&<p role="status">正在读取所选版本…</p>}
   {id&&detailError&&<div className="catalog-message" role="alert"><p>{detailError}</p><button className="button secondary" onClick={()=>setRetry(v=>v+1)}>重试详情</button></div>}
   {id&&<details className="catalog-history"><summary>修订历史</summary>{historyError&&<div className="catalog-message" role="alert"><p>{historyError}</p><button className="button secondary" disabled={historyBusy} onClick={()=>void loadHistory(id,historyCursor??undefined)}>重试历史</button></div>}
    <ol>{history.filter(item=>item.id===id).map((item,index)=><li key={item.revisionNo}><button className="catalog-version" aria-pressed={visible?.entry.revisionNo===item.revisionNo} onClick={event=>{setRevision(item.revisionNo);const panel=event.currentTarget.closest('details');if(panel)panel.open=false;detailPanel.current?.scrollIntoView({block:'start'});}}><strong>修订 {item.revisionNo}{index===0?' · 当前候选':''}</strong><span>源页面版本 {item.sourceRevision}</span><small>{time(item.checkedAt)}</small></button></li>)}</ol>{historyBusy&&<p role="status">正在读取版本历史…</p>}{historyCursor&&<button className="button secondary" disabled={historyBusy} onClick={()=>void loadHistory(id,historyCursor)}>更早版本</button>}
   </details>}
   {visible&&<CatalogEditPanel key={visible.entry.id+'-'+visible.entry.revisionNo} source={visible} login={login} expired={expired}/>}
   {visible&&<CandidateDetail item={visible}/>}

  </div></div></>}
 </section>;
}
function CandidateDetail({item}:{item:CatalogCandidateDetail}){
 const f=item.fields,stats=f.stats,matchups=f.matchups;
 return <div className="catalog-detail-content"><header><p className="eyebrow">{item.entry.revisionNo===item.currentRevisionNo?'当前候选':'历史候选'} · 修订 {item.entry.revisionNo}</p><h3>{item.entry.name}</h3>{item.entry.retired&&<p className="field-help">来源已将此条目标记为下架。</p>}</header>
 <dl className="catalog-facts"><div><dt>属性</dt><dd>{show(f.attributes.join(' / '))}</dd></div><div><dt>阶段</dt><dd>{show(f.stage)}</dd></div><div><dt>类别</dt><dd>{show(f.category)}</dd></div><div><dt>工作</dt><dd>{show(f.jobs?.join(' / '))}</dd></div><div className="catalog-wide"><dt>获取方式</dt><dd>{show(f.acquisition)}</dd></div></dl>
 <section><h4>来源与检查时间</h4><p><a className="catalog-source-link" href={item.entry.sourceUrl} target="_blank" rel="noreferrer">BWIKI 原页 · 页面 {item.sourcePageId}<ExternalLink size={14}/></a></p><p className="catalog-source-address">{item.entry.sourceUrl}</p><dl className="catalog-facts"><div><dt>源页面版本</dt><dd>{item.entry.sourceRevision}</dd></div><div><dt>源页面更新时间</dt><dd>{item.sourceUpdatedAt?time(item.sourceUpdatedAt):'暂无核实资料'}</dd></div><div><dt>本修订来源检查</dt><dd>{time(item.entry.checkedAt)}</dd></div><div><dt>最近快照检查</dt><dd>{time(item.lastSeenAt)}</dd></div></dl><p className="field-help">时间均为北京时间。最近检查可能未产生内容修订。</p><p className="field-help">链接别名：{item.aliases.join(' / ')}</p></section>
 <section><h4>基础数值</h4><dl className="catalog-facts">{(['attack','defense','health','work'] as const).map((key,index)=><div key={key}><dt>{['攻击','防御','生命','工作'][index]}</dt><dd>{show(stats?.[key])}</dd></div>)}</dl></section>
 <section><h4>属性关系</h4><dl className="catalog-facts">{(['strongAgainst','resistedBy','weakAgainst','resists'] as const).map((key,index)=><div key={key}><dt>{['克制','被抵抗','被克制','抵抗'][index]}</dt><dd>{show(matchups?.[key])}</dd></div>)}</dl></section>
 <section><h4>技能</h4>{f.skills?.length?<ul className="catalog-skills">{f.skills.map((skill,index)=><li key={index}><h5>{skill.name}</h5><p className="field-help">{skill.category} · 属性 {show(skill.attribute)} · 能量 {show(skill.energy)} · 威力 {show(skill.power)}</p><p>{show(skill.description)}</p></li>)}</ul>:<p className="field-help">暂无核实资料</p>}</section>
 <section><h4>进化来源记录</h4>{f.evolutions?.length?<><p className="field-help">保留原图链与等级，不据图片推断目标或分支。</p><ol className="catalog-evolutions">{f.evolutions.map((value,index)=><li key={index}><a href={value.sourceUrl} target="_blank" rel="noreferrer">原图 {index+1}</a><span>下一阶段等级：{show(value.nextLevel)}</span></li>)}</ol></>:<p className="field-help">暂无核实资料</p>}</section>
 <details className="catalog-media"><summary>素材来源与文件校验（{item.media.length}）</summary><ul>{item.media.map((media,index)=><li key={index}><strong>{media.label}</strong><a href={media.sourceUrl} target="_blank" rel="noreferrer">查看原图来源</a><span className="catalog-source-address">{media.sourceUrl}</span><span>{media.width} × {media.height}</span><code>SHA-256 {media.sha256}</code></li>)}</ul></details>
 </div>;
}

import {CatalogEditPanel} from './CatalogEditPanel';
