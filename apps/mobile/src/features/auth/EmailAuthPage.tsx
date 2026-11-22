import {useEffect,useRef,useState} from 'react';
import {Link,useNavigate,useSearchParams} from 'react-router-dom';
import {decodeEmailAddress} from '@lumi/contracts';
import {authPost,getAuthConfiguration} from './auth-client';
import type {Account,AuthConfiguration} from './auth-client';
import {useAccount} from './AccountContext';
import {loginUrlForTarget,policyUrlWithReturn,readLoginReturn} from './login-return';
import './auth.css';

export function EmailAuthPage(){
  const {user,loading,setAccount,logout}=useAccount();
  const navigate=useNavigate(),[params]=useSearchParams(),returnTo=readLoginReturn(params);
  const [mode,setMode]=useState<'LOGIN'|'REGISTER'>('LOGIN'),[email,setEmail]=useState(''),[code,setCode]=useState('');
  const [challenge,setChallenge]=useState<{challengeId:string;expiresAt:string;resendAt:number}|null>(null);
  const [config,setConfig]=useState<AuthConfiguration|null>(null),[error,setError]=useState(''),[notice,setNotice]=useState(''),[busy,setBusy]=useState(false);
  const [terms,setTerms]=useState(false),[privacy,setPrivacy]=useState(false),[age,setAge]=useState(''),[now,setNow]=useState(Date.now());
  const mounted=useRef(true);
  useEffect(()=>{mounted.current=true;getAuthConfiguration().then(value=>{if(mounted.current)setConfig(value);}).catch(e=>{if(mounted.current)setError(e.message);});return()=>{mounted.current=false;};},[]);
  useEffect(()=>{if(!loading&&user&&returnTo)navigate(returnTo,{replace:true});},[loading,user?.id,returnTo,navigate]);
  useEffect(()=>{if(!challenge)return;const timer=setInterval(()=>setNow(Date.now()),1000);return()=>clearInterval(timer);},[challenge]);
  const remaining=challenge?Math.max(0,Math.ceil((challenge.resendAt-now)/1000)):0;
  const expired=!!challenge&&Date.parse(challenge.expiresAt)<=now;
  let validEmail=false;try{decodeEmailAddress(email);validEmail=true;}catch{/* Wait for a complete address. */}
  function reset(){setChallenge(null);setCode('');setError('');setNotice('');}
  async function sendCode(){
    setBusy(true);setError('');setNotice('');
    try{const result=await authPost<{challengeId:string;expiresAt:string;resendAfterSeconds:number}>('email/request',{email:decodeEmailAddress(email),purpose:mode});if(!mounted.current)return;setChallenge({...result,resendAt:Date.now()+result.resendAfterSeconds*1000});setNow(Date.now());setCode('');setNotice('验证码已发送，请查看收件箱或垃圾邮件文件夹。');}
    catch(e){if(mounted.current)setError(e instanceof Error?e.message:'验证码发送失败，请重试。');}
    finally{if(mounted.current)setBusy(false);}
  }
  async function submit(){
    if(!config||!challenge)return;setBusy(true);setError('');
    try{const body={email:decodeEmailAddress(email),challengeId:challenge.challengeId,code,...(mode==='REGISTER'?{acceptedUserAgreement:terms,acceptedPrivacyPolicy:privacy,ageBand:age,userAgreementVersion:config.policy.userAgreementVersion,privacyPolicyVersion:config.policy.privacyPolicyVersion}:{})};const result=await authPost<{user:Account}>('email/'+(mode==='REGISTER'?'register':'login'),body);setAccount(result.user);if(mounted.current){reset();navigate(returnTo??'/',{replace:true});}}
    catch(e){if(mounted.current)setError(e instanceof Error?e.message:'暂时无法完成，请重试。');}
    finally{if(mounted.current)setBusy(false);}
  }
  return <section className="email-auth" aria-labelledby="email-auth-title"><Link to={returnTo??'/'} className="auth-back">{returnTo?'← 返回刚才的页面':'← 返回营地'}</Link><h1 id="email-auth-title">{user?'欢迎回到营地':mode==='REGISTER'?'用邮箱开启冒险':'和冒险伙伴再见面'}</h1><p className="auth-intro">{user?'你的邮箱账号已登录。':'使用邮箱验证码，无需设置密码。'}</p>
    {loading?<p role="status">正在读取登录状态…</p>:user?<div className="auth-signed-in"><p>已登录为 <strong>{user.nickname}</strong></p><Link className="button primary" to={returnTo??'/'}>{returnTo?'返回原页面':'返回社区'}</Link><button type="button" className="button secondary" disabled={busy} onClick={async()=>{setBusy(true);try{await logout();reset();}catch(e){setError(e instanceof Error?e.message:'退出失败，请重试。');}finally{setBusy(false);}}}>退出登录</button></div>:<>
    <div className="auth-modes" aria-label="账号操作">{(['LOGIN','REGISTER'] as const).map(value=><button key={value} type="button" aria-pressed={mode===value} disabled={busy} onClick={()=>{setMode(value);reset();}}>{value==='LOGIN'?'邮箱登录':'注册账号'}</button>)}</div>
    {returnTo&&<p className="auth-return-note">登录成功后，将返回刚才的页面。</p>}<form onSubmit={e=>{e.preventDefault();void submit();}} className="auth-form">
      <label htmlFor="auth-email">邮箱地址</label><input id="auth-email" name="email" type="email" autoComplete="email" placeholder="name@example.com" value={email} maxLength={254} required disabled={busy} onChange={e=>{setEmail(e.target.value);reset();}} aria-describedby="auth-email-help"/><p id="auth-email-help" className="auth-help">请填写能正常接收邮件的邮箱。</p>
      <label htmlFor="auth-code">邮箱验证码</label><div className="auth-code-row"><input id="auth-code" name="code" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} placeholder="6 位数字" value={code} required disabled={busy} onChange={e=>setCode(e.target.value)} aria-describedby="auth-code-help"/><button type="button" className="button secondary" disabled={!config||!validEmail||busy||remaining>0} onClick={()=>void sendCode()}>{remaining?`${remaining} 秒后重发`:'获取验证码'}</button></div><p className="auth-help" id="auth-code-help">{expired?'验证码已过期，请重新获取。':'验证码 5 分钟内有效，仅可使用一次。'}</p>
      {mode==='REGISTER'&&<><label htmlFor="auth-age">年龄范围</label><select id="auth-age" required value={age} disabled={busy} onChange={e=>setAge(e.target.value)}><option value="">请选择</option><option value="AT_LEAST_14">已满 14 周岁</option><option value="UNDER_14">未满 14 周岁</option></select>{age==='UNDER_14'&&<p className="form-error">暂不支持未满 14 周岁的用户注册。</p>}<div className="auth-consents"><label><input type="checkbox" checked={terms} required disabled={busy} onChange={e=>setTerms(e.target.checked)}/><span>我已阅读并同意 <Link target="_blank" rel="noopener" to={policyUrlWithReturn(config?.policy.userAgreementUrl??'/auth-policy?document=terms',returnTo)}>《用户协议》</Link></span></label><label><input type="checkbox" checked={privacy} required disabled={busy} onChange={e=>setPrivacy(e.target.checked)}/><span>我已阅读并同意 <Link target="_blank" rel="noopener" to={policyUrlWithReturn(config?.policy.privacyPolicyUrl??'/auth-policy?document=privacy',returnTo)}>《隐私政策》</Link></span></label></div></>}
      <button className="button primary auth-submit" disabled={busy||!config||!challenge||expired||!/^\d{6}$/.test(code)||(mode==='REGISTER'&&(!terms||!privacy||age!=='AT_LEAST_14'))}>{busy?'正在处理…':mode==='REGISTER'?'验证并注册':'验证并登录'}</button>
    </form></>}
    {notice&&<p role="status" className="auth-notice">{notice}</p>}{error&&<p role="alert" className="form-error auth-error">{error}</p>}<p className="auth-scope">邮箱账号用于登录；目前社区发布、收藏与报名仍保存在当前浏览器。</p>{config?.development&&<p className="auth-help">当前为开发环境，协议为开发验收版本。</p>}
    <p className="auth-help"><Link to="/settings/deletion?mode=restore">撤回注销申请</Link></p>
  </section>;
}
export function AuthPolicyPage(){const [params]=useSearchParams();const privacy=params.get('document')==='privacy',returnTo=readLoginReturn(params);return <article className="email-auth auth-policy"><Link to={loginUrlForTarget(returnTo)} className="auth-back">← 返回邮箱登录</Link><h1>{privacy?'隐私政策':'用户协议'}</h1><p>开发验收版本 v1。本页面供本地开发与注册流程验收使用，正式发布前需替换为审核后的完整协议。</p>{privacy?<><h2>邮箱与账号数据</h2><p>注册时使用邮箱发送一次性验证码并验证邮箱控制权。邮箱以密文保存，检索值和验证码使用带密钥摘要；邮件服务会接收收件地址和邮件内容。</p><h2>登录与保存</h2><p>登录凭据保存在 HttpOnly Cookie 中。账号资料、协议同意版本和验证码状态存入开发数据库；社区演示内容保存在当前浏览器。</p></>:<><h2>注册与使用</h2><p>须填写本人可接收邮件的邮箱，输入有效验证码并主动同意用户协议和隐私政策。当前开发版本仅支持已满 14 周岁的用户注册。</p><h2>账号与内容</h2><p>请勿转交验证码或冒用他人邮箱。请遵守营地公约，不发布违法、骚扰或侵权内容。验证码仅证明邮箱控制权，不代表实名认证。</p></>}<p>协议标识：{privacy?'dev-privacy-v1':'dev-user-agreement-v1'}</p><Link to="/about">查看营地说明</Link></article>;}
