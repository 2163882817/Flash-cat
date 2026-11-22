import {CatalogBookmarkControl} from './CatalogBookmarks';
import {CatalogDiscussions} from './CatalogDiscussions';
import {CatalogHistoryPanel} from './CatalogHistoryPanel';
import {useEffect,useRef,useState} from 'react';
import {Link,useParams,useSearchParams} from 'react-router-dom';
import {ArrowLeft,ArrowRight,ExternalLink,RefreshCw,Search} from 'lucide-react';
import {decodePublicCatalogQuery} from '@lumi/contracts';
import type {PublicCatalogEntry,PublicCatalogQuery,PublicCatalogFacets} from '@lumi/contracts';
import {PageHeading,Tag} from '../../components';
import {PublicCatalogError,readPublicCatalog,readPublishedLumi} from './public-catalog-client';
import './published-catalog.css';
const stamp=(v:string)=>new Intl.DateTimeFormat('zh-CN',{timeZone:'Asia/Shanghai',dateStyle:'medium',timeStyle:'short'}).format(new Date(v));
const show=(v:string|number|null)=>v===null||v===''?'暂无核实资料':v;
function CatalogNavigation(){return <nav className="published-catalog-nav" aria-label="资料来源"><Link to="/lumis">已发布资料</Link><Link to="/local/lumis">BWIKI 导入快照</Link><Link to="/me/catalog-bookmarks">我的资料收藏</Link></nav>;}
export function LumiList(){
 const [params,setParams]=useSearchParams();let query:PublicCatalogQuery|null=null;
 try{if(new Set(params.keys()).size!==Array.from(params.keys()).length)throw Error();query=decodePublicCatalogQuery(Object.fromEntries(params));}catch{/* Keep invalid links visible and recoverable. */}
 const update=(key:string,value:string)=>{if(key==='q')value=Array.from(value).slice(0,80).join('');const next=new URLSearchParams(params);if(value)next.set(key,value);else next.delete(key);next.delete('cursor');setParams(next,{replace:key==='q'});};
 return <><PageHeading title="已发布的噜咪资料" description="经独立复核后发布的基础资料，按名称、别名或获取方式查找。"/><CatalogNavigation/>{query?<PublishedList query={query} searchText={params.get('q')??''} update={update} reset={()=>setParams({})}/>:<section className="surface published-catalog-state"><h2>筛选条件需要重新核对</h2><p role="alert">链接中的筛选或分页条件无效。</p><button className="button secondary" onClick={()=>setParams({})}>清除筛选重新浏览</button></section>}</>;
}
function PublishedList({query,searchText,update,reset}:{query:PublicCatalogQuery;searchText:string;update:(key:string,value:string)=>void;reset:()=>void}){
 const queryKey=JSON.stringify(query);
 const [searchDraft,setSearchDraft]=useState(searchText);
 useEffect(()=>setSearchDraft(searchText),[searchText]);
 const [resultKey,setResultKey]=useState(queryKey);
 const [storedItems,setItems]=useState<PublicCatalogEntry[]>([]),[facets,setFacets]=useState<PublicCatalogFacets>({attributes:[],stages:[],gameVersions:[]}),[storedCursor,setCursor]=useState<string|null>(null),[loading,setBusy]=useState(true),[storedError,setError]=useState(''),[lastCursor,setLastCursor]=useState<string|undefined>();
 const items=resultKey===queryKey?storedItems:[],cursor=resultKey===queryKey?storedCursor:null,error=resultKey===queryKey?storedError:'',busy=loading||resultKey!==queryKey;
 const active=useRef(false),ticket=useRef(0),controller=useRef<AbortController|null>(null),operation=useRef(false);
 async function load(next?:string){if(operation.current)return;operation.current=true;const current=++ticket.current;controller.current?.abort();const request=new AbortController();controller.current=request;setResultKey(queryKey);setBusy(true);setError('');setLastCursor(next);
  if(!next){setItems([]);setCursor(null);}try{const page=await readPublicCatalog({q:query.q,attribute:query.attribute,stage:query.stage,gameVersion:query.gameVersion,...next?{cursor:next}:{}},request.signal);if(active.current&&ticket.current===current){setItems(old=>next?[...old,...page.items.filter(row=>!old.some(p=>p.id===row.id))]:page.items);setFacets(page.facets);setCursor(page.nextCursor);}}
  catch(e){if(active.current&&ticket.current===current)setError(e instanceof Error?e.message:'暂时无法读取资料。');}finally{if(active.current&&ticket.current===current){setBusy(false);operation.current=false;}}
 }
 useEffect(()=>{active.current=true;void load(query.cursor);return()=>{active.current=false;ticket.current++;operation.current=false;controller.current?.abort();};},[queryKey]);
 const firstPage=()=>{if(query.cursor)update('cursor','');else void load();};
 const selected=(values:string[],value:string)=>value&&!values.includes(value)?[value,...values]:values;
 return <section className="surface published-catalog-list" aria-label="已发布资料列表"><div className="published-catalog-tools"><form className="published-catalog-search" role="search" onSubmit={event=>{event.preventDefault();update('q',searchDraft);}}><label className="inline-search"><Search size={18}/><input aria-label="查找已发布噜咪" placeholder="名称、别名或获取方式" maxLength={160} value={searchDraft} onChange={e=>setSearchDraft(Array.from(e.target.value).slice(0,80).join(''))} onKeyDown={e=>{if(e.key==='Enter'&&e.nativeEvent.isComposing)e.preventDefault();}}/></label><button className="button secondary" type="submit">查找资料</button></form><button className="button secondary" disabled={busy} onClick={firstPage}><RefreshCw size={16}/>刷新资料</button></div>
 <div className="published-catalog-filters">{(facets.attributes.length>0||query.attribute)&&<label>已核实属性<select value={query.attribute} onChange={e=>update('attribute',e.target.value)}><option value="">全部属性</option>{selected(facets.attributes,query.attribute).map(v=><option key={v} value={v}>{v}</option>)}</select></label>}{(facets.stages.length>0||query.stage)&&<label>阶段<select value={query.stage} onChange={e=>update('stage',e.target.value)}><option value="">全部阶段</option>{selected(facets.stages.map(String),query.stage).map(v=><option key={v} value={v}>{v}阶</option>)}</select></label>}{(facets.gameVersions.length>0||query.gameVersion)&&<label>适用游戏版本<select value={query.gameVersion} onChange={e=>update('gameVersion',e.target.value)}><option value="">全部版本</option>{selected(facets.gameVersions,query.gameVersion).map(v=><option key={v} value={v}>{v}</option>)}</select></label>}{(query.q||query.attribute||query.stage||query.gameVersion||query.cursor)&&<button className="button secondary" onClick={reset}>清除筛选</button>}</div>
 {busy&&<p className="published-catalog-notice" role="status">正在读取已发布资料…</p>}{error&&<div className="published-catalog-notice" role="alert"><h2>暂时无法继续读取</h2><p>{error}</p><button className="button secondary" disabled={busy} onClick={()=>void load(lastCursor)}>重试读取</button><button className="button secondary" disabled={busy} onClick={firstPage}>从第一页重新浏览</button></div>}
 {!busy&&!error&&items.length===0&&<div className="published-catalog-state"><h2>{query.q||query.attribute||query.stage||query.gameVersion?'没有符合条件的已发布资料':'暂时没有已发布资料'}</h2><p>资料需要完成编辑、独立复核和发布后才会出现在这里。</p><Link className="text-link" to="/local/lumis">查看独立的 BWIKI 导入快照<ArrowRight size={16}/></Link></div>}
 {items.length>0&&<><p className="published-catalog-count">已读取 {items.length} 份资料{cursor?'，可继续加载':'，当前结果已读完'}。新发布内容可通过刷新核对。</p><ol className="published-catalog-entries">{items.map(p=><li key={p.id}><Link className="published-catalog-entry" to={'/lumis/'+p.id}><div><h2>{p.fields.name}</h2><p>{p.fields.attributes.join(' / ')||'属性暂无核实资料'} · {p.fields.stage===null?'阶段暂无核实资料':p.fields.stage+'阶'}</p><p>适用版本：{show(p.fields.gameVersion)}</p><p className="published-catalog-acquisition">获取方式：{show(p.fields.acquisition)}</p></div><span className="published-catalog-entry-meta">发布修订 {p.version}<small>{stamp(p.publishedAt)}</small><ArrowRight size={20} aria-hidden="true"/></span></Link></li>)}</ol></>}
 {cursor&&!error&&<button className="button secondary published-catalog-more" disabled={busy} onClick={()=>void load(cursor)}>加载更多资料</button>}
 </section>;
}
export function LumiDetail(){const {id,publicationId}=useParams();return <><CatalogNavigation/><PublishedDetail key={id} id={id??''} selectedId={publicationId}/></>;}
function PublishedDetail({id,selectedId}:{id:string;selectedId?:string}){
 const [entry,setEntry]=useState<PublicCatalogEntry|null>(null),[busy,setBusy]=useState(true),[error,setError]=useState(''),[status,setStatus]=useState(0),[attempt,setAttempt]=useState(0);
 useEffect(()=>{let active=true;const controller=new AbortController();setBusy(true);setEntry(null);setError('');setStatus(0);readPublishedLumi(id,controller.signal).then(p=>{if(active)setEntry(p);}).catch(e=>{if(active){setError(e instanceof Error?e.message:'暂时无法读取资料。');setStatus(e instanceof PublicCatalogError?e.status:0);}}).finally(()=>{if(active)setBusy(false);});return()=>{active=false;controller.abort();};},[id,attempt]);
 if(busy)return <section className="surface published-catalog-state"><p role="status">正在读取已发布详情…</p></section>;
 if(error||!entry)return <section className="surface published-catalog-state"><h1>{status===404?'这份资料暂时无法查看':'暂时无法读取已发布详情'}</h1><p role={status===404?'status':'alert'}>{error}</p><button className="button secondary" onClick={()=>setAttempt(v=>v+1)}>重新读取详情</button><Link className="text-link" to="/lumis">返回已发布资料</Link></section>;
 const f=entry.fields;
 return <article className="surface published-catalog-detail"><Link className="text-link" to="/lumis"><ArrowLeft size={16}/>返回已发布资料</Link>{selectedId&&<p className="catalog-history-warning" role="status"><strong>正在核对历史发布版本。</strong>本页保留已读取的详情，选中的历史记录与字段差异在下方。<a href="#catalog-history">跳到发布历史与版本核对</a></p>}<div className="published-catalog-detail-heading"><div><div className="tags"><Tag>已发布基础资料</Tag>{f.attributes.length?f.attributes.map(v=><Tag key={v}>{v}</Tag>):<Tag>属性暂无核实资料</Tag>}</div><h1>{f.name}</h1><p>发布修订 {entry.version} · 来源修订 {entry.baseRevisionNo}</p></div><button className="button secondary" onClick={()=>setAttempt(v=>v+1)}><RefreshCw size={16}/>刷新详情</button></div>
 <dl className="published-catalog-facts"><div><dt>阶段</dt><dd>{show(f.stage)}</dd></div><div><dt>类别</dt><dd>{show(f.category)}</dd></div><div><dt>适用游戏版本</dt><dd>{show(f.gameVersion)}</dd></div><div className="published-catalog-wide"><dt>获取方式</dt><dd>{show(f.acquisition)}</dd></div>{([['攻击',f.stats.attack],['防御',f.stats.defense],['生命',f.stats.health],['工作',f.stats.work]] as const).map(([label,value])=><div key={label}><dt>{label}</dt><dd>{show(value)}</dd></div>)}</dl>
 <section className="published-catalog-source" aria-label="发布来源"><h2>来源与核对时间</h2><p>来源检查：{stamp(entry.sourceCheckedAt)}</p><p>本次发布：{stamp(entry.publishedAt)}</p><a className="text-link" href={entry.sourceUrl} target="_blank" rel="noreferrer">查看 BWIKI 来源原页<ExternalLink size={15}/></a><p>{entry.sourceUrl}</p><a className="text-link" href={entry.evidenceUrl} target="_blank" rel="noreferrer">查看本次修订证据<ExternalLink size={15}/></a><p>{entry.evidenceUrl}</p></section>
 <p className="published-catalog-help">技能、图片及进化关系可到<Link to="/local/lumis">独立的 BWIKI 导入快照</Link>查看。来源快照与已发布资料分别展示。</p>
 <div className="published-catalog-correction-entry"><Link className="button secondary" to={'/lumis/'+entry.id+'/correct'}>纠正当前发布资料</Link><Link className="text-link" to="/me/catalog-corrections">我的资料纠错</Link></div>
 <CatalogBookmarkControl key={entry.id} entryId={entry.id}/>
 <CatalogDiscussions key={entry.id+':'+entry.publicationId} name={f.name} entryId={entry.id}/>
 <CatalogHistoryPanel current={entry} selectedId={selectedId} refreshCurrent={()=>setAttempt(v=>v+1)}/>
 </article>;
}
