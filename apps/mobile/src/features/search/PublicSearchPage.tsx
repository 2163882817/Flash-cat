import {useEffect,useRef,useState} from 'react';
import {Link,useSearchParams} from 'react-router-dom';
import {Search} from 'lucide-react';
import type {PublicSearchQuery,SearchKind} from '@lumi/contracts';
import {decodeFeedQuery,decodePublicSearchQuery,SEARCH_KINDS} from '@lumi/contracts';
import {readPublicFeed} from '../questions/public-question-client';
import {PublicSearchError,readPublicSearch} from './public-search-client';
import './public-search.css';

type Kind=SearchKind;
const labels:Record<Kind,string>={posts:'讨论',catalog:'资料',lineups:'阵容'};
const paths:Record<Kind,string>={posts:'/questions/',catalog:'/lumis/',lineups:'/lineups/'};
const versionLimit=(kind:string)=>kind==='lineups'?200:kind==='catalog'?100:60;
const gameplayLimit=(kind:string)=>kind==='lineups'?64:60;
type Filters=Pick<PublicSearchQuery,'version'|'gameplay'>;
type Item={id:string;title:string;href:string;detail:string;excerpt?:string};
type Page={items:Item[];nextCursor:string|null;mode:'title'|'basic'|'indexed';notice:string|null;indexDelayed?:boolean};
async function readResults(kind:Kind,q:string,cursor:string|undefined,signal:AbortSignal,titleOnly:boolean,catalog?:string,filters:Filters={}):Promise<Page>{
 if(!titleOnly&&!catalog){
  const page=await readPublicSearch({q,type:kind,...filters,...cursor?{cursor}:{}},signal);
  return {...page,items:page.items.map(row=>({id:row.id,title:row.title,href:paths[kind]+row.id,detail:'适用版本：'+(row.version??'暂无核实资料')+' · '+new Intl.DateTimeFormat('zh-CN',{dateStyle:'medium',timeZone:'Asia/Shanghai'}).format(new Date(row.publishedAt)),excerpt:row.excerpt}))};
 }
 const page=await readPublicFeed(decodeFeedQuery({sort:'latest',...(catalog?{catalog}:{q}),...cursor?{cursor}:{}}),signal);
 return {mode:'title',notice:null,nextCursor:page.nextCursor,items:page.items.map(row=>({id:row.id,title:row.title,href:'/questions/'+row.id,detail:'适用版本：'+row.version+' · '+new Intl.DateTimeFormat('zh-CN',{dateStyle:'medium',timeZone:'Asia/Shanghai'}).format(new Date(row.publishedAt))}))};
}

