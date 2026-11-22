import {FeedSelect} from './FeedSelect';
import {usePageInteraction} from '../analytics/usePageInteraction';
import {usePostTaxonomy} from '../questions/PostTaxonomyFields';
import {postTaxonomyLabel} from '@lumi/contracts';
import {useEffect,useLayoutEffect,useRef,useState} from 'react';
import {Link,useLocation,useNavigationType,useNavigate} from 'react-router-dom';
import {ArrowRight,RefreshCw,SlidersHorizontal} from 'lucide-react';
import {COMMUNITY_POST_TYPES,POST_TYPE_LABELS,postDisplayTitle,decodePageCursor} from '@lumi/contracts';
import type {FeedQuery,PublicQuestionSummary} from '@lumi/contracts';
import {PublicQuestionError,readPublicFeed} from '../questions/public-question-client';
import {feedSearch,feedSessionStorage,MAX_FEED_PAGES,parseFeedSearch,readFeedPosition,saveFeedPosition} from './feed-state';
import type {FeedPosition} from './feed-state';
import './feed.css';
import {useAccount} from '../auth/AccountContext';
import {loginUrlFromLocation} from '../auth/login-return';
import {readPersonalFeed,FollowError} from './follow-client';
import {usePrivateFeedPositions} from './FeedPositionScope';
import {FOLLOW_CHANGED} from './FollowControl';

