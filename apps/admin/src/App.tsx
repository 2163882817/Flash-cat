import {OperationsWorkbench,workbenchQueueAnchor} from './OperationsWorkbench';
import {HealthMetricsPanel} from './HealthMetricsPanel';
import type {ReactNode} from 'react';
import type {AdminWorkbenchQueue} from '@lumi/contracts';
import {LineupReviews} from './LineupReviews';
import {CommunityEvents} from './CommunityEvents';
import {CatalogCorrections} from './CatalogCorrections';
import {ProfileReviewAvatar} from './ProfileReviewAvatar';
import {CommentReportReviews} from './CommentReportReviews';
import {LineupReportReviews} from './LineupReportReviews';
import {ProfileReportReviews} from './ProfileReportReviews';
import {UserManagement} from './UserManagement';
import {RecommendationRules} from './RecommendationRules';
import {ReportReviews} from './ReportReviews';
import {PostReviews} from './PostReviews';
import {useEffect,useRef,useState} from 'react';
import {KeyRound,LogOut,RefreshCw,ShieldCheck} from 'lucide-react';
import type {AdminAuditEntry,AdminIdentity,AdminRoleCode,ProfileReviewItem} from '@lumi/contracts';
import {AdminError,approveProfileReview,loginAdmin,logoutAdmin,readAdminAudit,readAdminConfig,readAdminSession,readProfileReviews,reauthenticateAdmin,rejectProfileReview,watchAdminIdentity} from './admin-client';
const roleNames:Record<AdminRoleCode,string>={BOARD_MODERATOR:'板块版主',DATA_EDITOR:'资料管理员',OPERATOR:'运营',SUPER_ADMIN:'超级管理员'};
const actions:Record<AdminAuditEntry['action'],string>={ADMIN_PROVISIONED:'配置后台身份',ADMIN_LOGIN:'后台登录',ADMIN_REAUTH:'重新认证',ADMIN_LOGOUT:'退出后台',ADMIN_ACCESS_DENIED:'操作校验',PROFILE_REVIEW_APPROVED:'资料审核通过',PROFILE_REVIEW_REJECTED:'资料审核驳回',PROFILE_PUBLICATION_HIDDEN:'公开主页下线',PROFILE_REPORT_UPDATED:'主页举报处理',USER_SANCTION_APPLIED:'施加用户处置',USER_SANCTION_LIFTED:'解除用户处置',POST_REVIEW_APPROVED:'帖子审核通过',POST_REVIEW_REJECTED:'帖子审核驳回',POST_REVIEW_HIDDEN:'帖子隐藏',POST_REVIEW_RESTORED:'帖子恢复待审',REPORT_CASE_UPDATED:'举报处理',COMMENT_REVIEWED:'评论审核',COMMENT_APPEAL_REVIEWED:'评论申诉复核',COMMENT_REPORT_UPDATED:'评论举报处理',RECOMMENDATION_UPDATED:'推荐规则更新',CATALOG_EDIT_SUBMITTED:'资料修订提交',CATALOG_EDIT_REVIEWED:'资料修订复核',CATALOG_PUBLISHED:'资料修订发布',CATALOG_CORRECTION_DECIDED:'玩家资料纠错处理',LINEUP_REVIEWED:'阵容审核',LINEUP_REVISION_HIDDEN:'阵容修订隐藏',LINEUP_REPORT_UPDATED:'阵容举报处理',RECRUITMENT_MESSAGE_REVIEWED:'招募留言审核',COMMUNITY_EVENT_DRAFT_SAVED:'活动草稿保存',COMMUNITY_EVENT_PUBLISHED:'活动发布',COMMUNITY_EVENT_CANCELLED:'活动取消'};
const canReview=(identity:AdminIdentity)=>identity.roles.some(role=>role.scope==='GLOBAL'&&['DATA_EDITOR','OPERATOR','SUPER_ADMIN'].includes(role.code));
const time=(value:string)=>new Intl.DateTimeFormat('zh-CN',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hour12:false}).format(new Date(value));
export function App(){
  const [identity,setIdentity]=useState<AdminIdentity|null>(null),[loading,setLoading]=useState(true),[enabled,setEnabled]=useState<boolean|null>(null),[error,setError]=useState(''),[busy,setBusy]=useState(false);
  const [loginName,setLoginName]=useState(''),[password,setPassword]=useState(''),[reauth,setReauth]=useState(false),[notice,setNotice]=useState('');
  const generation=useRef(0),mounted=useRef(false),events=useRef<ReturnType<typeof watchAdminIdentity>|null>(null);
  const operation=useRef(false),currentLogin=useRef<string|null>(null);
  const sessionExpired=()=>{generation.current++;currentLogin.current=null;setIdentity(null);setPassword('');setReauth(false);setNotice('后台会话已失效，请重新登录。');events.current?.announce();};
  async function verify(hide:boolean){if(!hide&&operation.current)return;const ticket=++generation.current;if(hide){currentLogin.current=null;setIdentity(null);setLoading(true);setBusy(false);setReauth(false);setPassword('');}setError('');try{const active=await readAdminConfig();if(!mounted.current||ticket!==generation.current)return;setEnabled(active);const account=active?await readAdminSession():null;if(mounted.current&&ticket===generation.current){const changed=currentLogin.current!==(account?.loginName??null),lost=changed&&currentLogin.current!==null&&!account;if(lost)events.current?.announce();currentLogin.current=account?.loginName??null;setIdentity(account);if(changed){setPassword('');setReauth(false);}}}catch(e){if(mounted.current&&ticket===generation.current){currentLogin.current=null;setIdentity(null);setReauth(false);setPassword('');setError(e instanceof Error?e.message:'后台会话暂不可用。');}}finally{if(mounted.current&&ticket===generation.current)setLoading(false);}}
  useEffect(()=>{mounted.current=true;events.current=watchAdminIdentity(()=>void verify(true));const focus=()=>{if(document.visibilityState==='visible')void verify(false);};window.addEventListener('focus',focus);document.addEventListener('visibilitychange',focus);const timer=setInterval(focus,30000);void verify(true);return()=>{mounted.current=false;generation.current++;clearInterval(timer);events.current?.close();window.removeEventListener('focus',focus);document.removeEventListener('visibilitychange',focus);};},[]);
  async function authenticate(){if(operation.current)return;operation.current=true;setBusy(true);setError('');setNotice('');const ticket=++generation.current;try{const result=reauth?await reauthenticateAdmin(password):await loginAdmin(loginName,password);if(mounted.current&&ticket===generation.current){currentLogin.current=result?.loginName??null;setIdentity(result);setReauth(false);setNotice(reauth?'近期认证已更新。':'');events.current?.announce();}}catch(e){if(mounted.current&&ticket===generation.current)setError(e instanceof AdminError?e.message:'身份验证未通过。');}finally{operation.current=false;if(mounted.current&&ticket===generation.current){setBusy(false);setPassword('');}}}
  async function logout(){if(operation.current)return;operation.current=true;setBusy(true);const ticket=++generation.current;try{await logoutAdmin();if(mounted.current&&ticket===generation.current){setIdentity(null);setReauth(false);setPassword('');setNotice('已退出后台。');events.current?.announce();}}catch(e){if(mounted.current&&ticket===generation.current)setError(e instanceof Error?e.message:'退出失败，请重试。');}finally{operation.current=false;if(mounted.current&&ticket===generation.current)setBusy(false);}}
  return <><header className="admin-header"><div><img src="/assets/lumi/logo.png" alt="噜咪营地"/><span>运营后台</span></div><span className="admin-header-note"><ShieldCheck size={16}/>独立身份验证</span></header><main className="admin-main">
    {loading?<section className="admin-panel"><p role="status">正在确认后台身份…</p></section>:<>
      {error&&<div className="admin-feedback" role="alert"><span>{error}</span><button className="button secondary" disabled={busy} onClick={()=>void verify(true)}>重新确认</button></div>}{notice&&<p className="admin-notice" role="status">{notice}</p>}
      {!identity||reauth?<section className="admin-panel admin-login"><p className="eyebrow">噜咪营地 · 管理员入口</p><h1>{reauth?'重新验证身份':'登录运营后台'}</h1><p className="intro">{reauth?'输入管理员密码完成认证。':'使用管理员账号和密码登录。'}</p>
        {enabled===false?<p className="intro">后台认证尚未启用，请联系负责人配置。</p>:<form onSubmit={event=>{event.preventDefault();void authenticate();}}>{!reauth&&<label>管理员账号<input autoComplete="username" value={loginName} maxLength={48} onChange={event=>setLoginName(event.target.value)} required/></label>}<label>管理员密码<input type="password" autoComplete="current-password" value={password} minLength={12} maxLength={128} onChange={event=>setPassword(event.target.value)} required/></label><div className="form-actions">{reauth&&<button className="button secondary" disabled={busy} type="button" onClick={()=>{setReauth(false);setPassword('');}}>取消</button>}<button className="button primary" disabled={busy||enabled!==true}><KeyRound size={17}/>{busy?'正在验证…':reauth?'确认重新认证':'验证并登录'}</button></div></form>}
        {!reauth&&<p className="login-note">管理员身份由负责人单独配置，社区邮箱登录不会授予后台权限。</p>}
      </section>:<>
        <section className="admin-panel admin-session"><div><p className="eyebrow">后台会话</p><h1>{identity.loginName}</h1><p className="intro">已使用管理员账号和密码登录。</p></div><button className="button secondary" disabled={busy} onClick={()=>void logout()}><LogOut size={16}/>退出后台</button><div className="roles"><h2>当前授权范围</h2>{identity.roles.map((role,index)=><p key={index}><ShieldCheck size={16}/><strong>{roleNames[role.code]}</strong><span>{role.scope==='GLOBAL'?'全局':role.boardName}</span></p>)}</div><dl><div><dt>会话到期 · 北京时间</dt><dd>{time(identity.expiresAt)}</dd></div><div><dt>近期认证有效至 · 北京时间</dt><dd>{time(identity.freshPasswordUntil)}</dd></div></dl><p className="field-help">闲置30分钟后需重新登录。高权限操作需要近期重新验证密码。</p><button className="button secondary" disabled={busy} onClick={()=>{setReauth(true);setError('');setNotice('');}}>重新认证</button></section>
        {canReview(identity)&&<OperationsWorkbench key={'workbench-'+identity.loginName} login={identity.loginName} expired={sessionExpired}/>}
        {identity.roles.some(role=>role.scope==='GLOBAL'&&['DATA_EDITOR','SUPER_ADMIN'].includes(role.code))&&<><QueueTarget queue="catalogCorrections" key={'catalog-corrections-'+identity.loginName}><CatalogCorrections login={identity.loginName} expired={sessionExpired}/></QueueTarget><QueueTarget queue="catalogReviews" key={'catalog-reviews-'+identity.loginName}><CatalogEditReviews login={identity.loginName} expired={sessionExpired}/></QueueTarget><CatalogCandidates key={'catalog-'+identity.loginName} login={identity.loginName} expired={sessionExpired}/></>}
        {identity.roles.some(role=>role.scope==='GLOBAL'&&['OPERATOR','SUPER_ADMIN'].includes(role.code))&&<><HealthMetricsPanel key={'health-metrics-'+identity.loginName} login={identity.loginName} expired={sessionExpired}/><QueueTarget queue="endedEvents" key={'events-'+identity.loginName}><CommunityEvents login={identity.loginName} expired={sessionExpired}/></QueueTarget><RecommendationRules key={'recommendation-'+identity.loginName} login={identity.loginName} expired={sessionExpired}/><QueueTarget queue="postReviews" key={'post-reviews-'+identity.loginName}><PostReviews login={identity.loginName} expired={sessionExpired}/></QueueTarget><QueueTarget queue="lineupReviews" key={'lineup-reviews-'+identity.loginName}><LineupReviews login={identity.loginName} expired={sessionExpired}/></QueueTarget><QueueTarget queue="commentReviews" key={'comments-'+identity.loginName}><CommentReviews login={identity.loginName} expired={sessionExpired}/></QueueTarget><QueueTarget queue="commentAppeals" key={'comment-appeals-'+identity.loginName}><CommentAppealReviews login={identity.loginName} expired={sessionExpired}/></QueueTarget><QueueTarget queue="commentReports" key={'comment-reports-'+identity.loginName}><CommentReportReviews login={identity.loginName} expired={sessionExpired}/></QueueTarget><QueueTarget queue="lineupReports" key={'lineup-reports-'+identity.loginName}><LineupReportReviews login={identity.loginName} expired={sessionExpired}/></QueueTarget><QueueTarget queue="profileReports" key={'profile-reports-'+identity.loginName}><ProfileReportReviews login={identity.loginName} expired={sessionExpired}/></QueueTarget><QueueTarget queue="postReports" key={'reports-'+identity.loginName}><ReportReviews login={identity.loginName} expired={sessionExpired}/></QueueTarget><UserManagement key={'users-'+identity.loginName} login={identity.loginName} expired={sessionExpired}/></>}
        <Audit key={identity.loginName} identity={identity} expired={sessionExpired}/>
        {canReview(identity)&&<QueueTarget queue="profileReviews" key={'reviews-'+identity.loginName}><ProfileReviews expired={sessionExpired}/></QueueTarget>}
      </>}
    </>}
  </main><footer className="admin-footer">噜咪营地 · 运营身份与安全记录</footer></>;
}
function QueueTarget({queue,children}:{queue:AdminWorkbenchQueue;children:ReactNode}){
  return <div id={workbenchQueueAnchor(queue)} tabIndex={-1} className="operations-workbench-target">{children}</div>;
}
function Audit({identity,expired}:{identity:AdminIdentity;expired:()=>void}){
  const [items,setItems]=useState<AdminAuditEntry[]>([]),[cursor,setCursor]=useState<string|null>(null),[busy,setBusy]=useState(true),[error,setError]=useState('');const mounted=useRef(false),generation=useRef(0);
  async function load(next?:string){const ticket=++generation.current;setBusy(true);setError('');try{const page=await readAdminAudit(next);if(mounted.current&&ticket===generation.current){setItems(previous=>next?[...previous,...page.items.filter(item=>!previous.some(old=>old.id===item.id))]:page.items);setCursor(page.nextCursor);}}catch(e){if(mounted.current&&ticket===generation.current){if(e instanceof AdminError&&e.status===401)expired();else setError('暂时无法读取安全审计，请重试。');}}finally{if(mounted.current&&ticket===generation.current)setBusy(false);}}
  useEffect(()=>{mounted.current=true;void load();return()=>{mounted.current=false;generation.current++;};},[identity.loginName]);
  return <section className="admin-panel audit-panel"><div className="section-heading"><div><h2>我的安全审计</h2><p className="intro">只展示当前管理员的身份与权限校验事件。</p></div><button className="button secondary" disabled={busy} onClick={()=>void load()}><RefreshCw size={16}/>刷新记录</button></div>{error&&<div className="admin-feedback" role="alert"><span>{error}</span><button className="button secondary" disabled={busy} onClick={()=>void load()}>重试</button></div>}{busy&&!items.length?<p role="status">正在读取审计记录…</p>:!items.length&&!error?<p className="intro">暂无安全事件。</p>:<ol className="audit-list">{items.map(item=><li key={item.id}><div className="audit-heading"><strong>{actions[item.action]}</strong><span>{item.outcome==='SUCCESS'?'成功':item.outcome==='FAILURE'?'失败':'已拒绝'}</span></div><time dateTime={item.createdAt}>{time(item.createdAt)}</time>{item.action==='ADMIN_PROVISIONED'&&<p>{item.reason}</p>}<details><summary>事件详情</summary>{item.action!=='ADMIN_PROVISIONED'&&<p>{item.reason}</p>}<p className="audit-summary">{item.beforeSummary.authenticated!==undefined&&item.afterSummary.authenticated!==undefined?`${item.beforeSummary.authenticated?'已登录':'未登录'} → ${item.afterSummary.authenticated?'已登录':'未登录'}`:item.afterSummary.enabled?'后台身份已启用':''}</p></details></li>)}</ol>}{cursor&&<button className="button secondary" disabled={busy} onClick={()=>void load(cursor)}>加载更多</button>}</section>;
}
function ProfileReviews({expired}:{expired:()=>void}){
  const [items,setItems]=useState<ProfileReviewItem[]>([]),[cursor,setCursor]=useState<string|null>(null),[busy,setBusy]=useState(true),[error,setError]=useState(''),[notice,setNotice]=useState('');
  const [confirming,setConfirming]=useState<ProfileReviewItem|null>(null),[rejecting,setRejecting]=useState<ProfileReviewItem|null>(null),[reason,setReason]=useState('');
  const mounted=useRef(false),generation=useRef(0),working=useRef(false);
  async function load(next?:string,preserveError=false){
    if(working.current)return;const ticket=++generation.current;setBusy(true);if(!preserveError)setError('');setConfirming(null);setRejecting(null);
    try{const page=await readProfileReviews(next);if(mounted.current&&ticket===generation.current){setItems(previous=>next?[...previous,...page.items.filter(item=>!previous.some(old=>old.id===item.id))]:page.items);setCursor(page.nextCursor);}}
    catch(e){if(mounted.current&&ticket===generation.current){if(e instanceof AdminError&&e.status===401)expired();else setError(e instanceof AdminError&&e.status===403?'当前角色无权审核资料。':'暂时无法读取待审队列，请重试。');}}
    finally{if(mounted.current&&ticket===generation.current)setBusy(false);}
  }
  useEffect(()=>{mounted.current=true;void load();return()=>{mounted.current=false;generation.current++;};},[]);
  async function decide(item:ProfileReviewItem,action:'approve'|'reject'){
    if(working.current)return;working.current=true;setBusy(true);setError('');setNotice('');const ticket=++generation.current;let refresh=false;
    try{
      if(action==='approve')await approveProfileReview(item.id);else await rejectProfileReview(item.id,reason.trim());
      if(mounted.current&&ticket===generation.current){setItems(previous=>previous.filter(old=>old.id!==item.id));setConfirming(null);setRejecting(null);setReason('');setNotice(action==='approve'?'已通过该条资料修改，公开主页已更新。':'已驳回该条资料修改，玩家可修改后重新提交。');}
    }catch(e){
      if(mounted.current&&ticket===generation.current){
        if(e instanceof AdminError&&e.status===401)expired();
        else if(e instanceof AdminError&&e.status===409){setConfirming(null);setRejecting(null);setError('该条待审已被处理、替换或撤回，请核对刷新后的内容。');refresh=true;}
        else setError(e instanceof AdminError&&e.status===403?'当前角色无权执行该操作。':'操作未完成，请重试。');
      }
    }finally{working.current=false;if(mounted.current&&ticket===generation.current){setBusy(false);if(refresh)void load(undefined,true);}}
  }
  return <section className="admin-panel audit-panel"><div className="section-heading"><div><h2>资料修改审核</h2><p className="intro">头像、昵称与简介先审后展示；批准后立即更新公开主页，驳回时旧版本继续公开。</p></div><button className="button secondary" disabled={busy} onClick={()=>void load()}><RefreshCw size={16}/>刷新队列</button></div>
    {error&&<div className="admin-feedback" role="alert"><span>{error}</span><button className="button secondary" disabled={busy} onClick={()=>void load()}>重试</button></div>}{notice&&<p className="admin-notice" role="status">{notice}</p>}
    {busy&&!items.length?<p role="status">正在读取待审队列…</p>:!items.length&&!error?<p className="intro">暂无待审的资料修改。</p>:<ol className="audit-list">{items.map(item=><li key={item.id}>
      <div className="audit-heading"><strong>{item.submitted.nickname}</strong>{item.misleading&&<span className="review-flag">含易误导表述</span>}<time dateTime={item.createdAt}>{time(item.createdAt)}</time></div>
      <div className="review-avatar-pair"><ProfileReviewAvatar revisionId={item.id} variant="submitted" mediaId={item.submitted.avatarMediaId}/><ProfileReviewAvatar revisionId={item.id} variant="public" mediaId={item.currentPublic?.avatarMediaId??null}/></div>
      <p className="review-line">新简介：{item.submitted.bio||'（空）'}</p>
      <p className="review-line review-current">当前公开：{item.currentPublic?`${item.currentPublic.nickname} / ${item.currentPublic.bio||'（空简介）'}`:'（该账号尚未公开过资料）'}</p>
      <div className="form-actions review-actions"><button className="button secondary" disabled={busy} onClick={()=>{setRejecting(null);setConfirming(item);}}>通过…</button><button className="button secondary" disabled={busy} onClick={()=>{setConfirming(null);setRejecting(item);setReason('');}}>驳回…</button></div>
      {confirming?.id===item.id&&<div className="review-confirm" role="group" aria-label="确认通过"><p>确认通过后，公开主页立即显示新头像、昵称和简介，并记录审计。</p><div className="form-actions"><button className="button secondary" disabled={busy} onClick={()=>setConfirming(null)}>取消</button><button className="button primary" disabled={busy} onClick={()=>void decide(item,'approve')}>确认通过</button></div></div>}
      {rejecting?.id===item.id&&<div className="review-confirm" role="group" aria-label="驳回资料修改"><label className="review-reason-label">驳回理由（会展示给玩家，必填）<textarea value={reason} maxLength={500} rows={3} onChange={event=>setReason(event.target.value)}/></label><div className="form-actions"><button className="button secondary" disabled={busy} onClick={()=>{setRejecting(null);setReason('');}}>取消</button><button className="button primary" disabled={busy||!reason.trim()} onClick={()=>void decide(item,'reject')}>确认驳回</button></div></div>}
    </li>)}</ol>}
    {cursor&&<button className="button secondary" disabled={busy} onClick={()=>void load(cursor)}>加载更多</button>}
  </section>;
}
import {CommentReviews} from './CommentReviews';

import {CommentAppealReviews} from './CommentAppealReviews';

import {CatalogCandidates} from './CatalogCandidates';

import {CatalogEditReviews} from './CatalogEditReviews';