export function PublicTitleResults({query}:{query:string}){return <Results kind="posts" query={query} titleOnly/>;}
export function PublicCatalogResults({entryId}:{entryId:string}){return <Results kind="posts" query="" catalog={entryId}/>;}
function Results({kind,query,titleOnly=false,catalog,version,gameplay}:{kind:Kind;query:string;titleOnly?:boolean;catalog?:string;version?:string;gameplay?:string}){
 const [items,setItems]=useState<Item[]>([]),[cursor,setCursor]=useState<string|null>(null),[busy,setBusy]=useState(true),[error,setError]=useState(''),[lastCursor,setLastCursor]=useState<string|undefined>();
 const active=useRef(false),ticket=useRef(0),controller=useRef<AbortController|null>(null),working=useRef(false);
 const [mode,setMode]=useState<Page['mode']|null>(null),[notice,setNotice]=useState<string|null>(null),[resetRequired,setResetRequired]=useState(false);
 const [indexDelayed,setIndexDelayed]=useState(false);
 async function load(next?:string){
  if(working.current)return;working.current=true;const current=++ticket.current,request=new AbortController();controller.current?.abort();controller.current=request;
  setBusy(true);setError('');setResetRequired(false);setLastCursor(next);if(!next){setItems([]);setCursor(null);setMode(null);setNotice(null);setIndexDelayed(false);}
  const timer=setTimeout(()=>request.abort(),10000);
  try{const page=await readResults(kind,query,next,request.signal,titleOnly,catalog,{...version?{version}:{},...gameplay?{gameplay}:{}});if(active.current&&ticket.current===current){if(next&&mode!==page.mode)throw new PublicSearchError(409);setMode(page.mode);setNotice(page.notice);setIndexDelayed(page.indexDelayed===true);setItems(old=>next?[...old,...page.items.filter(row=>!old.some(item=>item.id===row.id))]:page.items);setCursor(page.nextCursor);}}
  catch(e){if(active.current&&ticket.current===current){setResetRequired(e instanceof PublicSearchError&&[400,409].includes(e.status));setError(request.signal.aborted?'读取超时，请重试。':e instanceof Error?e.message:'暂时无法读取结果。');}}
  finally{clearTimeout(timer);if(active.current&&ticket.current===current){setBusy(false);working.current=false;}}
 }
 useEffect(()=>{active.current=true;void load();return()=>{active.current=false;ticket.current++;working.current=false;controller.current?.abort();};},[kind,query,catalog,version,gameplay]);
 return <div className="public-search-results">
  <p className="search-applied-filters" hidden={!version&&!gameplay}>当前筛选：{version?'适用版本 '+version:'不限版本'}{gameplay?' · 目标玩法 '+gameplay:''}</p>
  <button className="button secondary" disabled={busy} onClick={()=>void load()}>刷新{labels[kind]}结果</button>
  {mode==='basic'&&<p role="status">{kind==='lineups'
    ? '当前使用基础搜索，按阵容标题查找。'
    : '全文搜索暂不可用，当前仅按帖子标题，或资料名称、别名及获取方式查找。'}</p>}
  {mode==='indexed'&&<p role="status">正在展示公开内容搜索结果。{notice==='INDEX_REFRESHING'?'部分结果正在更新，已过滤暂不可用或版本变化的内容。':notice==='WINDOW_LIMIT'?'本次已达到检索范围，请细化搜索词以缩小范围，也可继续读取可用分页。':''}</p>}
  {mode==='indexed'&&indexDelayed&&<p role="status">搜索更新有延迟，最新公开内容可能尚未出现在结果中。请稍后点击“刷新{labels[kind]}结果”重新查找。</p>}
  {busy&&<p role="status">正在读取公开{labels[kind]}…</p>}
  {error&&<div role="alert"><p>{error}</p>{!resetRequired&&<button className="button secondary" disabled={busy} onClick={()=>void load(lastCursor)}>重试读取结果</button>}{(lastCursor||resetRequired)&&<button className="button secondary" disabled={busy} onClick={()=>void load()}>从第一页重新读取</button>}</div>}
  {!busy&&!error&&!items.length&&<p>{cursor?'本页暂时没有可公开结果，可继续加载或刷新。':'暂时没有匹配的公开'+(labels[kind])+'。'}</p>}
  <ul>{items.map(item=><li key={item.id}><h3><Link to={item.href}>{item.title}</Link></h3><p>{item.detail}</p>{item.excerpt&&<p>{item.excerpt}</p>}</li>)}</ul>
  {cursor&&!error&&<button className="button secondary" disabled={busy} onClick={()=>void load(cursor)}>加载更多{labels[kind]}</button>}
 </div>;
}

