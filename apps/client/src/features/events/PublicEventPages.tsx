import {useEffect,useRef,useState} from 'react';
import {Link,useParams,useSearchParams} from 'react-router-dom';
import {ArrowLeft,ExternalLink} from 'lucide-react';
import {COMMUNITY_EVENT_STATES,decodeCommunityEventState} from '@lumi/contracts';
import type {CommunityEventState,PublicCommunityEvent} from '@lumi/contracts';
import {Empty,PageHeading,Tag} from '../../components';
import {listPublicEvents,PublicEventError,readPublicEvent} from './public-event-client';
import {EventSubscription} from './EventSubscription';
import './events.css';

const states=Object.keys(COMMUNITY_EVENT_STATES) as CommunityEventState[];
function selectedState(query:URLSearchParams):CommunityEventState {
  try {return decodeCommunityEventState(query.get('state'));} catch {return 'ONGOING';}
}
const listUrl=(state:CommunityEventState)=>state==='ONGOING'?'/events':'/events?state='+state;
const sourceLabel=(event:PublicCommunityEvent)=>event.sourceKind==='OFFICIAL'?'游戏官方来源':'社区来源';

function EventTime({date,zone}:{date:string;zone:string}) {
  const format=new Intl.DateTimeFormat('zh-CN',{timeZone:zone,dateStyle:'medium',timeStyle:'short'});
  return <time dateTime={date}>{format.format(new Date(date))}</time>;
}

function EventFacts({event,detail=false}:{event:PublicCommunityEvent;detail?:boolean}) {
  const zone=event.sourceTimeZone;
  return <dl className="public-event-facts">
    <div><dt>开始</dt><dd><EventTime date={event.startsAt} zone={zone}/></dd></div>
    <div><dt>截止</dt><dd>{event.endsAt?<EventTime date={event.endsAt} zone={zone}/>:'截止时间待确认'}</dd></div>
    <div><dt>来源时区</dt><dd>{zone}</dd></div>
    <div><dt>适用版本</dt><dd>{event.gameVersion}</dd></div>
    {detail ? <>
      <div><dt>平台</dt><dd>{event.platform??'全平台'}</dd></div>
      <div><dt>区服</dt><dd>{event.server??'全区服'}</dd></div>
      <div><dt>最近核对</dt><dd><EventTime date={event.checkedAt} zone={zone}/></dd></div>
    </> : <div><dt>平台与区服</dt><dd>{event.platform??'全平台'} · {event.server??'全区服'}</dd></div>}
  </dl>;
}

function EventList({state}:{state:CommunityEventState}) {
  const [items,setItems]=useState<PublicCommunityEvent[]>([]);
  const [cursor,setCursor]=useState<string|null>(null);
  const [busy,setBusy]=useState(true);
  const [error,setError]=useState(false);
  const request=useRef<AbortController|null>(null);

  async function load(after?:string) {
    request.current?.abort();
    const controller=new AbortController();
    request.current=controller;
    setBusy(true);setError(false);
    try {
      const page=await listPublicEvents(state,controller.signal,after);
      if (controller.signal.aborted) return;
      setItems(previous=>after
        ? [...previous,...page.items.filter(item=>!previous.some(loaded=>loaded.id===item.id))]
        : page.items);
      setCursor(page.nextCursor);
    } catch {
      if (!controller.signal.aborted) setError(true);
    } finally {
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  useEffect(()=>{void load();return()=>request.current?.abort();},[state]);

  return <section className="public-event-results" aria-label={COMMUNITY_EVENT_STATES[state]+'的活动'} aria-busy={busy}>
    {items.map(event=><article className="surface public-event-card" key={event.id}>
      <div className="public-event-labels"><Tag>{sourceLabel(event)}</Tag><span>{COMMUNITY_EVENT_STATES[event.state]}</span></div>
      <h2><Link to={'/events/'+event.id+(state==='ONGOING'?'':'?state='+state)}>{event.title}</Link></h2>
      <EventFacts event={event}/>
    </article>)}
    {!busy && !error && !items.length && <div className="surface"><Empty title={`暂无${COMMUNITY_EVENT_STATES[state]}的活动`}
      description="可以切换到其他状态查看。"/></div>}
    {error && <div className="public-event-feedback"><p role="alert">暂时无法读取活动。</p>
      <button type="button" className="button secondary" onClick={()=>void load(cursor??undefined)}>重试</button></div>}
    {busy && <p role="status">{items.length?'正在加载更多活动…':'正在加载活动…'}</p>}
    {cursor && !error && <div><button type="button" className="button secondary" disabled={busy}
      onClick={()=>void load(cursor)}>加载更多活动</button></div>}
  </section>;
}

export function PublicEventListPage() {
  const [query]=useSearchParams();
  const state=selectedState(query);
  return <>
    <PageHeading title="游戏活动" description="查看活动时间、适用范围和参与方式。"
      action={<Link className="button secondary" to="/events/topics">营地主题角</Link>}/>
    <nav className="public-event-filters standalone-filters" aria-label="活动状态">
      {states.map(value=><Link key={value} to={listUrl(value)}
        aria-current={state===value?'page':undefined}>{COMMUNITY_EVENT_STATES[value]}</Link>)}
    </nav>
    <EventList key={state} state={state}/>
  </>;
}

function EventDetail({id,back}:{id:string;back:string}) {
  const [event,setEvent]=useState<PublicCommunityEvent>();
  const [failure,setFailure]=useState<'missing'|'temporary'>();
  const [retry,setRetry]=useState(0);
  useEffect(()=>{
    const controller=new AbortController();
    void readPublicEvent(id,controller.signal).then(item=>{
      if (!controller.signal.aborted) setEvent(item);
    },error=>{
      if (!controller.signal.aborted) setFailure(error instanceof PublicEventError && [400,404].includes(error.status)
        ?'missing':'temporary');
    });
    return()=>controller.abort();
  },[id,retry]);
  return <article className="surface article-panel public-event-detail">
    <Link className="text-link" to={back}><ArrowLeft size={16}/>返回活动列表</Link>
    {failure ? <div className="public-event-feedback">
      <h1>{failure==='missing'?'这项活动暂不可用':'暂时无法读取活动'}</h1>
      {failure==='temporary' && <button type="button" className="button secondary"
        onClick={()=>{setFailure(undefined);setRetry(value=>value+1);}}>重试</button>}
    </div> : event ? <>
      <div className="public-event-labels"><Tag>{sourceLabel(event)}</Tag><span>{COMMUNITY_EVENT_STATES[event.state]}</span></div>
      <h1>{event.title}</h1>
      {event.cancellationReason && <><h2>取消说明</h2><p>{event.cancellationReason}</p></>}
      <EventFacts event={event} detail/>
      <h2>参与方式</h2>
      <p>{event.participation}</p>
      <a className="button secondary" href={event.sourceUrl} target="_blank" rel="noopener noreferrer">查看原始来源<ExternalLink size={16}/></a>
      <EventSubscription id={event.id} canSubscribe={event.state==='UPCOMING' || (event.state==='ONGOING' && event.endsAt!==null)}/>
    </> : <p role="status">正在加载活动…</p>}
  </article>;
}

export function PublicEventDetailPage() {
  const {id=''}=useParams();
  const [query]=useSearchParams();
  return <EventDetail key={id} id={id} back={listUrl(selectedState(query))}/>;
}
