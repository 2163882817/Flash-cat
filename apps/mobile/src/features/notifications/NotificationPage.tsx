import {useEffect,useRef,useState} from 'react';
import {Link,useLocation,useNavigate} from 'react-router-dom';
import {Bell,RefreshCw} from 'lucide-react';
import {NOTIFICATION_CATEGORIES} from '@lumi/contracts';
import type {decodeNotification,NotificationCategory} from '@lumi/contracts';
import {AuthError} from '../auth/auth-client';
import {useAccount} from '../auth/AccountContext';
import {loginUrlFromLocation} from '../auth/login-return';
import {useNotifications} from './NotificationContext';
import {NotificationPreferences} from './NotificationPreferences';
import {readNotifications,readNotificationUpdates,markNotification,openNotification,markAllNotifications} from './notification-client';
import {mergeInboxItems} from './inbox-items';
import '../profile/profile.css';
import './notifications.css';

type Item=ReturnType<typeof decodeNotification>;
const categories=Object.keys(NOTIFICATION_CATEGORIES) as NotificationCategory[];
const titles:Record<Item['kind'],string>={
 REPLY:'收到一条新评论或回复',ACCEPTED:'你的答案被采纳了',POST_LIKES:'你的帖子收到点赞',
 RECRUITMENT_APPROVED:'你的招募报名已通过',RECRUITMENT_MEMBER_JOINED:'有新成员加入招募',
 RECRUITMENT_MEMBER_LEFT:'招募成员有变动',RECRUITMENT_CLOSED:'招募已关闭',
 EVENT_START_REMINDER:'已订阅的活动即将开始',EVENT_END_REMINDER:'已订阅的活动即将截止',EVENT_CANCELLED:'已订阅的活动已取消',
 SYSTEM_POST_APPROVED:'你的帖子审核通过',SYSTEM_POST_REJECTED:'你的帖子审核未通过',
};
const labels:Record<Item['kind'],string>={
 REPLY:'查看回复',ACCEPTED:'查看答案',POST_LIKES:'查看帖子',RECRUITMENT_APPROVED:'查看招募',
 RECRUITMENT_MEMBER_JOINED:'查看招募',RECRUITMENT_MEMBER_LEFT:'查看招募',RECRUITMENT_CLOSED:'查看招募',
 EVENT_START_REMINDER:'查看活动',EVENT_END_REMINDER:'查看活动',EVENT_CANCELLED:'查看取消说明',
 SYSTEM_POST_APPROVED:'查看我的帖子',SYSTEM_POST_REJECTED:'查看审核结果',
};
const format=new Intl.DateTimeFormat('zh-CN',{timeZone:'Asia/Shanghai',dateStyle:'medium',timeStyle:'short'});
type Action={id:string;open:boolean}|{readThrough:string;category:NotificationCategory};

export function NotificationPage(){
 const {user,loading,generation,verificationError}=useAccount();
 const location=useLocation();
 return <section className="surface account-page inbox-page">
  <div className="account-heading"><h1><Bell size={24}/>营地消息</h1></div>
  <p className="question-help">消息保存在站内。前台每 30 秒核对一次，返回前台时补取新消息。</p>
  {loading||verificationError?<p role="status">正在核对登录状态…</p>:user
   ?<AccountInbox key={user.id+':'+generation} owner={user.id}/>
   :<p><Link className="button primary" to={loginUrlFromLocation(location)}>登录后查看消息</Link></p>}
  <p className="question-help"><Link to="/local/messages">查看本机演示消息</Link></p>
 </section>;
}

function AccountInbox({owner}:{owner:string}) {
 const [category,setCategory]=useState<NotificationCategory>();
 return <>
  <NotificationPreferences owner={owner}/>
  <div className="filter-chips inbox-categories" role="group" aria-label="消息分类">
   <button type="button" aria-pressed={!category} className={!category?'selected':''} onClick={()=>setCategory(undefined)}>全部消息</button>
   {categories.map(value=><button type="button" key={value} aria-pressed={category===value} className={category===value?'selected':''}
    onClick={()=>setCategory(value)}>{NOTIFICATION_CATEGORIES[value]}</button>)}
  </div>
  <List key={category??'all'} owner={owner} category={category}/>
 </>;
}

