import {useEffect,useRef,useState} from 'react';
import {RefreshCw} from 'lucide-react';
import {CATALOG_CORRECTION_FIELDS,CATALOG_CORRECTION_STATES,decodeCatalogCorrectionDecisionInput} from '@lumi/contracts';
import type {AdminCatalogCorrection,CatalogCorrectionDecisionInput,CatalogCorrectionDecisionState,CatalogCorrectionReceipt,CatalogEditFields} from '@lumi/contracts';
import {AdminError,readAdminCatalogCorrections,readAdminCatalogCorrection,decideAdminCatalogCorrection} from './admin-client';
import './catalog-candidates.css';
import './catalog-corrections.css';

const stamp=(value:string)=>new Intl.DateTimeFormat('zh-CN',{timeZone:'Asia/Shanghai',dateStyle:'medium',timeStyle:'short'}).format(new Date(value));
function show(value:unknown){return value===null||value===undefined||value===''?'暂无核实资料':Array.isArray(value)?value.join(' / '):String(value);}
function fieldValue(fields:CatalogEditFields,field:CatalogCorrectionReceipt['field']){return field in fields?fields[field as keyof CatalogEditFields]:fields.stats[field as keyof CatalogEditFields['stats']];}
const identityError=(error:unknown)=>error instanceof AdminError&&[401,403,412].includes(error.status);
export function CatalogCorrections({login,expired}:{login:string;expired:()=>void}){
 const [state,setState]=useState<CatalogCorrectionReceipt['state']>('SUBMITTED');
 return <section className="admin-panel catalog-review catalog-corrections" aria-labelledby="catalog-corrections-title">
  <div className="catalog-review-heading"><div><h2 id="catalog-corrections-title">玩家资料纠错</h2><p className="field-help">核对玩家提供的来源，填写处理说明。采纳需关联经独立复核后实际发布的后续修订；处理纠错不会直接修改公开资料。</p></div></div>
  <div className="catalog-review-tabs" role="group" aria-label="纠错处理状态">{Object.entries(CATALOG_CORRECTION_STATES).map(([key,label])=><button key={key} className="button secondary" aria-pressed={state===key} onClick={()=>setState(key as CatalogCorrectionReceipt['state'])}>{label}</button>)}</div>
  <p className="field-help">切换账号、队列、条目或刷新会清空未提交的处理说明。结果不确定时，可原样重试或重新读取纠错。</p>
  <CorrectionQueue key={login+':'+state} login={login} state={state} expired={expired}/>
 </section>;
}
function CorrectionQueue({login,state,expired}:{login:string;state:CatalogCorrectionReceipt['state'];expired:()=>void}){
 const [items,setItems]=useState<AdminCatalogCorrection[]>([]),[cursor,setCursor]=useState<string|null>(null),[lastCursor,setLastCursor]=useState<string|undefined>(),[busy,setBusy]=useState(true),[error,setError]=useState(''),[blocked,setBlocked]=useState(false);
 const [selected,setSelected]=useState<AdminCatalogCorrection|null>(null),[detailBusy,setDetailBusy]=useState(false),[detailError,setDetailError]=useState(''),[requestedId,setRequestedId]=useState<string|null>(null);
 const active=useRef(false),listTicket=useRef(0),detailTicket=useRef(0),listController=useRef<AbortController|null>(null),detailController=useRef<AbortController|null>(null),panel=useRef<HTMLDivElement|null>(null);
 function hideIdentity(){setItems([]);setSelected(null);setBlocked(true);expired();}
 async function load(next?:string){
  const ticket=++listTicket.current;listController.current?.abort();const request=new AbortController();listController.current=request;
  setBusy(true);setError('');setLastCursor(next);
  if(!next){detailTicket.current++;detailController.current?.abort();setSelected(null);setRequestedId(null);setDetailBusy(false);setDetailError('');setItems([]);setCursor(null);}
  try{const page=await readAdminCatalogCorrections(login,state,next,request.signal);if(active.current&&ticket===listTicket.current){setItems(old=>next?[...old,...page.items.filter(row=>!old.some(item=>item.receipt.id===row.receipt.id))]:page.items);setCursor(page.nextCursor);}}
  catch(e){if(active.current&&ticket===listTicket.current){if(identityError(e))hideIdentity();else setError('暂时无法读取纠错队列，请重试；分页失效时可重新读取首页。');}}
  finally{if(active.current&&ticket===listTicket.current)setBusy(false);}
 }
 async function open(id:string){
  const ticket=++detailTicket.current;detailController.current?.abort();const request=new AbortController();detailController.current=request;
  setSelected(null);setRequestedId(id);setDetailBusy(true);setDetailError('');
  try{const item=await readAdminCatalogCorrection(login,id,request.signal);if(active.current&&ticket===detailTicket.current){setSelected(item);if(window.matchMedia('(max-width:760px)').matches)panel.current?.scrollIntoView({block:'start',behavior:'auto'});}}
  catch(e){if(active.current&&ticket===detailTicket.current){if(identityError(e))hideIdentity();else setDetailError('暂时无法读取这份纠错，请重试或刷新队列。');}}
  finally{if(active.current&&ticket===detailTicket.current)setDetailBusy(false);}
 }
 useEffect(()=>{active.current=true;void load();return()=>{active.current=false;listTicket.current++;detailTicket.current++;listController.current?.abort();detailController.current?.abort();};},[]);
 function decided(item:AdminCatalogCorrection){setSelected(item);setItems(old=>old.map(row=>row.receipt.id===item.receipt.id?item:row));}
 return <>
  <div className="form-actions"><button className="button secondary" disabled={busy||blocked} onClick={()=>void load()}><RefreshCw size={16}/>刷新纠错队列</button></div>
  {error&&<div className="catalog-message" role="alert"><p>{error}</p><div className="form-actions"><button className="button secondary" disabled={busy||blocked} onClick={()=>void load(lastCursor)}>重试纠错队列</button><button className="button secondary" disabled={busy||blocked} onClick={()=>void load()}>重新读取首页</button></div></div>}
  {blocked?<p role="alert">后台身份或权限已变化，纠错内容已隐藏，请重新确认身份。</p>:<div className="catalog-workspace">
   <div className="catalog-candidate-list" aria-label="玩家纠错列表"><ol>{items.map(item=><li key={item.receipt.id}><button className="catalog-candidate" aria-pressed={selected?.receipt.id===item.receipt.id} onClick={()=>void open(item.receipt.id)}><strong>{item.receipt.targetName}</strong><span>{CATALOG_CORRECTION_FIELDS[item.receipt.field]} · {CATALOG_CORRECTION_STATES[item.receipt.state]}</span><small>基于发布修订 {item.receipt.publishedVersion} · {stamp(item.receipt.createdAt)}</small>{item.receipt.state==='NEEDS_INFO'&&<small>{item.supplement?'已补充依据，待继续处理':'等待玩家补充依据'}</small>}</button></li>)}</ol>
    {busy&&<p role="status">正在读取纠错队列…</p>}{!busy&&!error&&!items.length&&<p className="intro">当前没有“{CATALOG_CORRECTION_STATES[state]}”的纠错。</p>}{cursor&&!error&&<button className="button secondary" disabled={busy} onClick={()=>void load(cursor)}>加载更多纠错</button>}
   </div>
   <div className="catalog-candidate-detail" ref={panel}>{detailBusy&&<p role="status">正在核对纠错及当前发布…</p>}{detailError&&<div className="catalog-message" role="alert"><p>{detailError}</p><button className="button secondary" onClick={()=>requestedId&&void open(requestedId)}>重试纠错详情</button></div>}
    {!selected&&!detailBusy&&!detailError&&<div className="catalog-detail-empty"><h3>选择一份玩家纠错</h3><p>先比较原发布值、玩家建议和当前发布，再作处理。</p></div>}
    {selected&&<CorrectionDetail key={selected.receipt.id+':'+selected.receipt.version} item={selected} login={login} expired={hideIdentity} decided={decided} refresh={()=>void open(selected.receipt.id)}/>}
   </div>
  </div>}
 </>;
}
function CorrectionDetail({item,login,expired,decided,refresh}:{item:AdminCatalogCorrection;login:string;expired:()=>void;decided:(item:AdminCatalogCorrection)=>void;refresh:()=>void}){
 const [state,setState]=useState<CatalogCorrectionDecisionState>(item.receipt.state==='NEEDS_INFO'?'DECLINED':'NEEDS_INFO'),[result,setResult]=useState(''),[duplicateId,setDuplicateId]=useState(''),[confirm,setConfirm]=useState<CatalogCorrectionDecisionInput|null>(null),[busy,setBusy]=useState(false),[failed,setFailed]=useState(false),[conflict,setConflict]=useState(false),[error,setError]=useState('');
 const active=useRef(false),working=useRef(false),controller=useRef<AbortController|null>(null);
 useEffect(()=>{active.current=true;return()=>{active.current=false;controller.current?.abort();};},[]);
 const r=item.receipt,current=item.currentPublication,oldValue=fieldValue(item.targetFields,r.field),newValue=current?fieldValue(current.fields,r.field):null;
 const canAccept=!!current&&current.version>r.publishedVersion&&JSON.stringify(oldValue)!==JSON.stringify(newValue);
 function prepare(){try{setConfirm(decodeCatalogCorrectionDecisionInput({expectedVersion:r.version,state,result,publicationId:state==='ACCEPTED'?current?.publicationId??null:null,duplicateId:state==='DUPLICATE'?duplicateId:null}));setError('');}catch{setError('请填写1至2000字的处理说明；采纳需后续发布，标记重复需填写另一份纠错的编号。');}}
 async function submit(){
  if(!confirm||working.current||conflict)return;working.current=true;setBusy(true);setError('');const request=new AbortController();controller.current=request;
  try{const saved=await decideAdminCatalogCorrection(login,r.id,confirm,request.signal);if(active.current)decided(saved);}
  catch(e){if(active.current){if(identityError(e)){expired();return;}if(e instanceof AdminError&&[400,404,409].includes(e.status)){setConflict(true);setError('纠错状态、补充依据、关联记录或发布已变化，请重新读取纠错后核对。');}else{setFailed(true);setError('处理结果尚未确认。已保留原决定与说明，请原样重试或重新读取纠错。');}}}
  finally{working.current=false;if(active.current)setBusy(false);}
 }
 return <div className="catalog-detail-content">
  <h3>{r.targetName} · {CATALOG_CORRECTION_FIELDS[r.field]}</h3><p>{CATALOG_CORRECTION_STATES[r.state]} · 基于发布修订 {r.publishedVersion}</p>
  <dl className="catalog-facts"><div className="catalog-wide"><dt>纠错编号（处理重复时使用）</dt><dd>{r.id}</dd></div><div><dt>原发布值</dt><dd>{show(oldValue)}</dd></div><div><dt>玩家建议值</dt><dd className="correction-preserve">{r.proposedValue}</dd></div><div className="catalog-wide"><dt>纠错原因</dt><dd className="correction-preserve">{r.reason}</dd></div><div className="catalog-wide"><dt>来源依据</dt><dd><a href={r.evidenceUrl} target="_blank" rel="noreferrer">打开玩家提供的来源</a><p className="catalog-source-address">{r.evidenceUrl}</p></dd></div><div className="catalog-wide"><dt>{current?'当前发布修订 '+current.version:'当前无公开发布'}</dt><dd>{current?show(newValue):'当前无法关联采纳发布。'}</dd></div></dl>
  {current&&<a href={'http://127.0.0.1:5173/lumis/'+r.entryId+'/revisions/'+current.publicationId} target="_blank" rel="noreferrer">查看当前公开发布与历史</a>}
  <section aria-label="玩家补充依据"><h4>玩家补充依据</h4>{item.supplement?<><p className="correction-preserve">{item.supplement.explanation}</p><a href={item.supplement.evidenceUrl} target="_blank" rel="noreferrer">打开玩家补充来源</a><p className="catalog-source-address">{item.supplement.evidenceUrl}</p><p className="field-help">补充时间：{stamp(item.supplement.createdAt)}。本次处理将基于已读取的补充内容。</p></>:<p className="field-help">{r.state==='NEEDS_INFO'?'玩家尚未提交补充依据。':'当前无补充依据。'}</p>}</section>
  <section aria-label="纠错处理记录"><h4>处理记录</h4>{!item.decisions.length?<p className="field-help">尚无处理决定。</p>:<ol className="correction-decisions">{item.decisions.map(event=><li key={event.id}><strong>{CATALOG_CORRECTION_STATES[event.state]}</strong><p>{event.decidedBy} · {stamp(event.createdAt)}</p><p className="correction-preserve">给提交者的说明：{event.result}</p>{event.publicationId&&<p>关联发布：{event.publicationId}</p>}{event.duplicateId&&<p>重复的原纠错：{event.duplicateId}</p>}</li>)}</ol>}</section>
  {!item.canDecide?<p className="catalog-message">这份纠错已有最终决定，或由当前管理员本人提交。请核对记录；本人提交的建议须交由其他管理员处理。</p>:<form onSubmit={e=>{e.preventDefault();if(confirm)void submit();else prepare();}} aria-busy={busy}>
   <fieldset className="catalog-review-decision" disabled={busy||!!confirm||conflict}><legend>处理决定</legend><label>处理结果<select value={state} onChange={e=>setState(e.target.value as CatalogCorrectionDecisionState)}>{Object.entries(CATALOG_CORRECTION_STATES).filter(([key])=>key!=='SUBMITTED'&&(r.state!=='NEEDS_INFO'||key!=='NEEDS_INFO')).map(([key,label])=><option key={key} value={key} disabled={key==='ACCEPTED'&&!canAccept}>{label}</option>)}</select></label>
    {state==='ACCEPTED'&&<p className="field-help">关联当前实际发布修订 {current?.version}。请先在下方资料编辑与独立复核区域完成发布，并确认本字段已更正。</p>}
    {!canAccept&&<p className="field-help">当前尚无对应字段发生变化的后续公开发布，暂不能标记已采纳。请先通过既有资料编辑、独立复核及发布流程完成更正。</p>}
    {state==='DUPLICATE'&&<label>原纠错编号（同条目、同字段）<input required value={duplicateId} onChange={e=>setDuplicateId(e.target.value)} maxLength={36}/></label>}
    <label>给提交者的处理说明（必填，最多2000字）<textarea required rows={5} maxLength={4000} value={result} onChange={e=>setResult(e.target.value)}/></label>
   </fieldset>
   {error&&<div className="catalog-message" role="alert"><p>{error}</p><button className="button secondary" type="button" disabled={busy} onClick={refresh}>重新读取纠错</button></div>}
   {confirm&&<div className="catalog-review-confirm" role="group" aria-label="确认纠错处理"><p>将标记为“{CATALOG_CORRECTION_STATES[confirm.state]}”。以下说明会展示给提交者；决定保存后不能改写。</p><p className="correction-preserve">{confirm.result}</p>{confirm.publicationId&&<p>关联发布：{confirm.publicationId}</p>}{confirm.duplicateId&&<p>原纠错：{confirm.duplicateId}</p>}{!failed&&!conflict&&<button className="button secondary" type="button" disabled={busy} onClick={()=>setConfirm(null)}>返回修改说明</button>}</div>}
   <div className="form-actions"><button className="button primary" disabled={busy||conflict}>{busy?'正在保存处理…':failed?'原样重试处理':confirm?'确认保存处理':'核对处理说明'}</button></div>
   <p className="field-help">需补充时玩家可从本人回执追加一份说明和来源，提交后须重新读取纠错再作决定；最终决定不能重写。</p>
  </form>}
 </div>;
}
