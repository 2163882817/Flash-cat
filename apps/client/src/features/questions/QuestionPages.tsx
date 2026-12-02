import {useCloudDraft} from '../drafts/use-cloud-draft';
import {CloudDraftPanel} from '../drafts/CloudDraftPanel';
import {postMediaIds} from '@lumi/contracts';
import {PostBody} from './PostBody';
import {PostTemplateFields,PostTemplateMeta,PostCatalogLink,templateInput} from './PostTemplateFields';
import {useEffect,useRef,useState} from 'react';
import {Link,useLocation,useNavigate,useParams} from 'react-router-dom';
import {ArrowLeft,ArrowRight,RefreshCw} from 'lucide-react';
import {decodeCommunityPostInput,postDisplayTitle} from '@lumi/contracts';
import type {QuestionDto,QuestionSummary} from '@lumi/contracts';
import {useAccount} from '../auth/AccountContext';
import {loginUrlFromLocation} from '../auth/login-return';
import {useCamp} from '../../context';
import {emptyQuestionDraft,questionAttemptExpired} from '../../lib/question-draft';
import {QuestionError,readQuestion,readQuestionAvailability,readQuestions,submitCommunityPost} from './question-client';
import './questions.css';
import {PostImagesField,QuestionImagePreview} from './QuestionImageField';