function List({owner,category}:{owner:string;category?:NotificationCategory}){
 const {revision,refresh,count}=useNotifications();
 const navigate=useNavigate();
 const selected=category??'INTERACTION',categoryLabel=NOTIFICATION_CATEGORIES[selected];
 const [items,setItems]=useState<Item[]>([]);
 const [cursor,setCursor]=useState<string|null>(null);
 const [unread,setUnread]=useState(false);
 const [busy,setBusy]=useState(false);
 const [error,setError]=useState('');
 const [notice,setNotice]=useState('');
 const [pending,setPending]=useState<Action>();
 const [readThrough,setReadThrough]=useState<string|null>(null);
 const [categoryUnread,setCategoryUnread]=useState(false);
 const [confirmation,setConfirmation]=useState<string>();
 const mounted=useRef(false),working=useRef(false),reading=useRef(false),request=useRef<AbortController|null>(null);
 const confirming=useRef(false),cancelButton=useRef<HTMLButtonElement>(null);
 const loaded=useRef<Item[]>([]);
 const syncCursor=useRef<string|null>(null);
 const nextKnown=useRef(0);
 const seenRevision=useRef(revision);

 function show(rows:Item[]){
  loaded.current=rows;
  setItems(rows);
 }

 function beginRead(){
  if(document.visibilityState!=='visible'||working.current||confirming.current||reading.current)return;
  const controller=new AbortController();
  request.current=controller;
  reading.current=true;setBusy(true);setError('');
  return controller;
 }

 function finishRead(controller:AbortController){
  if(request.current===controller){
   request.current=null;reading.current=false;setBusy(false);
  }
 }

 async function load(after?:string){
  const controller=beginRead();
  if(!controller)return;
  if(!after){
   show([]);setCursor(null);setReadThrough(null);syncCursor.current=null;nextKnown.current=0;
  }
  try{
   const page=await readNotifications(owner,unread,after,controller.signal,category);
   if(controller.signal.aborted)return;
   show(after?mergeInboxItems(loaded.current,page.items):page.items);
   if(!after)syncCursor.current=page.syncCursor??null;
   setCursor(page.nextCursor);
   setReadThrough(page.readThrough);
   setCategoryUnread(page.categoryUnread??page.interactionUnread??page.items.some(item=>item.unread));
  }catch{
   if(!controller.signal.aborted)setError('暂时无法读取消息。');
  }finally{
   finishRead(controller);
  }
 }

 async function synchronize(){
  if(!syncCursor.current){await load();return;}
  const controller=beginRead();
  if(!controller)return;
  const offset=nextKnown.current>=loaded.current.length?0:nextKnown.current;
  const known=loaded.current.slice(offset,offset+50).map(item=>item.id);
  try{
   for(let batch=0;batch<5;batch++){
    const since:string=syncCursor.current;
    const checked=batch===0?known:[];
    const page=await readNotificationUpdates(owner,unread,since,checked,controller.signal,category);
    if(controller.signal.aborted)return;
    if(page.hasMore&&page.syncCursor===since)throw Error('消息增量游标未前进');
    show(mergeInboxItems(loaded.current,[...page.items,...page.refreshed],checked));
    syncCursor.current=page.syncCursor;
    setReadThrough(page.readThrough);
    setCategoryUnread(page.categoryUnread);
    if(batch===0)nextKnown.current=offset+known.length;
    if(!page.hasMore)break;
   }
  }catch(cause){
   if(!controller.signal.aborted){
    if(cause instanceof AuthError&&cause.status===400)syncCursor.current=null;
    setError('暂时无法补取消息。已加载的消息仍可查看。');
   }
  }finally{
   finishRead(controller);
  }
 }

 useEffect(()=>{
  mounted.current=true;
  const pause=()=>{
   request.current?.abort();request.current=null;reading.current=false;
   if(!working.current)setBusy(false);
  };
  const onVisibility=()=>{if(document.visibilityState!=='visible')pause();};
  document.addEventListener('visibilitychange',onVisibility);
  window.addEventListener('pagehide',pause);
  return()=>{
   mounted.current=false;
   request.current?.abort();request.current=null;reading.current=false;
   document.removeEventListener('visibilitychange',onVisibility);
   window.removeEventListener('pagehide',pause);
  };
 },[]);
 useEffect(()=>{void load();},[unread]);
 useEffect(()=>{
  if(seenRevision.current!==revision){seenRevision.current=revision;void synchronize();}
 },[revision]);
 useEffect(()=>{if(confirmation)cancelButton.current?.focus();},[confirmation]);

 async function act(input:Action){
  if(working.current||reading.current)return;
  working.current=true;setBusy(true);setPending(input);setError('');setNotice('');
  let completed=false;
  try{
   if('readThrough' in input){
    await markAllNotifications(owner,input.readThrough,input.category);
    if(mounted.current)setNotice(`已标记本次核对范围内的${NOTIFICATION_CATEGORIES[input.category]}消息。新消息仍保留未读。`);
   }else if(input.open){
    const result=await openNotification(input.id,owner);
    if(!mounted.current)return;
    if(!result.available)setNotice('这条消息暂不可查看，已标记为已读。');
    else if(result.recruitmentId)navigate('/recruitments/'+result.recruitmentId);
    else if(result.eventId)navigate('/events/'+result.eventId);
    else if(result.ownPostId)navigate('/me/questions/'+result.ownPostId);
    else if(result.likedPostId)navigate('/questions/'+result.likedPostId);
    else navigate('/questions/'+result.postId+'?notification='+input.id+'#notification-reply');
   }else{
    const result=await markNotification(input.id,owner);
    if(result.id!==input.id)throw Error();
    if(mounted.current)setNotice('已标记为已读。');
   }
   completed=true;
   if(mounted.current)setPending(undefined);
  }catch(e){
   if(mounted.current)setError(e instanceof AuthError&&[401,412].includes(e.status)
    ?'登录已变化，请重新登录原账号后核对。':'操作结果待确认。可以原样重试或刷新消息。');
  }finally{
   working.current=false;
   if(mounted.current){
    if(completed){void load();refresh();}
    else setBusy(false);
   }
  }
 }

 const locked=busy||!!pending||!!confirmation;
 return <>
  <div className="inbox-toolbar">
   <div className="filter-chips" role="group" aria-label="已读筛选">
    <button aria-pressed={!unread} className={!unread?'selected':''} disabled={locked} onClick={()=>setUnread(false)}>全部状态</button>
    <button aria-pressed={unread} className={unread?'selected':''} disabled={locked} onClick={()=>setUnread(true)}>
     未读{!category&&count!==null?'（'+count+'）':''}</button>
   </div>
   <button className="button secondary" disabled={busy||!!confirmation}
    onClick={()=>{setPending(undefined);setNotice('');refresh();}}><RefreshCw size={16}/>刷新消息</button>
   <button className="button secondary" disabled={locked||!readThrough||!categoryUnread} onClick={()=>{
    if(readThrough){confirming.current=true;setConfirmation(readThrough);setNotice('');}
   }}>{categoryLabel}全部已读</button>
  </div>
  {confirmation&&<div className="inbox-confirmation" role="group" aria-labelledby="inbox-confirm-title">
   <h2 id="inbox-confirm-title">将{categoryLabel}消息全部标记为已读？</h2>
   <p>包括该分类尚未加载的消息。此次核对后收到的新消息保留未读。</p>
   <div className="inbox-actions">
    <button ref={cancelButton} className="button secondary" onClick={()=>{confirming.current=false;setConfirmation(undefined);void synchronize();}}>取消</button>
    <button className="button primary" onClick={()=>{
     confirming.current=false;setConfirmation(undefined);void act({readThrough:confirmation,category:selected});
    }}>确认全部已读</button>
   </div>
  </div>}
  {error&&<p className="question-feedback" role="alert">{error}</p>}
  {notice&&<p role="status">{notice}</p>}
  {pending&&!busy&&<button className="button secondary" onClick={()=>void act(pending)}>原样重试</button>}
  {busy&&<p role="status">正在核对消息…</p>}
  {!busy&&!error&&!items.length&&<p className="account-state">{unread?'暂无未读消息':'暂无消息'}</p>}
  <ul className="inbox-list">{items.map(item=><li key={item.id}>
   <div><h2>{!item.available?'这条消息暂不可查看':item.kind==='POST_LIKES'&&item.likeCount
    ?`你的帖子收到 ${item.likeCount} 个赞`:titles[item.kind]}{item.unread&&<span className="inbox-unread">未读</span>}</h2>
    <p className="question-help">{format.format(new Date(item.createdAt))}</p>
    {item.cancellationReason&&<p className="question-help event-cancellation-reason">{item.cancellationReason}</p>}
   </div>
   <div className="inbox-actions">
    {item.available&&<button className="button secondary" disabled={locked} onClick={()=>void act({id:item.id,open:true})}>{labels[item.kind]}</button>}
    {item.unread&&<button className="button secondary" disabled={locked} onClick={()=>void act({id:item.id,open:false})}>标记已读</button>}
   </div>
  </li>)}</ul>
  {cursor&&<button className="button secondary" disabled={locked} onClick={()=>void load(cursor)}>加载更多消息</button>}
 </>;
}
