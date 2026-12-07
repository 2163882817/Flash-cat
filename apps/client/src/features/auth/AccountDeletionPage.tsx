import {useEffect,useRef,useState} from 'react';
import {Link,useLocation,useNavigate,useSearchParams} from 'react-router-dom';
import {decodeEmailAddress} from '@lumi/contracts';
import {AuthError,authPost} from './auth-client';
import {useAccount} from './AccountContext';
import {loginUrlForTarget} from './login-return';
import './auth.css';
import './account-deletion.css';

type Challenge={challengeId:string;expiresAt:string;resendAfterSeconds:number};
const message=(error:unknown)=>error instanceof AuthError&&error.status===422?'验证码无效、已过期或已使用，也可能账号状态不允许本次操作。撤回申请需在提交后7天内完成。':error instanceof Error?error.message:'操作未完成，请稍后重试。';
export function AccountDeletionPage(){
  const {user,setAccount}=useAccount(),[params]=useSearchParams(),location=useLocation(),navigate=useNavigate();
  const restore=params.get('mode')==='restore';
  return <section className="email-auth deletion-page" aria-labelledby="deletion-title">
    <Link className="auth-back" to="/me">返回我的资料</Link><h1 id="deletion-title">{restore?'撤回注销申请':'申请注销账号'}</h1>
    {restore&&typeof location.state?.submittedUntil==='string'&&Number.isFinite(Date.parse(location.state.submittedUntil))&&<div className="deletion-feedback" role="status"><strong>注销申请已提交，账号已停用。</strong><p>可撤回至北京时间 {new Intl.DateTimeFormat('zh-CN',{timeZone:'Asia/Shanghai',dateStyle:'medium',timeStyle:'short'}).format(new Date(location.state.submittedUntil))}。</p></div>}
    {!restore&&!user?<><p className="auth-intro">申请注销前，请先登录并验证本账号的邮箱。</p><Link className="button primary" to={loginUrlForTarget('/settings/deletion')}>前往邮箱登录</Link><p><Link to="/settings/deletion?mode=restore">已有注销申请？验证邮箱撤回</Link></p></>:<DeletionForm key={(restore?'restore':'delete')+':'+(user?.id??'guest')} restore={restore} onDeleted={until=>{navigate('/settings/deletion?mode=restore',{replace:true,state:{submittedUntil:until}});setAccount(null);}} onRestored={()=>navigate('/settings/deletion?mode=restore',{replace:true,state:null})}/>}
  </section>;
}
function DeletionForm({restore,onDeleted,onRestored}:{restore:boolean;onDeleted:(until:string)=>void;onRestored:()=>void}){
  const [email,setEmail]=useState(''),[code,setCode]=useState(''),[confirmed,setConfirmed]=useState(false);
  const [challenge,setChallenge]=useState<(Challenge&{resendAt:number})|null>(null),[now,setNow]=useState(Date.now());
  const [busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState(''),[restored,setRestored]=useState(false);
  const mounted=useRef(false),working=useRef(false);
  useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;};},[]);
  useEffect(()=>{if(!challenge)return;const timer=setInterval(()=>setNow(Date.now()),1000);return()=>clearInterval(timer);},[challenge]);
  const seconds=challenge?Math.max(0,Math.ceil((challenge.resendAt-now)/1000)):0;
  const expired=!!challenge&&Date.parse(challenge.expiresAt)<=now;
  let validEmail=false;try{decodeEmailAddress(email);validEmail=true;}catch{}
  async function send(){
    if(working.current)return;working.current=true;setBusy(true);setError('');setNotice('');
    try{const result=await authPost<Challenge>('deletion/'+(restore?'restore/request':'request'),{email:decodeEmailAddress(email)});
      if(mounted.current){setChallenge({...result,resendAt:Date.now()+result.resendAfterSeconds*1000});setNow(Date.now());setCode('');setNotice('验证码已发送，请查看收件箱或垃圾邮件文件夹。');}
    }catch(e){if(mounted.current)setError(message(e));}finally{working.current=false;if(mounted.current)setBusy(false);}
  }
  async function submit(){
    if(working.current||!challenge||expired||(!restore&&!confirmed))return;working.current=true;setBusy(true);setError('');setNotice('');
    try{
      const result=await authPost<{withdrawUntil?:string;restored?:boolean}>('deletion/'+(restore?'restore':'submit'),{email:decodeEmailAddress(email),challengeId:challenge.challengeId,code,...(!restore?{confirmed}: {})});
      if(!mounted.current)return;
      if(restore&&result.restored===true){setRestored(true);setCode('');setChallenge(null);onRestored();}
      else if(!restore&&typeof result.withdrawUntil==='string'&&Number.isFinite(Date.parse(result.withdrawUntil)))onDeleted(result.withdrawUntil);
      else setError('服务响应不完整，请刷新页面确认账号状态。');
    }catch(e){if(mounted.current)setError(message(e));}finally{working.current=false;if(mounted.current)setBusy(false);}
  }
  if(restored)return <div className="deletion-feedback" role="status"><h2>注销申请已撤回</h2><p>账号已恢复使用，之前的登录仍然失效，请用原邮箱重新登录。</p><Link className="button primary" to="/login">前往邮箱登录</Link></div>;
  return <>
    <p className="auth-intro">{restore?'验证申请注销时使用的邮箱。只有在7天撤回窗口内，才能恢复账号；恢复后需要重新登录。':'提交后立即退出所有设备，账号暂不可用，公开主页停止展示。7天内可通过原邮箱撤回，原有登录不会恢复。'}</p>
    {!restore&&<div className="deletion-explanation"><h2>提交前请确认</h2><ul><li>停用期间只能验证邮箱撤回注销，不能正常登录或操作社区。</li><li>账号通知与活动提醒将暂停，本机私人缓存会清理；本机草稿仍按原账号保留。</li><li>超过 7 天撤回窗口后，系统将执行最终清理：撤回公开帖子、下线公开资料、评论保留无身份占位并记入删除清单（备份恢复后仍会重放清理）。如需留存记录，请先<Link to="/settings/export">导出个人数据副本</Link>。</li></ul></div>}
    <form className="auth-form" onSubmit={event=>{event.preventDefault();void submit();}}>
      <label htmlFor="deletion-email">{restore?'原账号邮箱':'当前账号邮箱'}</label><input id="deletion-email" type="email" autoComplete="email" maxLength={254} required disabled={busy} value={email} onChange={event=>{setEmail(event.target.value);setCode('');setChallenge(null);setError('');setNotice('');}}/>
      <label htmlFor="deletion-code">六位邮箱验证码</label><div className="auth-code-row"><input id="deletion-code" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} required disabled={busy} value={code} onChange={event=>setCode(event.target.value.replace(/\D/g,''))}/><button type="button" className="button secondary" disabled={busy||!validEmail||seconds>0} onClick={()=>void send()}>{seconds>0?`${seconds}秒后重发`:'获取验证码'}</button></div>
      {expired&&<p className="form-error" role="status">验证码已过期，请重新获取。</p>}
      {!restore&&<label className="deletion-consent"><input type="checkbox" checked={confirmed} disabled={busy} onChange={event=>setConfirmed(event.target.checked)}/><span>我已了解停用影响、7天撤回期限与数据清理范围，确认申请注销。</span></label>}
      {error&&<p className="form-error" role="alert">{error}</p>}{notice&&<p className="deletion-notice" role="status">{notice}</p>}
      <div className="deletion-actions"><Link className="button secondary" to="/me">暂不操作</Link><button className="button primary" disabled={busy||!validEmail||!challenge||expired||code.length!==6||(!restore&&!confirmed)}>{busy?'正在处理…':restore?'验证并撤回注销':'确认停用并申请注销'}</button></div>
    </form>
    {!restore&&<p className="auth-help"><Link to="/settings/deletion?mode=restore">已提交过申请？撤回注销</Link></p>}
  </>;
}
