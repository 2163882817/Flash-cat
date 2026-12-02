import {FOLLOW_CHANGED} from '../community/FollowControl';
import {useEffect,useRef,useState} from 'react';
import {Link,useLocation} from 'react-router-dom';
import {useAccount} from '../auth/AccountContext';
import {loginUrlFromLocation} from '../auth/login-return';
import {BlockConfirm} from '../blocks/BlockConfirm';
import {blockPostAuthor} from './report-client';
export function PostSafetyActions({postId}:{postId:string}){const {user}=useAccount();return <SafetyActions key={(user?.id??'guest')+':'+postId} postId={postId} owner={user?.id}/>;}
function SafetyActions({postId,owner}:{postId:string;owner?:string}){
 const location=useLocation(),[confirm,setConfirm]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState(''),[done,setDone]=useState(false);const mounted=useRef(false),working=useRef(false);
 useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;};},[]);
 async function block(){if(!owner||working.current)return;working.current=true;setBusy(true);setError('');try{const result=await blockPostAuthor(postId,owner);if(mounted.current){setDone(result.blocked);setConfirm(false);window.dispatchEvent(new Event(FOLLOW_CHANGED));}}catch(e){if(mounted.current){setConfirm(false);setError(e instanceof Error?e.message:'拉黑暂未完成。');}}finally{working.current=false;if(mounted.current)setBusy(false);}}
 return <section className="post-safety" id="safety-actions" aria-label="举报与拉黑"><div className="question-actions"><Link className="button secondary" to={'/questions/'+postId+'/report'}>举报帖子</Link>{owner?<button className="button secondary" disabled={busy||done} onClick={()=>setConfirm(true)}>{done?'作者已拉黑':'拉黑作者'}</button>:<Link className="button secondary" to={loginUrlFromLocation(location)}>登录后拉黑作者</Link>}<Link to="/me/reports">我的举报</Link></div><p className="question-help">拉黑会取消双方关注，后续互动受限；已公开的内容仍可阅读。<Link to="/settings/blocks">管理拉黑名单</Link></p>{done&&<p className="question-feedback" role="status">已拉黑这篇帖子的作者，可在拉黑名单解除。</p>}{error&&<p className="question-feedback" role="alert">{error}</p>}{confirm&&<BlockConfirm nickname="这篇帖子的作者" blocked={true} busy={busy} onCancel={()=>setConfirm(false)} onConfirm={()=>void block()}/>}</section>;
}
