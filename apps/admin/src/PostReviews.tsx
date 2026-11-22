import {postTaxonomyLabel} from '@lumi/contracts';
import {postMediaIds} from '@lumi/contracts';
import {PostBody} from './PostBody';
import {useEffect,useRef,useState} from 'react';
import {RefreshCw} from 'lucide-react';
import {decodePostReviewDecision,POST_REVIEW_STATES,postDisplayTitle,POST_TYPE_LABELS,HOME_DIRECTIONS} from '@lumi/contracts';
import type {PostReviewAction,PostReviewItem,PostReviewState} from '@lumi/contracts';
import {AdminError,decidePostReview,readPostReviewImage,readPostReviews} from './admin-client';

const states:Record<PostReviewState,string>={PENDING_REVIEW:'待审核',APPROVED:'已审核通过',REJECTED:'已驳回',HIDDEN:'已隐藏'};
const actions:Record<PostReviewAction,string>={approve:'通过审核',reject:'驳回',hide:'隐藏',restore:'恢复待审'};
const time=(value:string)=>new Intl.DateTimeFormat('zh-CN',{timeZone:'Asia/Shanghai',dateStyle:'medium',timeStyle:'short'}).format(new Date(value));
function message(error:unknown){return error instanceof AdminError?error.status===412?'后台账号已变化，请重新确认身份后继续。':error.status===403?'当前身份无权审核帖子，请重新确认授权。':error.status===400?'请填写1—500字的处理理由。':error.status===422?'配图尚未通过技术校验，暂不能批准。':error.status===409?'这条内容已被处理或状态变化，请核对刷新后的队列。':error.status===404?'帖子或作者当前不可用，请刷新队列。':'审核请求未完成，请先刷新核对，再决定是否重试。':'审核请求未完成，请稍后重试。';}
function ReviewImage({id,login,position=0}:{id:string;login:string;position?:number}){
  const [url,setUrl]=useState(''),[error,setError]=useState(''),[attempt,setAttempt]=useState(0);
  useEffect(()=>{let active=true,objectUrl='';const controller=new AbortController();setUrl('');setError('');
    readPostReviewImage(id,login,controller.signal,position).then(blob=>{if(active){objectUrl=URL.createObjectURL(blob);setUrl(objectUrl);}}).catch(error=>{if(active)setError(message(error));});
    return()=>{active=false;controller.abort();if(objectUrl)URL.revokeObjectURL(objectUrl);};
  },[id,login,position,attempt]);
  return url?<img className="post-review-image" src={url} alt="待审帖子的安全配图预览"/>:error?<div role="alert"><p>{error}</p><button type="button" className="button secondary" onClick={()=>setAttempt(value=>value+1)}>重试配图预览</button></div>:<p role="status">正在读取配图…</p>;
}
function Content({item,login}:{item:PostReviewItem;login:string}){
  const [open,setOpen]=useState(false);
  return <details onToggle={event=>setOpen(event.currentTarget.open)}><summary>查看正文{postMediaIds(item.question).length?'与配图':''}</summary><div className="post-review-body"><PostBody body={item.question.body} document={item.question.document} image={id=>open?<ReviewImage id={item.id} login={login} position={postMediaIds(item.question).indexOf(id)}/>:null}/></div>{open&&postMediaIds(item.question).map((id,position)=>item.question.document?.blocks.some(b=>b.type==='image'&&b.mediaId===id)?null:<ReviewImage key={id} id={item.id} login={login} position={position}/>)}<p className="review-line">{postTaxonomyLabel(item.question)}</p>{item.question.catalogEntryId&&<p className="review-line">作者关联资料：<a href={'http://127.0.0.1:5173/lumis/'+item.question.catalogEntryId} target="_blank" rel="noreferrer">查看当前公开资料</a>（关联随本修订审核）</p>}<p className="review-line">帖子编号：{item.postId} · 修订 {item.revision}</p></details>;
}
export function PostReviews({login,expired}:{login:string;expired:()=>void}){
  const [state,setState]=useState<PostReviewState>('PENDING_REVIEW'),[items,setItems]=useState<PostReviewItem[]>([]),[cursor,setCursor]=useState<string|null>(null),[busy,setBusy]=useState(true),[error,setError]=useState(''),[notice,setNotice]=useState('');
  const [selected,setSelected]=useState<{item:PostReviewItem;action:PostReviewAction}|null>(null),[reason,setReason]=useState('');
  const mounted=useRef(false),generation=useRef(0),working=useRef(false);
  async function load(filter:PostReviewState,next?:string,preserve=false){
    if(working.current)return;const ticket=++generation.current;setBusy(true);if(!preserve)setError('');setSelected(null);
    try{const page=await readPostReviews(filter,login,next);if(mounted.current&&ticket===generation.current){setItems(old=>next?[...old,...page.items.filter(item=>!old.some(value=>value.id===item.id))]:page.items);setCursor(page.nextCursor);}}
    catch(e){if(mounted.current&&ticket===generation.current){if(e instanceof AdminError&&e.status===401)expired();else {setItems([]);setCursor(null);setError(message(e));}}}
    finally{if(mounted.current&&ticket===generation.current)setBusy(false);}
  }
  useEffect(()=>{mounted.current=true;void load('PENDING_REVIEW');return()=>{mounted.current=false;generation.current++;};},[login]);
  async function decide(){
    if(!selected||working.current)return;
    let input:ReturnType<typeof decodePostReviewDecision>;try{input=decodePostReviewDecision({expectedVersion:selected.item.version,reason});}catch{setError('请填写1—500字的处理理由。');return;}
    working.current=true;setBusy(true);setError('');setNotice('');const ticket=++generation.current;let refresh=false;
    try{await decidePostReview(selected.item.id,selected.action,input.expectedVersion,input.reason,login);
      if(mounted.current&&ticket===generation.current){setItems(old=>old.filter(item=>item.id!==selected.item.id));setNotice(selected.action==='approve'?'审核通过并已发布，游客现在可以阅读。':selected.action==='restore'?'已恢复到待审队列，需要重新审核。':selected.action==='hide'?'已隐藏；作者原详情和媒体链接不可读取。':'已驳回，作者可在自己的创作中查看处理理由。');setSelected(null);setReason('');}
    }catch(e){if(mounted.current&&ticket===generation.current){if(e instanceof AdminError&&e.status===401)expired();else{setError(message(e));if(e instanceof AdminError&&[409,412,404].includes(e.status)){refresh=true;setSelected(null);}}}}
    finally{working.current=false;if(mounted.current&&ticket===generation.current){setBusy(false);if(refresh)void load(state,undefined,true);}}
  }
  let valid=false;if(selected)try{decodePostReviewDecision({expectedVersion:selected.item.version,reason});valid=true;}catch{valid=false;}
  return <section className="admin-panel audit-panel post-reviews"><div className="section-heading"><div><h2>社区帖子审核</h2><p className="intro">审查文字与配图，每次处理都需填写理由。批准后完成发布；隐藏后本人原链接不可读取，恢复后重新审核。</p></div><button className="button secondary" disabled={busy} onClick={()=>void load(state)}><RefreshCw size={16}/>刷新帖子队列</button></div>
    <label className="post-review-filter">审核状态<select value={state} disabled={busy} onChange={event=>{const filter=event.target.value as PostReviewState;setState(filter);setItems([]);setCursor(null);setNotice('');void load(filter);}}>{POST_REVIEW_STATES.map(value=><option key={value} value={value}>{states[value]}</option>)}</select></label>
    {error&&<div className="admin-feedback" role="alert">{error}</div>}{notice&&<p className="admin-notice" role="status">{notice}</p>}
    {busy&&!items.length?<p role="status">正在读取帖子队列…</p>:!items.length&&!error?<p className="intro">当前状态下暂无帖子。</p>:<ol className="audit-list">{items.map(item=><li key={item.id}><div className="audit-heading"><strong>{postDisplayTitle(item.question)}</strong><span>{states[item.state]}</span></div><p className="review-line">{POST_TYPE_LABELS[item.question.type??'QUESTION']} · 修订 {item.revision} · {item.question.version}{item.question.gameplay?' · '+item.question.gameplay:''}{item.question.direction?' · '+HOME_DIRECTIONS[item.question.direction]:''} · 提交于 {time(item.createdAt)}</p><Content item={item} login={login}/>
      {item.lastReason&&<p className="review-line">最近处理理由：{item.lastReason}</p>}
      {item.history.length>0&&<details><summary>最近10次处理记录</summary><ol className="post-review-history">{item.history.map((event,index)=><li key={index}><strong>{actions[event.action]}</strong> · {time(event.createdAt)}<p>{event.reason}</p></li>)}</ol></details>}
      <div className="form-actions review-actions">{(item.state==='PENDING_REVIEW'?['approve','reject','hide']:item.state==='HIDDEN'?['restore']:['hide']).map(value=><button type="button" className="button secondary" key={value} disabled={busy} onClick={()=>{setSelected({item,action:value as PostReviewAction});setReason('');setError('');}}>{actions[value as PostReviewAction]}…</button>)}</div>
      {selected?.item.id===item.id&&<div className="review-confirm" role="group" aria-label={actions[selected.action]+'确认'}><p>将对当前显示的修订执行“{actions[selected.action]}”，记录理由与审计。{selected.action==='restore'?'仅最新修订回到待审，旧公开版不会自动恢复。':selected.action==='approve'?'审核通过后整体切换到本修订，游客可以阅读新版。':selected.action==='hide'?'将隐藏整条帖子，包括当前公开版和最新修订。':''}</p><label className="review-reason-label" htmlFor="post-review-reason">处理理由（必填，作者可能看到）<textarea id="post-review-reason" value={reason} maxLength={1000} rows={3} disabled={busy} onChange={event=>setReason(event.target.value)}/></label><p className="field-help">{[...reason.trim()].length}/500 字</p><div className="form-actions"><button className="button secondary" disabled={busy} onClick={()=>setSelected(null)}>取消</button><button className="button primary" disabled={busy||!valid} onClick={()=>void decide()}>确认{actions[selected.action]}</button></div></div>}
    </li>)}</ol>}{cursor&&<button className="button secondary" disabled={busy} onClick={()=>void load(state,cursor)}>加载更多帖子</button>}
  </section>;
}
