import {FOLLOW_CHANGED} from '../community/FollowControl';
import {useEffect,useRef,useState} from 'react';
import {Link,useLocation} from 'react-router-dom';
import {useAccount} from '../auth/AccountContext';
import {loginUrlFromLocation} from '../auth/login-return';
import {BlockConfirm} from './BlockConfirm';
import {BlockError,changeBlock,readOwnBlock} from './blocks-client';
import './blocks.css';
export function ProfileBlockControl({userId,nickname}:{userId:string;nickname:string}){
  const {user,setAccount}=useAccount(),location=useLocation();
  const [blocked,setBlocked]=useState<boolean|null>(null),[busy,setBusy]=useState(false),[confirm,setConfirm]=useState(false),[error,setError]=useState(''),[attempt,setAttempt]=useState(0);
  const mounted=useRef(false),changing=useRef(false),ticket=useRef(0);
  useEffect(()=>{
    mounted.current=true;setBlocked(null);setError('');
    async function load(){if(!user||user.id===userId||changing.current)return;const version=++ticket.current;setBusy(true);try{const result=await readOwnBlock(userId);if(mounted.current&&version===ticket.current)setBlocked(result.blocked);}catch(e){if(mounted.current&&version===ticket.current){if(e instanceof BlockError&&e.status===401)setAccount(null);else setError('暂时无法读取拉黑状态。');}}finally{if(mounted.current&&version===ticket.current)setBusy(false);}}
    const focus=()=>{if(document.visibilityState==='visible')void load();};void load();window.addEventListener('focus',focus);
    return()=>{mounted.current=false;ticket.current++;window.removeEventListener('focus',focus);};
  },[user?.id,userId,attempt]);
  async function change(){
    if(blocked===null||changing.current)return;changing.current=true;const version=++ticket.current;setBusy(true);setError('');
    try{const result=await changeBlock(userId,!blocked);if(mounted.current&&version===ticket.current){setBlocked(result.blocked);setConfirm(false);window.dispatchEvent(new Event(FOLLOW_CHANGED));}}
    catch(e){if(mounted.current&&version===ticket.current){setConfirm(false);if(e instanceof BlockError&&e.status===401)setAccount(null);else setError(e instanceof BlockError?e.message:'暂时无法处理，请重试。');}}
    finally{changing.current=false;if(mounted.current&&version===ticket.current)setBusy(false);}
  }
  if(user?.id===userId)return null;
  return <div className="profile-block-control">{!user?<Link to={loginUrlFromLocation(location)}>登录后管理拉黑</Link>:<><button className="button secondary" disabled={busy||blocked===null} onClick={()=>setConfirm(true)}>{busy?'正在读取…':blocked?'解除拉黑':'拉黑此玩家'}</button><Link to="/settings/blocks">查看拉黑名单</Link>{error&&<><p role="alert">{error}</p><button className="button secondary small" disabled={busy} onClick={()=>setAttempt(value=>value+1)}>重试</button></>}{confirm&&<BlockConfirm nickname={nickname} blocked={!blocked} busy={busy} onCancel={()=>setConfirm(false)} onConfirm={()=>void change()}/>}</>}</div>;
}
