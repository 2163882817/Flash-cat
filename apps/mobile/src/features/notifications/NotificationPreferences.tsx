import {useEffect, useRef, useState} from 'react';
import type {FormEvent} from 'react';
import {DEFAULT_NOTIFICATION_QUIET_HOURS,decodeNotificationPreferencesInput} from '@lumi/contracts';
import type {decodeNotificationPreferences} from '@lumi/contracts';
import {AuthError} from '../auth/auth-client';
import {readNotificationPreferences, saveNotificationPreferences} from './notification-client';

type Preferences = ReturnType<typeof decodeNotificationPreferences>;
type Input = ReturnType<typeof decodeNotificationPreferencesInput>;
const controls=[
 ['replyEnabled','评论与回复'],['acceptedEnabled','答案采纳'],['likeEnabled','帖子点赞'],
 ['recruitmentEnabled','招募通知'],['eventEnabled','已订阅活动的提醒与取消通知'],['systemEnabled','帖子审核等系统通知'],
] as const;
function values(preferences?:Preferences) {
 return {replyEnabled:preferences?.replyEnabled??true,acceptedEnabled:preferences?.acceptedEnabled??true,
  likeEnabled:preferences?.likeEnabled??true,recruitmentEnabled:preferences?.recruitmentEnabled??true,
  eventEnabled:preferences?.eventEnabled??true,systemEnabled:preferences?.systemEnabled??true,
  quietHours:{...(preferences?.quietHours??DEFAULT_NOTIFICATION_QUIET_HOURS)}};
}

export function NotificationPreferences({owner}: {owner: string}) {
 const [current, setCurrent] = useState<Preferences | null>(null);
 const [form,setForm]=useState(()=>values());
 const [pending, setPending] = useState<Input | null>(null);
 const [busy, setBusy] = useState(false);
 const [error, setError] = useState('');
 const [notice, setNotice] = useState('');
 const mounted = useRef(false);
 const working = useRef(false);
 const reading = useRef(false);
 const sequence = useRef(0);
 const request = useRef<AbortController | null>(null);

 async function load() {
  if (working.current) return;
  request.current?.abort();
  const controller = new AbortController();
  request.current = controller;
  const ticket = ++sequence.current;
  reading.current = true;
  setBusy(true);
  setCurrent(null);
  setPending(null);
  setError('');
  setNotice('');
  try {
   const preferences = await readNotificationPreferences(owner, controller.signal);
   if (!mounted.current || ticket !== sequence.current) return;
   setCurrent(preferences);
   setForm(values(preferences));
  } catch {
   if (mounted.current && ticket === sequence.current && !controller.signal.aborted) {
    setError('通知设置暂未读取成功，请重新核对设置。');
   }
  } finally {
   if (mounted.current && ticket === sequence.current) {
    reading.current = false;
    setBusy(false);
   }
  }
 }

 useEffect(() => {
  mounted.current = true;
  void load();
  return () => {
   mounted.current = false;
   sequence.current++;
   request.current?.abort();
  };
 }, [owner]);

 async function save(input: Input) {
  if (working.current || reading.current) return;
  working.current = true;
  const ticket = ++sequence.current;
  setBusy(true);
  setPending(input);
  setError('');
  setNotice('');
  try {
   const result = await saveNotificationPreferences(owner, input);
   if (!mounted.current || ticket !== sequence.current) return;
   setCurrent(result);
   setForm(values(result));
   setPending(null);
   setNotice('通知设置已保存。');
  } catch (failure) {
   if (!mounted.current || ticket !== sequence.current) return;
   setCurrent(null);
   if (failure instanceof AuthError && failure.status === 409) {
    setPending(null);
    setError('设置已被其他设备修改，请重新核对后再保存。');
   } else if (failure instanceof AuthError && [401, 412].includes(failure.status)) {
    setError('登录状态已变化，请重新登录原账号后核对设置。');
   } else {
    setError('设置尚未确认保存，请原样重试。也可重新核对服务端设置。');
   }
  } finally {
   working.current = false;
   if (mounted.current && ticket === sequence.current) setBusy(false);
  }
 }

 function submit(event: FormEvent) {
  event.preventDefault();
  if(!current)return;
  let input:Input;
  try {input=decodeNotificationPreferencesInput({...form,expectedVersion:current.version});}
  catch {setError('请检查免打扰的起止时间与时区。开始和结束时间应不同。');return;}
  void save(input);
 }

 const disabled = busy || !!pending || !current;
 const unchanged=JSON.stringify(values(current??undefined))===JSON.stringify(form);
 return <details className="inbox-preferences">
  <summary>通知设置</summary>
  <form onSubmit={submit}>
   <p className="question-help">关闭某类通知后，该类消息停止投递。已收到的消息仍可查看。</p>
   <fieldset disabled={disabled}>
    <legend>通知类型</legend>
    {controls.map(([key,label])=><label key={key}><input type="checkbox" checked={form[key]}
      onChange={event=>setForm(previous=>({...previous,[key]:event.target.checked}))}/><span>{label}</span></label>)}
   </fieldset>
   <fieldset disabled={disabled}>
    <legend>免打扰</legend>
    <label><input type="checkbox" checked={form.quietHours.enabled}
      onChange={event=>setForm(previous=>({...previous,quietHours:{...previous.quietHours,enabled:event.target.checked}}))}/>
      <span>开启安静时段</span></label>
    <div className="inbox-quiet-times">
     {(['start','end'] as const).map(key=><label key={key}>{key==='start'?'开始时间':'结束时间'}
      <input type="time" value={form.quietHours[key]} required disabled={!form.quietHours.enabled}
       onChange={event=>setForm(previous=>({...previous,quietHours:{...previous.quietHours,[key]:event.target.value}}))}/></label>)}
     <label>时区<input type="text" value={form.quietHours.timeZone} maxLength={64} required disabled={!form.quietHours.enabled}
      onChange={event=>setForm(previous=>({...previous,quietHours:{...previous.quietHours,timeZone:event.target.value}}))}/></label>
    </div>
    <p className="question-help">结束时间早于开始时间时，安静时段延续到次日。站内消息照常保存。</p>
   </fieldset>
   {busy && <p role="status">正在核对通知设置…</p>}
   {error && <p className="question-feedback" role="alert">{error}</p>}
   {notice && <p role="status">{notice}</p>}
   <div className="inbox-actions">
    <button className="button primary" type="submit" disabled={disabled || unchanged}>保存通知设置</button>
    {pending && !busy && <button className="button secondary" type="button" onClick={() => void save(pending)}>原样重试设置</button>}
    <button className="button secondary" type="button" disabled={busy} onClick={() => void load()}>重新核对设置</button>
   </div>
  </form>
 </details>;
}
