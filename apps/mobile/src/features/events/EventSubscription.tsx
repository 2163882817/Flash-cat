import {useEffect,useRef,useState} from 'react';
import {Link,useLocation} from 'react-router-dom';
import {COMMUNITY_EVENT_REMINDERS,decodeCommunityEventSubscription} from '@lumi/contracts';
import type {CommunityEventReminder} from '@lumi/contracts';
import {useAccount} from '../auth/AccountContext';
import {authenticatedWrite,AuthError,withAuthLock} from '../auth/auth-client';
import {loginUrlFromLocation} from '../auth/login-return';

const path=(id:string)=>'events/'+encodeURIComponent(id)+'/subscription';

export function EventSubscription({id,canSubscribe}:{id:string;canSubscribe:boolean}) {
  const {user,loading,generation,verificationError}=useAccount();
  const location=useLocation();
  if (loading || verificationError) return null;
  if (user) return <SubscriptionControls key={user.id+':'+generation} id={id} owner={user.id}/>;
  return canSubscribe?<p><Link className="button secondary" to={loginUrlFromLocation(location)}>登录后订阅提醒</Link></p>:null;
}

function SubscriptionControls({id,owner}:{id:string;owner:string}) {
  const [subscription,setSubscription]=useState<ReturnType<typeof decodeCommunityEventSubscription>>();
  const [error,setError]=useState('');
  const [busy,setBusy]=useState(true);
  const request=useRef<AbortController|null>(null);

  async function refresh() {
    request.current?.abort();
    const controller=new AbortController();
    request.current=controller;
    setBusy(true);setError('');
    try {
      const current=await withAuthLock(async()=>{
        if (controller.signal.aborted) throw new DOMException('Aborted','AbortError');
        const response=await fetch('/api/v1/'+path(id),{cache:'no-store',signal:controller.signal,
          headers:{'X-Expected-Account':owner}});
        if (!response.ok) throw new AuthError(response.status);
        return decodeCommunityEventSubscription((await response.json()).data);
      });
      if (!controller.signal.aborted) setSubscription(current);
    } catch {
      if (!controller.signal.aborted) setError('暂时无法读取提醒设置。');
    } finally {
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  useEffect(()=>{void refresh();return()=>request.current?.abort();},[id,owner]);

  async function change(reminder:CommunityEventReminder|null) {
    if (!subscription || busy) return;
    const controller=new AbortController();
    request.current=controller;
    setBusy(true);setError('');
    try {
      const result=await authenticatedWrite('PUT',path(id),{reminder,expectedVersion:subscription.version},
        undefined,owner,undefined,{signal:controller.signal});
      if (!controller.signal.aborted) setSubscription(decodeCommunityEventSubscription(result));
    } catch (cause) {
      if (controller.signal.aborted) return;
      setSubscription(undefined);
      setError(cause instanceof AuthError && cause.status===409
        ?'活动时间或订阅已变化，请重新读取。':'暂未确认变更，请重新读取订阅。');
    } finally {
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  return <section className="public-event-subscription" aria-label="活动提醒">
    <h2>活动提醒</h2>
    {error && <div className="public-event-feedback"><p role="alert">{error}</p>
      <button type="button" className="button secondary" disabled={busy} onClick={()=>void refresh()}>重新读取提醒</button></div>}
    {busy && !subscription && <p role="status">正在读取提醒设置…</p>}
    {subscription && <>
      <p role="status">{subscription.reminder?'已订阅'+COMMUNITY_EVENT_REMINDERS[subscription.reminder]:'尚未订阅'}</p>
      {(subscription.canRemindBeforeStart || subscription.canRemindBeforeEnd) &&
        <p>通常提前 30 分钟发送一次站内提醒。临近活动时订阅，会在所选时间点前尽快发送。</p>}
      {!subscription.notificationsEnabled &&
        <p>活动通知已关闭。<Link className="text-link" to="/messages">前往通知设置</Link></p>}
      {!subscription.canRemindBeforeStart && !subscription.canRemindBeforeEnd && <p>当前没有可设置的新提醒。</p>}
      <div className="public-event-labels">
        {subscription.canRemindBeforeStart && <button type="button" className="button secondary"
          disabled={busy || subscription.reminder==='BEFORE_START'} onClick={()=>void change('BEFORE_START')}>开始前提醒</button>}
        {subscription.canRemindBeforeEnd && <button type="button" className="button secondary"
          disabled={busy || subscription.reminder==='BEFORE_END'} onClick={()=>void change('BEFORE_END')}>截止前提醒</button>}
        {subscription.reminder && <button type="button" className="button secondary" disabled={busy}
          onClick={()=>void change(null)}>取消订阅</button>}
      </div>
    </>}
  </section>;
}