const questionState=(item:QuestionSummary)=>item.status==='HIDDEN'?'已隐藏':item.status==='PUBLISHED'?'已发布':item.review?.state==='APPROVED'?'已审核通过 · 待发布':item.status==='REJECTED'?'未通过审核':'待审核';
function LoginRequired(){const location=useLocation();return <div className="question-state"><p>登录后可提交分享、查看自己的待审记录。</p><Link className="button primary" to={loginUrlFromLocation(location)}>前往邮箱登录</Link></div>;}
export function QuestionCreatePage(){
  const {user}=useAccount(),location=useLocation();
  return <section className="surface question-page"><Link className="question-back" to="/me/questions"><ArrowLeft size={16}/>我的创作</Link><h1>分享你的冒险发现</h1><p className="question-intro">选择一种分享类型，按提示填写内容。最多支持九张配图和正文格式，审核批准后公开。</p>{user?<QuestionForm key={user.id+location.search} owner={user.id}/>:<LoginRequired/>}</section>;
}
function QuestionForm({owner}:{owner:string}){
  const {persistence}=useCamp(),navigate=useNavigate();
  const [restored]=useState(()=>persistence.loadQuestionDraft?.()??{ok:false,value:emptyQuestionDraft()});
  const [draft,setDraft]=useState(restored.value),[error,setError]=useState(restored.ok?'':'本机草稿暂时无法读取，未修改时不会覆盖原记录。');
  const [busy,setBusy]=useState(false),[storageError,setStorageError]=useState(false),[checkedRecords,setCheckedRecords]=useState(false);
  const [imageReady,setImageReady]=useState(!postMediaIds(restored.value).length),[imageBusy,setImageBusy]=useState(false),[imageGeneration,setImageGeneration]=useState(0);
  const latest=useRef(draft),mounted=useRef(false),working=useRef(false),submitted=useRef(false);latest.current=draft;
  const cloud=useCloudDraft({owner,value:draft,enabled:restored.ok||draft!==restored.value,blocked:busy||imageBusy||storageError,active:()=>persistence.isActive?.()!==false,commit:(next,replace)=>{
    if(persistence.saveQuestionDraft?.(next)?.ok!==true){setStorageError(true);return false;}
    if(replace||JSON.stringify(postMediaIds(latest.current))!==JSON.stringify(postMediaIds(next))){setImageGeneration(n=>n+1);setImageReady(!postMediaIds(next).length);}
    latest.current=next;setDraft(next);return true;
  }});
  useEffect(()=>{mounted.current=true;const flush=()=>{if(!submitted.current&&(restored.ok||latest.current!==restored.value))persistence.saveQuestionDraft?.(latest.current);};
    const stop=persistence.onDeactivate?.(flush);window.addEventListener('pagehide',flush);
    return()=>{mounted.current=false;stop?.();window.removeEventListener('pagehide',flush);flush();};
  },[persistence,restored]);
  useEffect(()=>{if(submitted.current||(!restored.ok&&draft===restored.value))return;const timer=setTimeout(()=>{setStorageError(persistence.saveQuestionDraft?.(draft)?.ok!==true);},400);return()=>clearTimeout(timer);},[draft,persistence,restored]);
  const change=(field:'title'|'body'|'version'|'gameplay'|'direction'|'catalogEntryId',value:string)=>{setCheckedRecords(false);setDraft(previous=>({...previous,[field]:(field==='direction'||field==='catalogEntryId')?(value||undefined):value}));};
  let valid=true;try{decodeCommunityPostInput(draftInput());}catch{valid=false;}
  function draftInput(){return {...templateInput(draft),...(postMediaIds(draft).length?{mediaIds:postMediaIds(draft)}:{})};}
  function saveImage(mediaIds:string[]){setCheckedRecords(false);const next={...latest.current,mediaId:undefined,mediaIds};if(persistence.saveQuestionDraft?.(next)?.ok!==true)return false;latest.current=next;setDraft(next);return true;}
  async function submit(){
    if(working.current||!valid||!imageReady||imageBusy)return;
    if(questionAttemptExpired(draft)){setError('上次提交已超过24小时，请先核对“我的创作”，再决定是否重新提交。');return;}
    working.current=true;setBusy(true);setError('');
    try{
      // Persist the retry key before sending, so a lost response/reload cannot
      // silently turn the same unchanged draft into a second submission.
      const attemptDraft=draft.attemptedAt?draft:{...draft,attemptedAt:new Date().toISOString()};
      latest.current=attemptDraft;setDraft(attemptDraft);
      if(persistence.saveQuestionDraft?.(attemptDraft)?.ok!==true)throw Error('无法保存本机重试信息，请保留输入并检查浏览器存储后重试。');
      const condition=await cloud.flush(attemptDraft);
      if(!mounted.current||persistence.isActive?.()===false)return;
      const result=await submitCommunityPost(decodeCommunityPostInput(draftInput()),draft.submissionKey,owner,condition);
      if(!mounted.current||persistence.isActive?.()===false)return;
      if(result.authorId!==owner)throw new QuestionError(0);
      cloud.stop();submitted.current=true;const cleared=persistence.clearQuestionDraft?.().ok===true;
      navigate('/me/questions/'+result.id,{replace:true,state:{draftCleanupFailed:!cleared}});
    }catch(e){if(mounted.current)setError(e instanceof Error?e.message:'提交未完成，请稍后重试。');}
    finally{working.current=false;if(mounted.current)setBusy(false);}
  }
  return <form className="question-form" aria-busy={busy||imageBusy} onSubmit={event=>{event.preventDefault();void submit();}}>
    <CloudDraftPanel cloud={cloud} value={draft} disabled={busy||imageBusy||storageError||!imageReady}/>
    <PostTemplateFields onClassification={classification=>{setCheckedRecords(false);setDraft(previous=>({...previous,...classification}));}} onFormat={richText=>{setCheckedRecords(false);setDraft(previous=>({...previous,richText}));}} value={draft} disabled={busy||imageBusy} onChange={change} onType={type=>{setCheckedRecords(false);setDraft(previous=>({...previous,type,gameplay:type==='GUIDE'||type==='QUESTION'?previous.gameplay:undefined,direction:type==='HOME'?previous.direction:undefined}));}}/>
    <PostImagesField required={draft.type==='PET'||draft.type==='HOME'} key={imageGeneration} owner={owner} mediaIds={postMediaIds(draft)} disabled={busy} onImages={saveImage} onReady={setImageReady} onBusy={setImageBusy}/>
    <p className="question-help">正文支持小标题、列表、引用、加粗与安全链接，可在提交前预览。本机草稿按账号保存，重新登录原账号可继续编辑。已上传配图可恢复，尚未上传的本机文件刷新后需重新选择。24小时内原样重试会复用提交结果。</p>
    {(questionAttemptExpired(draft)||(error&&draft.attemptedAt))&&<div className="question-feedback question-recovery" role="group" aria-label="核对后重新提交">
      <p>{questionAttemptExpired(draft)?'上次提交已超过24小时。':'上次提交未完成确认。'}先核对已有记录；如果已有同一条分享，请直接打开，不要重复提交。修改内容后需要重新提交时，请核对并确认。</p>
      <Link to="/me/questions" target="_blank" rel="noopener">在新页面核对我的创作</Link>
      <label className="question-check"><input type="checkbox" checked={checkedRecords} disabled={busy||imageBusy} onChange={event=>setCheckedRecords(event.target.checked)}/><span>我已核对，没有已成功提交的同一条分享，确认按当前内容重新提交。</span></label>
      <button type="button" className="button secondary" disabled={!checkedRecords||busy||imageBusy} onClick={()=>{
        const next={...latest.current,submissionKey:crypto.randomUUID(),attemptedAt:undefined};
        if(persistence.saveQuestionDraft?.(next)?.ok!==true){setStorageError(true);setError('无法保存新的提交信息，原输入与提交标识仍保留。');return;}
        latest.current=next;setDraft(next);setCheckedRecords(false);setError('');setStorageError(false);
      }}>保留内容，准备重新提交</button><p className="question-help">此操作保留文字和配图，不会立即发送。配图已过期或已用于帖子时，请重新选择或移除。准备完成后，再点击“提交待审”。</p>
    </div>}
    {storageError&&<p className="form-error" role="status">本机草稿未能保存，请保留当前窗口并检查浏览器存储。</p>}
    {error&&<div className="question-feedback" role="alert"><p>{error}</p><Link to="/me/questions">查看我的创作</Link></div>}
    <div className="question-actions"><button type="button" className="button secondary" disabled={busy||imageBusy||cloud.busy} onClick={()=>{const cleared=persistence.clearQuestionDraft?.();if(cleared?.ok){cloud.reset();setDraft(emptyQuestionDraft());setImageGeneration(value=>value+1);setImageReady(true);setError('');setStorageError(false);}else setError('清理失败，原草稿仍保留。');}}>清空本机草稿</button><button className="button primary" disabled={busy||imageBusy||cloud.busy||cloud.blocked||!imageReady||!valid||questionAttemptExpired(draft)}>{busy?'正在提交…':'提交待审'}<ArrowRight size={16}/></button></div>
  </form>;
}
export function QuestionListPage(){const {user}=useAccount();return <section className="surface question-page"><div className="question-heading"><h1>我的创作</h1><Link className="button primary" to="/questions/new">写一条分享</Link></div><p className="question-intro">这里展示你提交到社区的分享与审核结果，当前仅本人可查看。<Link to="/questions"> 浏览公开分享</Link></p>{user?<OwnQuestions key={user.id} owner={user.id}/>:<LoginRequired/>}</section>;}
function OwnQuestions({owner}:{owner:string}){
  const [items,setItems]=useState<QuestionSummary[]>([]),[cursor,setCursor]=useState<string|null>(null),[busy,setBusy]=useState(true),[error,setError]=useState('');
  const mounted=useRef(false),generation=useRef(0);
  async function load(next?:string){const ticket=++generation.current;setBusy(true);setError('');try{const page=await readQuestions(next,owner);if(mounted.current&&ticket===generation.current){setItems(old=>next?[...old,...page.items.filter(item=>!old.some(value=>value.id===item.id))]:page.items);setCursor(page.nextCursor);}}catch(e){if(mounted.current&&ticket===generation.current)setError(e instanceof Error?e.message:'暂时无法读取提问。');}finally{if(mounted.current&&ticket===generation.current)setBusy(false);}}
  useEffect(()=>{mounted.current=true;void load();return()=>{mounted.current=false;generation.current++;};},[]);
  return <><button className="button secondary" disabled={busy} onClick={()=>void load()}><RefreshCw size={16}/>刷新列表</button><Link className="button secondary" to="/me/drafts">我的云草稿</Link>{error&&<div className="question-feedback" role="alert">{error}</div>}{busy&&!items.length?<p role="status">正在读取提问…</p>:!items.length&&!error?<p className="question-state">还没有可查看的分享，写下你的第一个发现吧。</p>:<ul className="question-list">{items.map(item=><li key={item.id}><Link to={'/me/questions/'+item.id}><h2>{postDisplayTitle(item)}</h2><p><span>{questionState(item)}</span> · <PostTemplateMeta value={{...item,body:''}}/></p></Link></li>)}</ul>}{cursor&&<button className="button secondary" disabled={busy} onClick={()=>void load(cursor)}>加载更多</button>}</>;
}
export function QuestionDetailPage(){const {user}=useAccount(),{id}=useParams();return <section className="surface question-page"><Link className="question-back" to="/me/questions"><ArrowLeft size={16}/>我的创作</Link>{user?<OwnQuestion key={user.id+':'+id} id={id??''} owner={user.id}/>:<LoginRequired/>}</section>;}
function OwnQuestion({id,owner}:{id:string;owner:string}){
  const location=useLocation(),[hidden,setHidden]=useState(false),[data,setData]=useState<QuestionDto|null>(null),[busy,setBusy]=useState(true),[error,setError]=useState(''),[attempt,setAttempt]=useState(0);
  useEffect(()=>{let active=true;setBusy(true);setError('');setData(null);setHidden(false);
    void (async()=>{
      const availability=await readQuestionAvailability(id,owner);if(!active)return;
      if(availability.status==='HIDDEN'){setHidden(true);return;}
      try{const value=await readQuestion(id,owner);if(active)setData(value);}
      catch(e){
        // A hide may commit between the minimal status read and the content read.
        if(e instanceof QuestionError&&e.status===404){const latest=await readQuestionAvailability(id,owner);if(!active)return;if(latest.status==='HIDDEN'){setHidden(true);return;}}
        throw e;
      }
    })().catch(e=>{if(active)setError(e instanceof Error?e.message:'暂时无法读取提问。');}).finally(()=>{if(active)setBusy(false);});
    return()=>{active=false;};
  },[id,owner,attempt]);
  if(busy)return <p role="status">正在读取提问…</p>;
  if(error)return <div className="question-feedback" role="alert"><p>{error}</p><button className="button secondary" onClick={()=>setAttempt(value=>value+1)}>重试</button></div>;
  if(hidden)return <div className="question-state question-unavailable"><h1>这条内容已隐藏</h1><p role="status">当前无法查看原文和配图。这里仅保留处理状态；恢复待审后，可以刷新查看最新结果。</p><div className="question-actions"><Link className="button secondary" to="/me/questions">返回我的创作</Link><button className="button secondary" onClick={()=>setAttempt(value=>value+1)}><RefreshCw size={16}/>刷新审核状态</button></div></div>;
  if(!data)return null;
  return <><p className="question-status" role="status">{data.status==='PUBLISHED'?'已发布 · 游客也可以阅读':data.review?.state==='APPROVED'?'已审核通过 · 待发布，仅自己可见':data.status==='REJECTED'?'未通过审核，仅自己可见':'已提交 · 待审核，仅自己可见'}</p>{data.publishedRevision!==null&&<p className="question-help">当前公开修订 {data.publishedRevision}；这里显示本人最新修订 {data.revision}。新修订待审或驳回时，旧合规版继续公开。</p>}{['APPROVED','REJECTED'].includes(data.review?.state??'')&&<Link className="button secondary" to={'/me/questions/'+data.id+'/edit'}>编辑并提交新修订</Link>}{data.publishedRevision!==null&&<Link className="button secondary" to={'/questions/'+data.id}>查看公开详情</Link>}{data.review?.reason&&<p className="question-feedback">{data.status==='REJECTED'?'驳回理由':'最近审核说明'}：{data.review.reason}</p>}<button className="button secondary" onClick={()=>setAttempt(value=>value+1)}>刷新审核状态</button>{location.state?.draftCleanupFailed&&<p className="question-feedback">分享已提交，本机旧草稿未清理成功。再次提交前请先核对这条记录。</p>}<h1>{postDisplayTitle(data)}</h1><p className="question-help"><PostTemplateMeta value={data}/> · {new Intl.DateTimeFormat('zh-CN',{timeZone:'Asia/Shanghai',dateStyle:'medium',timeStyle:'short'}).format(new Date(data.createdAt))}</p><PostCatalogLink id={data.catalogEntryId}/><div className="question-body"><PostBody body={data.body} document={data.document} image={id=><QuestionImagePreview id={id} owner={owner}/>} /></div>{postMediaIds(data).filter(id=>!data.document?.blocks.some(b=>b.type==='image'&&b.mediaId===id)).map(id=><QuestionImagePreview key={id} id={id} owner={owner}/>)}<Link className="button secondary" to="/questions/new">再写一条分享</Link></>;
}
