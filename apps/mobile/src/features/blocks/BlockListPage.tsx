import {useEffect,useRef,useState} from 'react';
import {Link,useLocation} from 'react-router-dom';
import {Ban} from 'lucide-react';
import type {BlockedPlayer} from '@lumi/contracts';
import {useAccount} from '../auth/AccountContext';
import {loginUrlFromLocation} from '../auth/login-return';
import {ProfileAvatar} from '../profile/ProfileAvatar';
import {BlockConfirm} from './BlockConfirm';
import {BlockError,changeBlock,readBlocks} from './blocks-client';
import './blocks.css';
const date=(value:string)=>new Intl.DateTimeFormat('zh-CN',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false}).format(new Date(value));
export function BlockListPage(){const {user}=useAccount();return <BlockList key={user?.id??'guest'}/>;}
function BlockList(){
  const {user,setAccount}=useAccount(),location=useLocation();
  const [items,setItems]=useState<BlockedPlayer[]>([]),[cursor,setCursor]=useState<string|null>(null),[busy,setBusy]=useState(!!user),[error,setError]=useState(''),[notice,setNotice]=useState(''),[selected,setSelected]=useState<BlockedPlayer|null>(null);
  const mounted=useRef(false),ticket=useRef(0),changing=useRef(false);
  async function load(next?:string){
    if(changing.current)return;const version=++ticket.current;setBusy(true);setError('');
    try{const page=await readBlocks(next);if(mounted.current&&version===ticket.current){setItems(previous=>next?[...previous,...page.items.filter(item=>!previous.some(old=>old.userId===item.userId))]:page.items);setCursor(page.nextCursor);}}
    catch(e){if(mounted.current&&version===ticket.current){if(e instanceof BlockError&&e.status===401)setAccount(null);else setError('暂时无法读取拉黑名单，请重试。');}}
    finally{if(mounted.current&&version===ticket.current)setBusy(false);}
  }
  useEffect(()=>{
    mounted.current=true;const focus=()=>{if(document.visibilityState==='visible'&&user)void load();};
    if(user)void load();window.addEventListener('focus',focus);
    return()=>{mounted.current=false;ticket.current++;window.removeEventListener('focus',focus);};
  },[user?.id]);
  async function remove(){
    if(!selected||changing.current)return;changing.current=true;const target=selected,version=++ticket.current;setBusy(true);setError('');setNotice('');
    try{const result=await changeBlock(target.userId,false);if(result.blocked)throw new BlockError(0);if(mounted.current&&version===ticket.current){setSelected(null);setItems(previous=>previous.filter(item=>item.userId!==target.userId));setNotice('已解除拉黑，关注关系不会自动恢复。');}}
    catch(e){if(mounted.current&&version===ticket.current){setSelected(null);if(e instanceof BlockError&&e.status===401)setAccount(null);else setError('暂时无法解除拉黑，名单未改变，请重试。');}}
    finally{changing.current=false;if(mounted.current&&version===ticket.current)setBusy(false);}
  }
  return <section className="surface account-page blocks-page" aria-labelledby="blocks-title"><Link className="account-back" to="/me">← 返回我的营地</Link><div className="account-heading"><h1 id="blocks-title"><Ban size={24} aria-hidden="true"/>拉黑名单</h1>{user&&<button className="button secondary" disabled={busy} onClick={()=>void load()}>刷新列表</button>}</div>
    <p className="blocks-intro">管理你拉黑的玩家，解除后不会自动恢复关注。</p>
    {!user?<div className="account-state"><p>登录后可查看和管理自己的拉黑名单。</p><Link className="button primary" to={loginUrlFromLocation(location)}>前往邮箱登录</Link></div>:<>
      {error&&<div className="blocks-feedback"><p role="alert">{error}</p><button className="button secondary" disabled={busy} onClick={()=>void load()}>重试</button></div>}{notice&&<p role="status" className="blocks-notice">{notice}</p>}
      {busy&&!items.length?<p className="account-state" role="status">正在读取拉黑名单…</p>:!items.length&&!error?<div className="account-state"><h2>暂无拉黑的玩家</h2><p>你可以在玩家的公开主页中管理拉黑。</p></div>:<ul className="blocks-list">{items.map(item=><li key={item.userId}><ProfileAvatar/><div className="blocks-player"><strong>{item.nickname??'玩家资料暂不可用'}</strong><p>拉黑时间：{date(item.blockedAt)}</p>{item.canViewProfile&&<Link to={'/users/'+item.userId}>查看公开主页</Link>}</div><button className="button secondary" disabled={busy} onClick={()=>setSelected(item)}>解除拉黑</button></li>)}</ul>}
      {cursor&&<button className="button secondary blocks-more" disabled={busy} onClick={()=>void load(cursor)}>加载更多</button>}
    </>}
    {selected&&<BlockConfirm nickname={selected.nickname??'玩家资料暂不可用'} blocked={false} busy={busy} onCancel={()=>setSelected(null)} onConfirm={()=>void remove()}/>}
  </section>;
}
