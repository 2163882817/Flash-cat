import {useEffect,useRef,useState} from 'react';
import type {ReactNode} from 'react';
import {Link,useLocation} from 'react-router-dom';
import {Bookmark,RefreshCw} from 'lucide-react';
import type {CatalogBookmarkInput,CatalogBookmarkState,CatalogBookmarkItem} from '@lumi/contracts';
import {useAccount} from '../auth/AccountContext';
import {loginUrlFromLocation} from '../auth/login-return';
import {CatalogBookmarkError,readCatalogBookmark,readCatalogBookmarks,changeCatalogBookmark} from './catalog-bookmark-client';
import './catalog-bookmarks.css';

const stamp=(value:string)=>new Intl.DateTimeFormat('zh-CN',{timeZone:'Asia/Shanghai',dateStyle:'medium',timeStyle:'short'}).format(new Date(value));
const identityError=(error:unknown)=>error instanceof CatalogBookmarkError&&[401,412].includes(error.status);
function AccountGate({children}:{children:(owner:string,generation:number)=>ReactNode}){
 const account=useAccount(),location=useLocation();
 if(account.loading)return <p role="status">正在确认收藏账号…</p>;
 if(account.verificationError)return <div className="catalog-bookmark-error" role="alert"><p>暂时无法确认登录身份，账号收藏已隐藏。</p><button className="button secondary" onClick={account.retry}>重新确认收藏账号</button></div>;
 return account.user?children(account.user.id,account.generation):<p><Link className="button secondary" to={loginUrlFromLocation(location)}>登录后查看或收藏资料</Link></p>;
}
export function CatalogBookmarkControl({entryId}:{entryId:string}){return <section className="catalog-bookmark-control" aria-label="资料账号收藏"><AccountGate>{(owner,generation)=><BookmarkControl key={owner+':'+generation+':'+entryId} owner={owner} entryId={entryId}/>}</AccountGate><Link className="text-link" to="/me/catalog-bookmarks">我的资料收藏</Link><p className="catalog-bookmark-help">收藏跟随资料条目，查看时读取当前发布；历史版本可在发布历史中核对。</p></section>;}
function BookmarkControl({owner,entryId,initial,onlyRemove=false,changed}:{owner:string;entryId:string;initial?:CatalogBookmarkState;onlyRemove?:boolean;changed?:(state:CatalogBookmarkState)=>void}){
 const {setAccount}=useAccount(),[data,setData]=useState<CatalogBookmarkState|null>(initial??null),[busy,setBusy]=useState(!initial),[pending,setPending]=useState<{body:CatalogBookmarkInput;key:string;startedAt:number}|null>(null),[blocked,setBlocked]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('');
 const active=useRef(false),working=useRef(false),ticket=useRef(0),controller=useRef<AbortController|null>(null);
 async function load(){if(working.current)return;const current=++ticket.current;controller.current?.abort();const request=new AbortController();controller.current=request;
  setBusy(true);setData(null);setPending(null);setBlocked(false);setError('');setNotice('');
  try{const state=await readCatalogBookmark(owner,entryId,request.signal);if(active.current&&current===ticket.current){setData(state);changed?.(state);}}
  catch(e){if(active.current&&current===ticket.current){if(identityError(e)){setAccount(null);return;}setError(e instanceof Error?e.message:'暂时无法读取资料收藏。');}}
  finally{if(active.current&&current===ticket.current)setBusy(false);}
 }
 useEffect(()=>{active.current=true;if(!initial)void load();return()=>{active.current=false;ticket.current++;controller.current?.abort();};},[owner,entryId]);
 async function send(){if(!data||working.current||busy||blocked)return;
  const request=pending??{body:{saved:onlyRemove?false:!data.saved,expectedVersion:data.version},key:crypto.randomUUID(),startedAt:Date.now()};
  if(Date.now()-request.startedAt>=24*60*60*1000){setBlocked(true);setError('原请求的重试期限已过，请重新核对收藏。');return;}
  working.current=true;const current=++ticket.current;const cancellation=new AbortController();controller.current=cancellation;setBusy(true);setError('');setNotice('');setPending(request);
  try{const state=await changeCatalogBookmark(owner,entryId,request.body,request.key,cancellation.signal);if(active.current&&current===ticket.current){setData(state);setPending(null);setNotice(state.saved===request.body.saved?(state.saved?'资料已收藏到当前账号。':'当前账号已取消这份资料收藏。'):'此请求已有记录，当前收藏状态后来发生过变化，请以最新显示为准。');changed?.(state);}}
  catch(e){if(active.current&&current===ticket.current){if(identityError(e)){setAccount(null);return;}if(e instanceof CatalogBookmarkError&&[400,404,409].includes(e.status))setBlocked(true);setError(e instanceof Error?e.message:'收藏结果尚未确认，请原样重试。');}}
  finally{working.current=false;if(active.current&&current===ticket.current)setBusy(false);}
 }
 return <div className="catalog-bookmark-operation">
  {busy&&<p role="status">正在核对资料收藏…</p>}
  {data&&<><p className="catalog-bookmark-help">{data.saved?'当前账号已收藏':'当前账号未收藏'}{!data.available?' · 资料暂不可用':''}</p><button className="button secondary" aria-pressed={data.saved} disabled={busy||blocked||data.version>=2147483646||!data.saved&&!data.available||onlyRemove&&!data.saved} onClick={()=>void send()}><Bookmark size={16}/>{pending?(pending.body.saved?'原样重试收藏':'原样重试取消'):onlyRemove||data.saved?'取消资料收藏':'收藏这份资料'}</button></>}
  {error&&<p className="catalog-bookmark-error" role="alert">{error}</p>}{notice&&<p className="catalog-bookmark-help" role="status">{notice}</p>}
  <button className="button secondary" disabled={busy} onClick={()=>void load()}><RefreshCw size={16}/>重新核对收藏</button>
 </div>;
}
export function CatalogBookmarksPage(){return <section className="surface catalog-bookmarks-page">
 <Link className="text-link" to="/me">返回我的营地</Link><h1>我的资料收藏</h1><p className="catalog-bookmark-help">仅当前账号可见，可在其他设备登录后查看。这里展示读取时的当前发布资料；刷新可核对新发布。资料暂不可用时保留占位，仍可取消收藏。</p>
 <nav className="catalog-bookmark-navigation" aria-label="收藏分类"><Link to="/me/catalog-bookmarks" aria-current="page">资料收藏</Link><Link to="/me/bookmarks">帖子收藏</Link><Link to="/lumis">浏览已发布资料</Link></nav>
 <AccountGate>{(owner,generation)=><BookmarkList key={owner+':'+generation} owner={owner}/>}</AccountGate>
 </section>;}
