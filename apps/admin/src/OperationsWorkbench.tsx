import {useEffect,useRef,useState} from 'react';
import {ArrowUpRight,RefreshCw} from 'lucide-react';
import type {AdminWorkbench,AdminWorkbenchQueue} from '@lumi/contracts';
import {AdminError,readAdminWorkbench} from './admin-client';
import './operations-workbench.css';

const groups:readonly {title:string;queues:readonly AdminWorkbenchQueue[]}[]=[
  {title:'待审内容',queues:['postReviews','commentReviews','profileReviews','lineupReviews','recruitmentMessageReviews']},
  {title:'举报案件',queues:['postReports','commentReports']},
  {title:'申诉',queues:['commentAppeals']},
  {title:'资料核查',queues:['catalogReviews','catalogCorrections']},
  {title:'活动',queues:['endedEvents']},
  {title:'异常任务',queues:['publicationFailures','interactionNotificationFailures','recruitmentNotificationFailures','searchFailures']},
];

const labels:Record<AdminWorkbenchQueue,string>={
  postReviews:'帖子待审',commentReviews:'评论待审',profileReviews:'用户资料待审',lineupReviews:'阵容待审',
  recruitmentMessageReviews:'招募留言待审',postReports:'帖子举报待处理',commentReports:'评论举报待处理',
  commentAppeals:'评论申诉待处理',catalogReviews:'资料修订待审',catalogCorrections:'玩家资料纠错待处理',
  endedEvents:'已截止活动',publicationFailures:'内容发布',interactionNotificationFailures:'互动通知',
  recruitmentNotificationFailures:'招募通知',searchFailures:'搜索索引',
};

export const workbenchQueueAnchor=(queue:AdminWorkbenchQueue)=>'operations-'+queue;
const capturedTime=new Intl.DateTimeFormat('zh-CN',{dateStyle:'medium',timeStyle:'medium',timeZone:'Asia/Shanghai'});
const countFormat=new Intl.NumberFormat('zh-CN');

export function OperationsWorkbench({login,expired}:{login:string;expired:()=>void}) {
  const [snapshot,setSnapshot]=useState<AdminWorkbench>();
  const [busy,setBusy]=useState(true);
  const [error,setError]=useState('');
  const request=useRef<AbortController|null>(null);

  async function refresh(){
    request.current?.abort();
    const controller=new AbortController();
    request.current=controller;
    setBusy(true);
    setError('');
    try{
      const result=await readAdminWorkbench(login,controller.signal);
      if(!controller.signal.aborted)setSnapshot(result);
    }catch(cause){
      if(controller.signal.aborted)return;
      if(cause instanceof AdminError && [401,412].includes(cause.status)){expired();return;}
      if(cause instanceof AdminError && cause.status===403){
        setSnapshot(undefined);
        setError('当前账号已无权查看运营工作台。');
      }else{
        setError('暂时无法读取运营工作台，请重试。');
      }
    }finally{
      if(!controller.signal.aborted)setBusy(false);
    }
  }

  useEffect(()=>{void refresh();return()=>request.current?.abort();},[login]);
  const visible=snapshot ? groups.map(group=>({...group,queues:group.queues.filter(key=>snapshot.counts[key]!==undefined)}))
    .filter(group=>group.queues.length>0) : [];
  return <section className="admin-panel" aria-labelledby="operations-workbench-heading">
    <div className="section-heading">
      <div>
        <h2 id="operations-workbench-heading">运营工作台</h2>
        {snapshot && <p className="field-help">核对时间 <time dateTime={snapshot.capturedAt}>
          {capturedTime.format(new Date(snapshot.capturedAt))}
        </time> · 北京时间</p>}
      </div>
      <button type="button" className="button secondary" disabled={busy}
        onClick={()=>void refresh()}><RefreshCw size={16}/>刷新工作台</button>
    </div>
    {error&&<p className="admin-feedback" role="alert">{error}</p>}
    {busy&&!snapshot&&<p role="status">正在读取工作台…</p>}
    {snapshot&&!visible.length&&<p className="intro">当前账号暂无可查看的队列。</p>}
    {snapshot&&visible.length>0&&<div className="operations-workbench-grid">{visible.map(group=><section
      className="operations-workbench-group" key={group.title} aria-label={group.title}>
      <h3>{group.title}</h3>
      <ul>{group.queues.map(key=>{
        const count=countFormat.format(snapshot.counts[key]??0);
        return <li key={key}>{key.endsWith('Failures')
          ?<div className="operations-workbench-row"><span>{labels[key]}</span><strong>{count}</strong></div>
          :<a className="operations-workbench-row" href={'#'+workbenchQueueAnchor(key)}>
            <span>{labels[key]}</span><strong>{count}</strong><ArrowUpRight size={15}/></a>}
        </li>;
      })}</ul>
    </section>)}</div>}
  </section>;
}