export function PublicSearchPage(){
 const [params,setParams]=useSearchParams(),q=params.get('q')??'',kind=params.get('type')??'posts',version=params.get('version')??'',gameplay=params.get('gameplay')??'';
 const [draft,setDraft]=useState(q),[versionDraft,setVersionDraft]=useState(version),[gameplayDraft,setGameplayDraft]=useState(gameplay);
 useEffect(()=>{setDraft(q);setVersionDraft(version);setGameplayDraft(gameplay);},[q,version,gameplay,kind]);
 let valid=true,applied:PublicSearchQuery|undefined;
 try{if(Array.from(params.keys()).length!==new Set(params.keys()).size||Array.from(params.keys()).some(key=>!['q','type','version','gameplay'].includes(key)))throw Error();applied=decodePublicSearchQuery({q:q===''?'检索':q,type:kind,...params.has('version')?{version}:{},...params.has('gameplay')?{gameplay}:{}});}catch{valid=false;}
 function choose(type:Kind){
  setParams({...q?{q}:{},type,...version&&[...version].length<=versionLimit(type)?{version}:{},
   ...type!=='catalog'&&gameplay&&[...gameplay].length<=gameplayLimit(type)?{gameplay}:{}});
 }
 function clearFilters(){setVersionDraft('');setGameplayDraft('');setParams({...q?{q}:{},type:SEARCH_KINDS.some(value=>value===kind)?kind:'posts'});}
 return <section className="surface public-search-page"><h1>搜索营地</h1>
  <p className="published-catalog-help">搜索公开帖子、噜咪资料和阵容。结果以读取时的公开状态为准。</p>
  <nav aria-label="搜索类型"><button className="button secondary" aria-pressed={kind==='posts'} onClick={()=>choose('posts')}>公开帖子</button><button className="button secondary" aria-pressed={kind==='catalog'} onClick={()=>choose('catalog')}>噜咪资料</button><button className="button secondary" aria-pressed={kind==='lineups'} onClick={()=>choose('lineups')}>公开阵容</button></nav>
  <form role="search" onSubmit={event=>{event.preventDefault();setParams({q:draft.trim(),type:SEARCH_KINDS.some(value=>value===kind)?kind:'posts',...versionDraft.trim()?{version:versionDraft.trim()}:{},...kind!=='catalog'&&gameplayDraft.trim()?{gameplay:gameplayDraft.trim()}:{}});}}>
   <label htmlFor="public-search-input">搜索词</label><div className="public-search-input"><Search size={18} aria-hidden="true"/><input id="public-search-input" value={draft} maxLength={160} onChange={event=>setDraft(Array.from(event.target.value).slice(0,80).join(''))} onKeyDown={event=>{if(event.key==='Enter'&&event.nativeEvent.isComposing)event.preventDefault();}}/><button className="button secondary" type="submit">搜索</button></div>
   <div className="public-search-filters">
    <div className="public-search-filter-field"><label htmlFor="public-search-version">适用版本（选填，完整匹配）</label><input id="public-search-version" value={versionDraft} maxLength={versionLimit(kind)*2} aria-describedby="public-search-filter-help" onChange={event=>setVersionDraft(Array.from(event.target.value).slice(0,versionLimit(kind)).join(''))}/></div>
    {kind!=='catalog'&&<div className="public-search-filter-field"><label htmlFor="public-search-gameplay">目标玩法（选填，完整匹配）</label><input id="public-search-gameplay" value={gameplayDraft} maxLength={gameplayLimit(kind)*2} aria-describedby="public-search-filter-help" onChange={event=>setGameplayDraft(Array.from(event.target.value).slice(0,gameplayLimit(kind)).join(''))}/></div>}
   </div>
   <p id="public-search-filter-help">按当前公开修订的完整版本名称{kind!=='catalog'?'与玩法名称':''}匹配，不自动推断版本。留空表示不限；填写后点击“搜索”应用条件。{kind==='catalog'?'资料暂不支持玩法筛选，切换到资料时会清除玩法条件。':''}</p>
   <button type="button" className="button secondary" disabled={!versionDraft&&!gameplayDraft&&!version&&!gameplay} onClick={clearFilters}>清除版本与玩法筛选</button>
  </form>
  {!valid?<div role="alert"><p>搜索链接中的条件无效，请检查版本与玩法长度，或清除搜索条件后重试。</p><button className="button secondary" onClick={()=>setParams({})}>清除搜索条件</button></div>:q.trim()&&applied?<Results key={JSON.stringify([applied.type,applied.q,applied.version,applied.gameplay])} kind={applied.type} query={applied.q} version={applied.version} gameplay={applied.gameplay}/>:<p>输入搜索词，查找公开内容。</p>}
 </section>;
}
