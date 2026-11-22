import {useCloudDraft} from '../drafts/use-cloud-draft';
import {CloudDraftPanel} from '../drafts/CloudDraftPanel';
import {postMediaIds,postDocumentSource} from '@lumi/contracts';
import {PostTemplateFields,templateInput} from './PostTemplateFields';
import {useEffect,useRef,useState} from 'react';
import {Link,useLocation,useNavigate,useParams} from 'react-router-dom';
import {decodeCommunityPostRevisionInput,canonicalPostInput,decodeObjectId,IDEMPOTENCY_RESULT_TTL_MS} from '@lumi/contracts';
import type {QuestionDto} from '@lumi/contracts';
import {useAccount} from '../auth/AccountContext';
import {loginUrlFromLocation} from '../auth/login-return';
import {useCamp} from '../../context';
import type {QuestionRevisionDraft} from '../../lib/question-revision-draft';
import {readQuestion,QuestionError,submitCommunityPostRevision} from './question-client';
import {QuestionImagePreview} from './QuestionImageField';
import './questions.css';
const editable=(value:QuestionDto)=>['APPROVED','REJECTED'].includes(value.review?.state??'');
const initial=(value:QuestionDto):QuestionRevisionDraft=>({postId:value.id,baseRevision:value.revision,boardId:value.boardId,tagIds:value.tagIds,catalogEntryId:value.catalogEntryId,type:value.type,gameplay:value.gameplay,direction:value.direction,title:value.title,body:value.document?postDocumentSource(value.document):value.body,richText:!!value.document,sourceDocument:value.document,version:value.version,submissionKey:crypto.randomUUID()});
export function QuestionRevisionPage(){const {id}=useParams(),{user}=useAccount(),location=useLocation();let validId=false;try{decodeObjectId(id);validId=true;}catch{}return <section className="surface question-page"><Link className="question-back" to={'/me/questions/'+id}>返回我的创作</Link><h1>修改这条分享</h1><p className="question-intro">修改会作为新的修订提交审核。审核期间，最后一版合规内容继续公开；批准后才切换。当前配图保持不变。</p>{!validId?<p role="status">这条分享暂时无法编辑，请核对链接。</p>:user?<Editor key={user.id+':'+id+location.search} id={id??''} owner={user.id}/>:<div className="question-state"><p>请重新登录原账号，继续编辑该账号的本机草稿。</p><Link className="button primary" to={loginUrlFromLocation(location)}>前往邮箱登录</Link></div>}</section>;}
function Editor({id,owner}:{id:string;owner:string}){
 const {persistence}=useCamp(),navigate=useNavigate();const [data,setData]=useState<QuestionDto|null>(null),[draft,setDraft]=useState<QuestionRevisionDraft|null>(null),[busy,setBusy]=useState(true),[error,setError]=useState(''),[storageError,setStorageError]=useState(false),[confirmed,setConfirmed]=useState(false);
 const latest=useRef(draft),mounted=useRef(false),working=useRef(false),submitted=useRef(false),canSave=useRef(false);latest.current=draft;
 const cloud=useCloudDraft({owner,value:draft,enabled:!!draft&&canSave.current,blocked:busy||storageError,active:()=>persistence.isActive?.()!==false,commit:next=>{if(persistence.saveRevisionDraft?.(next)?.ok!==true){setStorageError(true);return false;}canSave.current=true;latest.current=next;setDraft(next);return true;}});
 useEffect(()=>{let active=true;mounted.current=true;const stored=persistence.loadRevisionDraft?.(id);if(stored?.value){latest.current=stored.value;setDraft(stored.value);canSave.current=true;}else if(stored?.ok===false)setStorageError(true);
  readQuestion(id,owner).then(value=>{if(!active)return;setData(value);if(!stored?.value){const next=initial(value);latest.current=next;setDraft(next);canSave.current=stored?.ok!==false;}}).catch(e=>{if(active)setError(e instanceof Error?e.message:'暂时无法读取分享。');}).finally(()=>{if(active)setBusy(false);});
  const flush=()=>{if(canSave.current&&!submitted.current&&latest.current)persistence.saveRevisionDraft?.(latest.current);};const stop=persistence.onDeactivate?.(flush);window.addEventListener('pagehide',flush);
  return()=>{active=false;mounted.current=false;stop?.();window.removeEventListener('pagehide',flush);flush();};
 },[id,owner,persistence]);
 useEffect(()=>{if(!draft||submitted.current||!canSave.current)return;const timer=setTimeout(()=>setStorageError(persistence.saveRevisionDraft?.(draft)?.ok!==true),400);return()=>clearTimeout(timer);},[draft,persistence]);
 function change(field:'title'|'body'|'version'|'gameplay'|'direction'|'catalogEntryId',value:string){canSave.current=true;setConfirmed(false);setDraft(old=>old?{...old,[field]:(field==='direction'||field==='catalogEntryId')?(value||undefined):value}:null);}
 const expired=!!draft?.attemptedAt&&(Date.now()-Date.parse(draft.attemptedAt)>=IDEMPOTENCY_RESULT_TTL_MS||Date.parse(draft.attemptedAt)>Date.now());
 const conflict=!!draft&&!!data&&(draft.baseRevision!==data.revision||!editable(data));
 let valid=false;if(draft&&data)try{const value=decodeCommunityPostRevisionInput(templateInput(draft),postMediaIds(data).length>0,data.type??'QUESTION');valid=!(draft.baseRevision===data.revision&&JSON.stringify(canonicalPostInput(value))===JSON.stringify(canonicalPostInput({...templateInput(data),...(data.document?{document:data.document}:{})})));}catch{}
 async function submit(){if(!draft||!data||working.current||!valid||conflict||expired)return;working.current=true;setBusy(true);setError('');
  const sending=draft.attemptedAt?draft:{...draft,attemptedAt:new Date().toISOString()};latest.current=sending;setDraft(sending);canSave.current=true;
  try{if(persistence.saveRevisionDraft?.(sending)?.ok!==true)throw Error('本机重试信息无法保存，未发送修改；请保留当前窗口后重试。');
   const condition=await cloud.flush(sending);if(!mounted.current||persistence.isActive?.()===false)return;
   const value=await submitCommunityPostRevision(id,decodeCommunityPostRevisionInput(templateInput(sending),postMediaIds(data).length>0,data.type??'QUESTION'),sending.submissionKey,sending.baseRevision,owner,condition);
   if(!mounted.current||persistence.isActive?.()===false)return;if(value.authorId!==owner)throw new QuestionError(412);
   cloud.stop();submitted.current=true;const cleared=persistence.clearRevisionDraft?.(id)?.ok===true;navigate('/me/questions/'+id,{replace:true,state:{draftCleanupFailed:!cleared}});
  }catch(e){if(mounted.current)setError(e instanceof QuestionError&&e.status===409?'修订或提交状态已变化。请核对最新内容，再决定是否重新准备；本机文字仍保留。':e instanceof Error?e.message:'提交未完成。');}
  finally{working.current=false;if(mounted.current)setBusy(false);}
 }
 async function prepare(){if(!confirmed||!draft||working.current)return;working.current=true;setBusy(true);setError('');try{
  const current=await readQuestion(id,owner);if(!mounted.current||persistence.isActive?.()===false)return;
  setData(current);if(!editable(current))throw Error('最新修订仍在审核，请先等待审核结果；本机文字仍保留。');
  const next={...draft,baseRevision:current.revision,submissionKey:crypto.randomUUID(),attemptedAt:undefined};if(persistence.saveRevisionDraft?.(next)?.ok!==true)throw Error('新的修订条件无法保存，原输入与提交标识保留。');
  canSave.current=true;latest.current=next;setDraft(next);setConfirmed(false);setStorageError(false);
 }catch(e){if(mounted.current)setError(e instanceof Error?e.message:'暂时无法核对。');}finally{working.current=false;if(mounted.current)setBusy(false);}}
 if(busy&&!draft)return <p role="status">正在读取分享…</p>;
 return <>{error&&<p className="question-feedback" role="alert">{error}</p>}{draft&&<form className="question-form" aria-busy={busy} onSubmit={e=>{e.preventDefault();void submit();}}>
 <p className="question-help">本机草稿基于修订 {draft.baseRevision}。{!data?'公开状态尚未核对。':data.publishedRevision?'当前公开修订 '+data.publishedRevision+'。':'当前没有公开版。'}本机文字按账号和帖子隔离保存。</p>
 {storageError&&<p className="question-feedback" role="alert">本机草稿读取或保存未完成，请保留当前窗口；修改后可重新保存。</p>}
 <CloudDraftPanel cloud={cloud} value={draft} disabled={busy||storageError}/>
 <PostTemplateFields onClassification={classification=>{canSave.current=true;setConfirmed(false);setDraft(previous=>previous?{...previous,...classification}:null);}} onFormat={richText=>{canSave.current=true;setConfirmed(false);setDraft(old=>old?{...old,richText}:null);}} value={draft} disabled={busy} onChange={change} idPrefix="revision"/>
 {data&&postMediaIds(data).length>0&&<div><p className="question-help">现有配图随本条分享沿用，本轮不能替换或移除。</p>{postMediaIds(data).map(id=><QuestionImagePreview key={id} id={id} owner={owner}/>)}</div>}
 {(error||conflict||expired)&&<div className="question-feedback question-recovery"><p>{expired?'上次提交已超过24小时。':''}{conflict?'服务端已有新修订或正在审核。':''}先核对是否已提交成功；重新准备不会立即发送，也不会覆盖本机文字。</p><Link to={'/me/questions/'+id} target="_blank" rel="noopener">在新页面核对最新内容</Link><label className="question-check"><input type="checkbox" checked={confirmed} disabled={busy} onChange={e=>setConfirmed(e.target.checked)}/><span>我已核对，确认以最新修订为基础重新准备本机修改。</span></label><button type="button" className="button secondary" disabled={busy||!confirmed} onClick={()=>void prepare()}>保留本机文字，重新准备</button></div>}
 <p className="question-help">修改文字或分类后提交，新修订需重新审核。</p><div className="question-actions"><Link className="button secondary" to={'/me/questions/'+id}>查看我的创作</Link><button className="button primary" disabled={busy||cloud.busy||cloud.blocked||!data||!valid||conflict||expired}>{busy?'正在处理…':'提交新修订待审'}</button></div>
 </form>}</>;
}
