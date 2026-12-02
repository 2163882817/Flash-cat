import {useEffect,useRef,useState} from 'react';
import {Link} from 'react-router-dom';
import type {PublicCatalogEntry} from '@lumi/contracts';
import {readPublicCatalog,readPublishedLumi} from '../catalog/public-catalog-client';

export function PostCatalogField({value,disabled,onChange,idPrefix}:{value?:string;disabled:boolean;onChange:(id:string|undefined)=>void;idPrefix:string}){
 const [query,setQuery]=useState(''),[searched,setSearched]=useState(''),[items,setItems]=useState<PublicCatalogEntry[]>([]),[cursor,setCursor]=useState<string|null>(null),[busy,setBusy]=useState(false),[loaded,setLoaded]=useState(false),[error,setError]=useState('');
 const request=useRef<AbortController|null>(null),ticket=useRef(0);
 useEffect(()=>()=>{ticket.current++;request.current?.abort();},[]);
 async function load(next?:string){
  const current=++ticket.current;request.current?.abort();const controller=new AbortController();request.current=controller;
  const q=next?searched:query.trim();setBusy(true);setError('');if(!next){setSearched(q);setItems([]);setCursor(null);setLoaded(false);}
  try{const page=await readPublicCatalog({q,...next?{cursor:next}:{}},controller.signal);if(ticket.current!==current)return;setItems(previous=>next?[...previous,...page.items.filter(row=>!previous.some(item=>item.id===row.id))]:page.items);setCursor(page.nextCursor);setLoaded(true);}
  catch{if(ticket.current===current)setError('可选资料暂时无法读取。已选关联仍保留，请重试。');}
  finally{if(ticket.current===current)setBusy(false);}
 }
 return <fieldset className="post-taxonomy-fields post-catalog-field" disabled={disabled}><legend>关联噜咪资料（选填一份）</legend>
  <p className="question-help">选择与分享有关的已发布资料。关联会随帖子一起审核；资料改名后仍保留。</p>
  {value&&<><SelectedCatalog key={value} id={value}/><button type="button" className="button secondary" onClick={()=>onChange(undefined)}>移除关联资料</button></>}
  <label htmlFor={idPrefix+'-catalog-query'}>按名称或别名查找资料</label><input id={idPrefix+'-catalog-query'} className="text-input" value={query} maxLength={160} onChange={event=>setQuery(Array.from(event.target.value).slice(0,80).join(''))} onKeyDown={event=>{if(event.key==='Enter'&&!event.nativeEvent.isComposing){event.preventDefault();if(!busy)void load();}}}/>
  <button type="button" className="button secondary" disabled={busy} onClick={()=>void load()}>查找可选资料</button>
  {busy&&<p role="status">正在读取可选资料…</p>}
  {error&&<div role="alert"><p>{error}</p><button type="button" className="button secondary" disabled={busy} onClick={()=>void load(cursor??undefined)}>重试读取资料</button></div>}
  {!error&&loaded&&!items.length&&<p role="status">没有匹配的已发布资料。可以换一个名称查找，或暂不关联。</p>}
  {items.length>0&&<ul className="post-catalog-options">{items.map(entry=><li key={entry.id}><div><strong>{entry.fields.name}</strong><p className="question-help">适用版本：{entry.fields.gameVersion??'暂无核实资料'} · 发布修订 {entry.version}</p></div><button type="button" className="button secondary" disabled={value===entry.id} onClick={()=>onChange(entry.id)}>{value===entry.id?'已关联':'关联这份资料'}</button></li>)}</ul>}
  {cursor&&!error&&<button type="button" className="button secondary" disabled={busy} onClick={()=>void load(cursor)}>加载更多可选资料</button>}
 </fieldset>;
}
function SelectedCatalog({id}:{id:string}){
 const [entry,setEntry]=useState<PublicCatalogEntry|null>(null),[error,setError]=useState(''),[attempt,setAttempt]=useState(0);
 useEffect(()=>{let active=true;const controller=new AbortController();setEntry(null);setError('');readPublishedLumi(id,controller.signal).then(row=>{if(active)setEntry(row);}).catch(()=>{if(active)setError('已选资料当前无法核对。可重试，或移除后重新选择；原关联仍保留。');});return()=>{active=false;controller.abort();};},[id,attempt]);
 return entry?<p className="question-help">已关联：<Link to={'/lumis/'+id} target="_blank" rel="noopener">{entry.fields.name}</Link> · 适用版本：{entry.fields.gameVersion??'暂无核实资料'}</p>:error?<div role="alert"><p>{error}</p><button type="button" className="button secondary" onClick={()=>setAttempt(n=>n+1)}>重新核对关联资料</button></div>:<p role="status">正在核对已选资料…</p>;
}