function BookmarkList({owner}:{owner:string}){
 const {setAccount}=useAccount(),[items,setItems]=useState<CatalogBookmarkItem[]>([]),[cursor,setCursor]=useState<string|null>(null),[lastCursor,setLastCursor]=useState<string|undefined>(),[busy,setBusy]=useState(true),[error,setError]=useState(''),[notice,setNotice]=useState('');
 const active=useRef(false),ticket=useRef(0),controller=useRef<AbortController|null>(null);
 async function load(next?:string){const current=++ticket.current;controller.current?.abort();const request=new AbortController();controller.current=request;setBusy(true);setError('');setNotice('');setLastCursor(next);if(!next){setItems([]);setCursor(null);}
  try{const page=await readCatalogBookmarks(owner,next,request.signal);if(active.current&&current===ticket.current){setItems(old=>next?[...old,...page.items.filter(item=>!old.some(row=>row.entryId===item.entryId))]:page.items);setCursor(page.nextCursor);}}
  catch(e){if(active.current&&current===ticket.current){if(identityError(e)){setAccount(null);return;}setError(e instanceof Error?e.message:'暂时无法读取资料收藏。');}}
  finally{if(active.current&&current===ticket.current)setBusy(false);}
 }
 useEffect(()=>{active.current=true;void load();return()=>{active.current=false;ticket.current++;controller.current?.abort();};},[owner]);
 function changed(state:CatalogBookmarkState){setItems(old=>state.saved?old.map(item=>item.entryId===state.entryId?{...item,version:state.version,entry:state.available?item.entry:null}:item):old.filter(item=>item.entryId!==state.entryId));if(!state.saved)setNotice('当前账号已取消这份资料收藏。');}
 return <>
  <div className="catalog-bookmark-actions"><button className="button secondary" disabled={busy} onClick={()=>void load()}><RefreshCw size={16}/>刷新资料收藏</button></div>
  {busy&&<p role="status">正在读取本人资料收藏…</p>}{error&&<div className="catalog-bookmark-error" role="alert"><p>{error}</p><div className="catalog-bookmark-actions"><button className="button secondary" disabled={busy} onClick={()=>void load(lastCursor)}>重试资料收藏列表</button><button className="button secondary" disabled={busy} onClick={()=>void load()}>重新读取收藏首页</button></div></div>}{notice&&<p role="status">{notice}</p>}
  {!busy&&!error&&!items.length&&<div className="catalog-bookmark-empty"><h2>还没有收藏的资料</h2><p>从已发布资料详情点击收藏，即可在这里查看。</p><Link className="text-link" to="/lumis">去看看已发布资料</Link></div>}
  <ul className="catalog-bookmark-list">{items.map(item=><li key={item.entryId}><div>{item.entry?<><h2><Link to={'/lumis/'+item.entryId}>{item.entry.fields.name}</Link></h2><p>{item.entry.fields.attributes.join(' / ')||'属性暂无核实资料'}</p><p>当前发布修订 {item.entry.version} · 适用游戏版本：{item.entry.fields.gameVersion??'暂无核实资料'}</p></>:<><h2>资料暂不可用</h2><p>原字段已隐藏，你仍可取消这份收藏。</p></>}<p className="catalog-bookmark-help">收藏时间：{stamp(item.savedAt)}</p></div><BookmarkControl key={item.entryId+':'+item.version} owner={owner} entryId={item.entryId} initial={{entryId:item.entryId,saved:true,version:item.version,available:!!item.entry}} onlyRemove changed={changed}/></li>)}</ul>
  {cursor&&!error&&<button className="button secondary" disabled={busy} onClick={()=>void load(cursor)}>加载更多资料收藏</button>}
 </>;
}
