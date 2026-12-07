import {dismissReview,isReviewDismissed,watchReviewDismissal} from './review-dismissal';
import {FollowControl} from '../community/FollowControl';
import {useEffect,useRef,useState} from 'react';
import type {FormEvent} from 'react';
import {Link,useLocation,useParams} from 'react-router-dom';
import type {CommunityProfileFields,PrivateProfileDto,ProfileReviewStatusDto,PublicProfileDto} from '@lumi/contracts';
import {ArrowLeft,ArrowUpRight,X} from 'lucide-react';
import {useAccount} from '../auth/AccountContext';
import {useCamp} from '../../context';
import {Modal} from '../../components';
import {loginUrlFromLocation} from '../auth/login-return';
import {ProfileAvatar} from './ProfileAvatar';
import {AvatarPicker} from './AvatarPicker';
import {LogoutControl} from './LogoutControl';
import {ProfileReadError,ProfileUpdateError,readOwnProfile,readOwnReviewStatus,readPublicProfile,updateOwnProfile} from './profile-client';
import './profile.css';
import {ProfileBlockControl} from '../blocks/ProfileBlockControl';

function ProfileFields({profile,owner,privateImage=false}:{profile:CommunityProfileFields;owner:string;privateImage?:boolean}){
  return <div className="account-profile-fields"><ProfileAvatar owner={owner} mediaId={profile.avatarMediaId} privateImage={privateImage}/><div><h2>{profile.nickname}</h2><p className="account-bio">{profile.bio||'还没有填写简介。'}</p></div></div>;
}
function ProfileRejectionNotice({reason,owner,reviewedAt}:{reason:string;owner:string;reviewedAt:string}){
  const [dismissed,setDismissed]=useState(()=>isReviewDismissed(owner,reviewedAt)),[error,setError]=useState('');
  useEffect(()=>watchReviewDismissal(owner,()=>setDismissed(isReviewDismissed(owner,reviewedAt))),[owner,reviewedAt]);
  const close=()=>{if(dismissReview(owner,reviewedAt))setDismissed(true);else setError('暂时无法保存关闭状态，请允许浏览器保存本站数据后重试。');};
  if(dismissed)return null;
  return <div className="profile-review-banner rejected" role="status"><div className="profile-review-heading"><strong>上次修改未通过审核</strong><button type="button" className="icon-button profile-review-dismiss" aria-label="关闭驳回提示" onClick={close}><X size={18}/></button></div><p>{reason}</p><p>可以修改后重新提交，公开资料保持不变。</p>{error&&<p role="alert">{error}</p>}</div>;
}
export function MyProfilePage(){
  const {user,loading,generation,verificationError}=useAccount(),location=useLocation();
  const {compose}=useCamp();
  return <section className="surface account-page" aria-labelledby="my-profile-title">
    <div className="account-heading"><div><p className="account-eyebrow">我的营地</p><h1 id="my-profile-title">我的资料</h1></div><div className="button-row">{user&&!loading&&!verificationError&&<LogoutControl key={user.id+':'+generation}/>}</div></div>
    {user&&<Link className="account-back" to="/?sort=following">关注作者的分享</Link>}{user&&<Link className="account-back" to="/settings/blocks">管理拉黑名单</Link>}
    {user&&<Link className="account-back account-deletion-link" to="/settings/deletion">注销与撤回</Link>}
    {user&&<Link className="account-back account-deletion-link" to="/me/questions">我的创作</Link>}{user&&<Link className="account-back account-deletion-link" to="/me/drafts">我的云草稿</Link>}
    {user&&<Link className="account-back account-deletion-link" to="/me/bookmarks">我的收藏</Link>}{user&&<Link className="account-back account-deletion-link" to="/me/reports">我的举报</Link>}
    {user&&<Link className="account-back account-deletion-link" to="/me/catalog-corrections">我的资料纠错</Link>}
    {user&&<Link className="account-back account-deletion-link" to="/me/catalog-bookmarks">我的资料收藏</Link>}{user&&<Link className="account-back account-deletion-link" to="/me/lineup-bookmarks">我的阵容收藏</Link>}
    {user&&<Link className="account-back account-deletion-link" to="/me/comment-appeals">我的评论申诉</Link>}
    {loading?<p role="status" className="account-state">正在读取登录状态…</p>:user?<OwnProfile key={user.id+':'+generation}/>:<div className="account-state"><p>登录后可查看自己的社区资料。</p><Link className="button primary" to={loginUrlFromLocation(location)}>前往邮箱登录</Link></div>}
    {user&&<div className="account-local"><div><strong>当前账号的本机记录</strong><p>草稿按账号保留；本机收藏、消息和互动记录在退出后清理。</p></div><div className="button-row"><button className="button secondary" onClick={()=>compose()}>继续草稿</button><Link to="/me/records">查看账号记录<ArrowUpRight size={15}/></Link></div></div>}
    <div className="account-local"><div><strong>本机演示记录</strong><p>此前在这个浏览器保存的资料、收藏与报名意向，仍可单独查看。</p></div><Link to="/local/me">查看本机记录<ArrowUpRight size={15}/></Link></div>
  </section>;
}
function OwnProfile(){
  const {setAccount}=useAccount();
  const [data,setData]=useState<PrivateProfileDto|null>(null),[error,setError]=useState(''),[attempt,setAttempt]=useState(0),[busy,setBusy]=useState(true);
  const [editing,setEditing]=useState(false),[notice,setNotice]=useState('');
  const [review,setReview]=useState<ProfileReviewStatusDto|null>(null);
  useEffect(()=>{let active=true;setBusy(true);setError('');setData(null);
    Promise.all([readOwnProfile(),readOwnReviewStatus()]).then(([value,status])=>{if(active){setData(value);setReview(status);}}).catch(e=>{if(active){if(e instanceof ProfileReadError&&e.status===401)setAccount(null);else setError(e instanceof ProfileReadError?e.message:'暂时无法读取资料，请重试。');}}).finally(()=>{if(active)setBusy(false);});
    return()=>{active=false;};
  },[attempt]);
  if(busy)return <p role="status" className="account-state">正在读取个人资料…</p>;
  if(error)return <div className="account-state"><p role="alert">{error}</p><button className="button secondary" onClick={()=>setAttempt(value=>value+1)}>重试</button></div>;
  if(!data)return <p className="account-state">暂时没有可显示的资料。</p>;
  return <>
    {data.publishedProfile?<div className="account-published"><ProfileFields profile={data.publishedProfile} owner={data.userId}/><Link className="account-public-link" to={'/users/'+data.userId}>查看公开主页<ArrowUpRight size={16}/></Link></div>:<p className="account-state">资料尚未公开，提交修改并通过审核后即可展示。</p>}
    <button className="button secondary" onClick={()=>{setNotice('');setEditing(true);}}>修改头像、昵称和简介</button>
    {notice&&<p role="status" className="account-state profile-notice">{notice}</p>}
    {data.pendingProfile&&<div className="account-unpublished"><h2>{review?.pending?'待审核的资料':'尚未公开的资料'}</h2><p>{review?.pending?'这些内容仅自己可见；审核通过前，公开主页仍显示已公开资料。':'这些内容仅自己可见，需提交审核后才能公开。'}</p><ProfileFields profile={data.pendingProfile} owner={data.userId} privateImage/></div>}
    {review?.rejected&&<ProfileRejectionNotice key={data.userId+review.rejected.reviewedAt} owner={data.userId} reviewedAt={review.rejected.reviewedAt} reason={review.rejected.reason}/>}
    <p className="account-privacy">邮箱等私人信息不会显示在公开主页。</p>
    {editing&&<EditProfileModal data={data} review={review} onClose={()=>setEditing(false)} onSaved={pending=>{setEditing(false);setNotice(pending?'已提交审核：审核通过前，公开主页仍显示现有资料。':'已撤回待审修改，公开资料保持不变。');setAttempt(value=>value+1);}}/>}
  </>;
}
function EditProfileModal({data,review,onClose,onSaved}:{data:PrivateProfileDto;review:ProfileReviewStatusDto|null;onClose:()=>void;onSaved:(pending:boolean)=>void}){
  const mounted=useRef(false),submitting=useRef(false);
  useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;};},[]);
  const prefill=review?.pending??review?.rejected?.fields??data.pendingProfile??data.publishedProfile;
  const [nickname,setNickname]=useState(prefill?.nickname??''),[bio,setBio]=useState(prefill?.bio??'');
  const [avatarMediaId,setAvatarMediaId]=useState<string|null>(prefill?.avatarMediaId??null),[uploadBusy,setUploadBusy]=useState(false),[avatarBlocked,setAvatarBlocked]=useState(false);
  const [busy,setBusy]=useState(false),[error,setError]=useState('');
  const nameLength=[...nickname.trim()].length,bioLength=[...bio].length;
  const valid=nameLength>=2&&nameLength<=20&&bioLength<=200;
  async function submit(event:FormEvent){
    event.preventDefault();
    if(submitting.current||uploadBusy||avatarBlocked||!valid)return;
    submitting.current=true;
    setBusy(true);setError('');
    try{const saved=await updateOwnProfile({nickname:nickname.trim(),bio,avatarMediaId,owner:data.userId});if(mounted.current){window.dispatchEvent(new Event('lumi-profile-updated'));onSaved(!!saved.pendingProfile);}}
    catch(e){if(mounted.current){setBusy(false);setError(e instanceof ProfileUpdateError?e.message:'暂时无法提交资料修改，请稍后重试。');}}
    finally{submitting.current=false;}
  }
  return <Modal title="修改头像、昵称和简介" onClose={()=>{if(!submitting.current&&!uploadBusy)onClose();}}>
    <form className="profile-form" onSubmit={submit}>
      <p className="fine-print">资料修改先审后展示：审核期间公开主页仍显示现有资料，待审内容仅自己可见。</p>
      {review?.rejected&&<ProfileRejectionNotice key={data.userId+review.rejected.reviewedAt} owner={data.userId} reviewedAt={review.rejected.reviewedAt} reason={review.rejected.reason}/>}
      {review?.pending&&<p className="profile-review-banner pending" role="status">已有待审版本，再次提交将替换待审内容。</p>}
      <AvatarPicker owner={data.userId} value={avatarMediaId} disabled={busy} onChange={setAvatarMediaId} onBusy={setUploadBusy} onBlocking={setAvatarBlocked}/>
      <label className="field-label" htmlFor="profile-nickname">社区昵称<span className="char-count">{nameLength}/20</span></label>
      <input id="profile-nickname" className="text-input" value={nickname} maxLength={40} aria-describedby="profile-nickname-hint" aria-invalid={nameLength<2||nameLength>20} onChange={event=>setNickname(event.target.value)} required/>
      <p id="profile-nickname-hint" className="fine-print">2—20 个字符；含“官方”“客服”等容易误导的表述会进入人工审核。同名允许存在。</p>
      <label className="field-label" htmlFor="profile-bio">简介<span className="char-count">{bioLength}/200</span></label>
      <textarea id="profile-bio" className="text-input" value={bio} maxLength={400} aria-invalid={bioLength>200} rows={4} onChange={event=>setBio(event.target.value)} placeholder="介绍一下你和你的噜咪伙伴。"/>
      {!valid&&<p className="form-error" role="status">昵称需为2—20个字符，简介不能超过200个字符。</p>}
      {error&&<p className="form-error" role="alert">{error}</p>}
      <div className="modal-actions"><button type="button" className="button secondary" disabled={busy||uploadBusy} onClick={onClose}>取消</button><button className="button primary" disabled={busy||uploadBusy||avatarBlocked||!valid}>{busy?'正在提交…':'提交审核'}</button></div>
    </form>
  </Modal>;
}
export function PublicProfilePage(){
  const {userId}=useParams();
  return <PublicProfile key={userId} userId={userId??''}/>;
}
function PublicProfile({userId}:{userId:string}){
  const {user}=useAccount();
  const [data,setData]=useState<PublicProfileDto|null>(null),[error,setError]=useState(''),[unavailable,setUnavailable]=useState(false),[busy,setBusy]=useState(true),[attempt,setAttempt]=useState(0);
  useEffect(()=>{let active=true;setBusy(true);setData(null);setError('');setUnavailable(false);
    readPublicProfile(userId).then(value=>{if(active)setData(value);}).catch(e=>{if(active){if(e instanceof ProfileReadError&&e.status===404)setUnavailable(true);else setError('暂时无法读取资料，请稍后重试。');}}).finally(()=>{if(active)setBusy(false);});
    return()=>{active=false;};
  },[userId,attempt]);
  return <section className="surface account-page" aria-labelledby="public-profile-title"><Link className="account-back" to="/"><ArrowLeft size={15}/>返回营地</Link><div className="account-heading"><h1 id="public-profile-title">玩家资料</h1></div>
    {busy?<p role="status" className="account-state">正在读取玩家资料…</p>:unavailable?<div className="account-state"><h2>这份资料暂不可用</h2><p>可以返回营地，继续浏览公开内容。</p><Link className="button secondary" to="/">返回营地</Link></div>:error?<div className="account-state"><p role="alert">{error}</p><button className="button secondary" onClick={()=>setAttempt(value=>value+1)}>重试</button></div>:data?<><ProfileFields profile={data} owner={data.userId}/><FollowControl userId={data.userId}/><ProfileBlockControl userId={data.userId} nickname={data.nickname}/>{user?.id!==data.userId&&<p><Link className="button secondary" to={'/users/'+encodeURIComponent(data.userId)+'/report'}>举报该主页</Link></p>}</>:null}
  </section>;
}
