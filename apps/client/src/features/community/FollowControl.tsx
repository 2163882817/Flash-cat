import {useEffect,useRef,useState} from 'react';
import {Link,useLocation} from 'react-router-dom';
import {useAccount} from '../auth/AccountContext';
import {loginUrlFromLocation} from '../auth/login-return';
import {changeFollow,FollowError,readFollowStatus} from './follow-client';
import './feed.css';
export const FOLLOW_CHANGED='lumi-follow-changed';
export function FollowControl({userId}:{userId:string}){
 const {user,setAccount}=useAccount(),location=useLocation();
 const [following,setFollowing]=useState<boolean|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState(''),[attempt,setAttempt]=useState(0);
 const ticket=useRef(0),changing=useRef(false),recheck=useRef(false);
 useEffect(()=>{
  const request=new AbortController(),version=++ticket.current;changing.current=false;setFollowing(null);setError('');
  if(user&&user.id!==userId){setBusy(true);readFollowStatus(userId,user.id,request.signal).then(result=>{if(!request.signal.aborted&&version===ticket.current)setFollowing(result.following);}).catch(e=>{if(!request.signal.aborted&&version===ticket.current){if(e instanceof FollowError&&(e.status===401||e.status===412))setAccount(null);else setError(e instanceof Error?e.message:'暂时无法读取关注状态。');}}).finally(()=>{if(!request.signal.aborted&&version===ticket.current)setBusy(false);});}
  return()=>{request.abort();ticket.current++;};
 },[user?.id,userId,attempt]);
 useEffect(()=>{const refresh=()=>{if(changing.current)recheck.current=true;else setAttempt(x=>x+1);};window.addEventListener(FOLLOW_CHANGED,refresh);window.addEventListener('focus',refresh);return()=>{window.removeEventListener(FOLLOW_CHANGED,refresh);window.removeEventListener('focus',refresh);};},[]);
 async function change(){
  if(!user||following===null||changing.current)return;const owner=user.id,version=++ticket.current;changing.current=true;setBusy(true);setError('');
  try{const result=await changeFollow(userId,!following,owner);if(version===ticket.current){setFollowing(result.following);window.dispatchEvent(new Event(FOLLOW_CHANGED));}}
  catch(e){if(version===ticket.current){if(e instanceof FollowError&&(e.status===401||e.status===412))setAccount(null);else setError(e instanceof Error?e.message:'暂时无法修改关注，请重试。');}}
  finally{if(version===ticket.current){changing.current=false;setBusy(false);if(recheck.current){recheck.current=false;setAttempt(x=>x+1);}}}
 }
 if(user?.id===userId)return null;
 if(!user)return <Link className="follow-login" to={loginUrlFromLocation(location)}>登录后关注</Link>;
 return <div className="real-follow-control"><button className="button secondary" disabled={busy||following===null} aria-pressed={following??false} onClick={()=>void change()}>{busy?'正在核对…':following?'取消关注':'关注作者'}</button>{error&&<div className="real-follow-error" role="alert"><p>{error}</p><button className="button secondary" disabled={busy} onClick={()=>setAttempt(x=>x+1)}>重试读取关注状态</button></div>}</div>;
}