const date=(value:string)=>new Intl.DateTimeFormat('zh-CN',{timeZone:'Asia/Shanghai',dateStyle:'medium',timeStyle:'short'}).format(new Date(value));
export function PublicFeed(){
 const location=useLocation(),navigate=useNavigate(),{user}=useAccount();let query:FeedQuery;
 try{query=parseFeedSearch(location.search);}catch{return <section className="feed-panel live-feed"><h2>筛选链接暂不可用</h2><p role="alert">筛选条件有误或重复，请清空后重新浏览。</p><button className="button secondary" onClick={()=>navigate(location.pathname)}>清空筛选</button></section>;}
 if(query.sort==='following'&&!user)return <section className="feed-panel live-feed"><FeedTabs query={query}/><div className="live-feed-state"><h2>登录后看看关注作者的新分享</h2><p>关注内容只向当前登录账号提供。</p><Link className="button primary" to={loginUrlFromLocation(location)}>前往邮箱登录</Link></div></section>;
 return <FeedResults key={location.key+location.search+(query.sort!=='latest'?user?.id:'')} query={query}/>;
}
function FeedTabs({query}:{query:FeedQuery}){const location=useLocation();return <nav className="live-feed-tabs" aria-label="分享内容流">{(['recommended','latest','following'] as const).map(sort=><Link key={sort} to={location.pathname+feedSearch({...query,sort,cursor:undefined})} aria-current={query.sort===sort?'page':undefined}>{sort==='recommended'?'推荐':sort==='latest'?'最新':'关注'}</Link>)}</nav>;}
function FeedResults({query}:{query:FeedQuery}){
 const location=useLocation(),navigation=useNavigationType(),navigate=useNavigate(),path=location.pathname+location.search;
 const {user,setAccount}=useAccount(),privatePositions=usePrivateFeedPositions(),personal=query.sort==='following'||query.sort==='recommended'&&!!user,transient=query.sort!=='latest';
 const readPosition=(key:string)=>transient?privatePositions?.read(key,path)??null:readFeedPosition(feedSessionStorage(),key,path);
 const root=useRef<HTMLElement>(null),controller=useRef<AbortController|null>(null),ready=useRef(false),busyRef=useRef(false),pageCount=useRef(1);
 const [restore]=useState(()=>{
  const key=(location.state as {restoreFeed?:unknown}|null)?.restoreFeed;
  return navigation==='POP'||typeof key==='string'?(readPosition(location.key)??(typeof key==='string'?readPosition(key):null)):null;
 });
 const last=useRef<FeedPosition|null>(restore),pendingScroll=useRef<FeedPosition|null>(null);
 const [items,setItems]=useState<PublicQuestionSummary[]>([]),[cursor,setCursor]=useState<string|null>(null),[busy,setBusy]=useState(true),[error,setError]=useState(''),[invalidCursor,setInvalidCursor]=useState(false),[restored,setRestored]=useState(false);
 usePageInteraction('FEED_VIEWED',!busy&&!error);
 const [type,setType]=useState(query.type??''),[version,setVersion]=useState(query.version??''),[gameplay,setGameplay]=useState(query.gameplay??'');
 const [formError,setFormError]=useState('');
 const [board,setBoard]=useState(query.board??''),[tag,setTag]=useState(query.tag??''),taxonomy=usePostTaxonomy();
 const persist=()=>{if(last.current){if(transient)privatePositions?.save(location.key,last.current);else saveFeedPosition(feedSessionStorage(),location.key,last.current);}};
 const capture=()=>{
  if(!ready.current)return;
  const anchor=[...(root.current?.querySelectorAll<HTMLElement>('[data-feed-post]')??[])].find(node=>node.getBoundingClientRect().bottom>100);
  last.current={path,pageCount:pageCount.current,y:window.scrollY,savedAt:Date.now(),...(anchor?{anchor:{id:anchor.dataset.feedPost!,offset:anchor.getBoundingClientRect().top}}:{})};
 };
 async function load(mode:'initial'|'more'|'refresh'|'revalidate'){
  if(busyRef.current)return;if(mode==='revalidate')capture();busyRef.current=true;ready.current=false;
  const request=new AbortController();controller.current=request;setBusy(true);setError('');setInvalidCursor(false);
  if(mode!=='more'){setItems([]);setCursor(null);}
  try{
   const target=mode==='initial'?(restore?.pageCount??1):mode==='revalidate'?pageCount.current:1;
   let next=mode==='more'?cursor:query.cursor,loaded:PublicQuestionSummary[]=[],count=0;
   for(let i=0;i<target;i++){
    const input={...query,...(next?{cursor:decodePageCursor(next)}:{})};
    const page=await (personal?readPersonalFeed(input,user!.id,request.signal):readPublicFeed(input,request.signal));
    if(request.signal.aborted)return;
    loaded.push(...page.items.filter(post=>!loaded.some(old=>old.id===post.id)));next=page.nextCursor??undefined;count++;
    if(!next)break;
   }
   pageCount.current=mode==='more'?pageCount.current+1:count;
   pendingScroll.current=mode==='initial'?restore:mode==='revalidate'?last.current:null;
   setItems(old=>mode==='more'?[...old,...loaded.filter(post=>!old.some(previous=>previous.id===post.id))]:loaded);
   setCursor(next??null);setRestored(mode==='initial'&&!!restore);
  }catch(e){if(!request.signal.aborted){if(e instanceof FollowError&&(e.status===401||e.status===412)){setItems([]);setAccount(null);}else{setError(e instanceof Error?e.message:'暂时无法读取分享，请重试。');setInvalidCursor((e instanceof PublicQuestionError||e instanceof FollowError)&&e.status===400);}}}
  finally{if(controller.current===request&&!request.signal.aborted){setBusy(false);busyRef.current=false;ready.current=true;}}
 }
 useEffect(()=>{
  void load('initial');
  let timer:ReturnType<typeof setTimeout>|undefined;
  const scroll=()=>{capture();clearTimeout(timer);timer=setTimeout(persist,150);};
  const pagehide=()=>{capture();persist();};
  const foreground=()=>{if(transient&&document.visibilityState==='visible'){if(busyRef.current){controller.current?.abort();busyRef.current=false;}void load('revalidate');}};
  window.addEventListener('scroll',scroll,{passive:true});window.addEventListener('pagehide',pagehide);
  window.addEventListener('focus',foreground);window.addEventListener(FOLLOW_CHANGED,foreground);document.addEventListener('visibilitychange',foreground);
  return()=>{controller.current?.abort();busyRef.current=false;ready.current=false;clearTimeout(timer);persist();window.removeEventListener('scroll',scroll);window.removeEventListener('pagehide',pagehide);window.removeEventListener('focus',foreground);window.removeEventListener(FOLLOW_CHANGED,foreground);document.removeEventListener('visibilitychange',foreground);};
  // This instance belongs to one immutable history entry and filter query.
  // eslint-disable-next-line react-hooks/exhaustive-deps
 },[]);
 useLayoutEffect(()=>{
  if(busy)return;
  const position=pendingScroll.current;pendingScroll.current=null;
  const frame=requestAnimationFrame(()=>{
   if(position){const node=position.anchor?root.current?.querySelector<HTMLElement>(`[data-feed-post="${position.anchor.id}"]`):null;
    window.scrollTo({top:node&&position.anchor?Math.max(0,window.scrollY+node.getBoundingClientRect().top-position.anchor.offset):position.y,behavior:'instant'});
   }else if(!last.current)window.scrollTo({top:0,behavior:'instant'});
   capture();persist();
  });return()=>cancelAnimationFrame(frame);
 },[busy,items]);
 function apply(){
  try{const input=parseFeedSearch(new URLSearchParams({sort:query.sort,...board?{board}:{},...tag?{tag}:{},...type?{type}:{},...version.trim()?{version}:{},...gameplay.trim()?{gameplay}:{}}).toString());navigate(location.pathname+feedSearch(input));}
  catch{setFormError('版本和玩法最多60字，请检查筛选条件。');}
 }
 return <section ref={root} className="feed-panel live-feed" aria-labelledby="live-feed-title">
  <FeedTabs query={query}/><div className="live-feed-heading"><div><h2 id="live-feed-title">{query.sort==='recommended'?'为你发现更多分享':query.sort==='following'?'关注作者的分享':'最新分享'}</h2><p>{query.sort==='recommended'?'依据条件完整度、营地精选与发布时间排序。':query.sort==='following'?'按公开时间查看你关注作者的新内容。':'按公开时间排序，发现营地里的新内容。'}</p></div><button className="button secondary" disabled={busy} onClick={()=>void load('refresh')}><RefreshCw size={16}/>刷新</button></div>
  <form className="live-feed-filters" onSubmit={event=>{event.preventDefault();apply();}} aria-label="筛选公开分享">
   <FeedSelect label="分享类型" value={type} onChange={setType} options={[{value:'',label:'全部类型'},...COMMUNITY_POST_TYPES.map(id=>({value:id,label:POST_TYPE_LABELS[id]}))]}/>
   <label>适用版本<input placeholder="输入完整版本" value={version} onChange={e=>setVersion(e.target.value)} maxLength={120}/></label>
   <label>玩法<input placeholder="输入完整玩法" value={gameplay} onChange={e=>setGameplay(e.target.value)} maxLength={120}/></label>
   <FeedSelect label="板块" value={board} onChange={setBoard} options={[{value:'',label:'全部板块'},...(board&&!taxonomy.data?.boards.some(term=>term.id===board)?[{value:board,label:'当前板块（待核对）'}]:[]),...(taxonomy.data?.boards.map(term=>({value:term.id,label:term.name+(term.enabled?'':'（已停用）')}))??[])]}/>
   <FeedSelect label="标签" value={tag} onChange={setTag} options={[{value:'',label:'全部标签'},...(tag&&!taxonomy.data?.tags.some(term=>term.id===tag)?[{value:tag,label:'当前标签（待核对）'}]:[]),...(taxonomy.data?.tags.map(term=>({value:term.id,label:term.name+(term.enabled?'':'（已停用）')}))??[])]}/>
   <div className="live-filter-actions"><button className="button primary"><SlidersHorizontal size={16}/>应用筛选</button><button type="button" className="button secondary" onClick={()=>navigate(location.pathname+feedSearch({sort:query.sort}))}>清空筛选</button></div>
  </form>
  <p className="live-feed-note">版本与玩法按完整名称匹配。{query.cursor?'当前从分享链接指定的分页开始。':''}{restored?'已重新核对并恢复浏览记录。':''}</p>
  {taxonomy.error&&<div className="live-feed-feedback" role="alert"><p>{taxonomy.error}</p><button className="button secondary" onClick={taxonomy.retry}>重试读取筛选分类</button></div>}
  {formError&&<p className="live-feed-feedback" role="alert">{formError}</p>}
  {error&&<div className="live-feed-feedback" role="alert"><p>{error}</p><button className="button secondary" onClick={()=>invalidCursor?navigate(location.pathname+feedSearch({...query,cursor:undefined})):void load(items.length?'more':'initial')}>{invalidCursor?'从第一页重新浏览':'重试读取'}</button></div>}
  {busy&&<p className="live-feed-state" role="status">{restore&&!items.length?'正在核对已加载的分享并恢复位置…':'正在读取分享…'}</p>}
  {!busy&&!error&&!items.length&&<div className="live-feed-state"><h3>{query.sort==='following'?'关注作者还没有符合条件的分享':'这里还没有公开分享'}</h3><p>{query.sort==='following'?'可以放宽筛选，或在最新分享中打开作者主页，关注感兴趣的玩家。':'试试放宽筛选条件，或分享你的冒险发现。'}</p><Link className="button secondary" to={query.sort==='following'?location.pathname:'/create'}>{query.sort==='following'?'逛逛最新分享':'写一条分享'}<ArrowRight size={16}/></Link></div>}
  <div className="live-feed-posts">{items.map(post=><FeedCard key={post.id} post={post} from={{path,key:location.key}}/>)}</div>
  {cursor&&<div className="live-feed-more">{pageCount.current<MAX_FEED_PAGES?<button className="button secondary" disabled={busy} onClick={()=>void load('more')}>加载更多分享</button>:<Link className="button secondary" to={location.pathname+feedSearch({...query,cursor:decodePageCursor(cursor)})}>继续浏览下一页<ArrowRight size={16}/></Link>}</div>}
  {!busy&&!cursor&&items.length>0&&<p className="live-feed-end">已经看到这里的全部分享</p>}
 </section>;
}
function FeedCard({post,from}:{post:PublicQuestionSummary;from:{path:string;key:string}}){
 const [failed,setFailed]=useState(false);
 return <article className="live-post" data-feed-post={post.id}>
  <div className="live-post-byline">{post.author?.nickname?<Link to={'/users/'+post.author.userId}>{post.author.nickname}</Link>:<span>营地玩家</span>}<time dateTime={post.publishedAt}>{date(post.publishedAt)}</time></div>
  <div className="live-post-main"><div><Link className="post-title-link" to={'/questions/'+post.id} state={{feedReturn:from}}><h3>{postDisplayTitle(post)}</h3></Link><div className="live-post-meta"><span>{POST_TYPE_LABELS[post.type??'QUESTION']}</span><span>{post.version}</span>{post.gameplay&&<span>{post.gameplay}</span>}</div>{postTaxonomyLabel(post)&&<p className="live-post-meta">{postTaxonomyLabel(post)}</p>}{post.excerpt&&<p className="live-post-excerpt">{post.excerpt}</p>}</div>
   {post.hasImage&&<Link className="live-post-image" to={'/questions/'+post.id} state={{feedReturn:from}} aria-label={'阅读'+postDisplayTitle(post)}>{failed?<span>配图暂不可读</span>:<img src={'/api/v1/posts/'+post.id+'/images/0'} alt="" loading="lazy" onError={()=>setFailed(true)}/>}</Link>}
  </div>
 </article>;
}
