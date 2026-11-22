import {useEffect,useRef,useState} from 'react';
import {decodeObjectId} from '@lumi/contracts';
import type {CloudPostDraft,DraftCondition,PostDraftSync} from '@lumi/contracts';
import {useLocation} from 'react-router-dom';
import {DraftError,readCloudDraft,saveCloudDraft} from './draft-client';
import {draftPayload,editorDraft,hasCloudContent,sameDraft} from './draft-values';
import type {EditorDraft} from './draft-values';

export function useCloudDraft<T extends EditorDraft>({owner,value,enabled,blocked,active,commit}:{owner:string;value:T|null;enabled:boolean;blocked:boolean;active:()=>boolean;commit:(value:T,replace?:boolean)=>boolean}){
 const selectedLoaded=useRef<string|null>(null);
 const location=useLocation(),[notice,setNotice]=useState('修改会先保存在本机，每10秒同步到云端。'),[busy,setBusy]=useState(false),[remote,setRemote]=useState<CloudPostDraft|null>(null),[stale,setStale]=useState(false);
 const refs=useRef({value,enabled,blocked,active,commit});refs.current={value,enabled,blocked,active,commit};
 const invalidDraftId=useRef<string|null>(null);
 const mounted=useRef(false),working=useRef(false),suspended=useRef(false),stopped=useRef(false),generation=useRef(0);
 const remoteRef=useRef(remote);remoteRef.current=remote;
 const alive=()=>mounted.current&&refs.current.active()&&!stopped.current;
 function store(next:T,replace=false){if(!alive()||!refs.current.commit(next,replace))throw Error('本机草稿未能保存，未继续云端操作，请保留当前窗口。');refs.current.value=next;return next;}
 function updateLink(link:PostDraftSync){const current=refs.current.value;if(!current)throw Error('编辑器尚未就绪。');return store({...current,cloudDraft:link});}
 async function showConflict(id:string){const latest=await readCloudDraft(id,owner);if(alive()){remoteRef.current=latest;setRemote(latest);setNotice('检测到另一份版本，已暂停自动同步。本机和云端内容都保留。');}}
 async function persist(force=false,forSubmit=false):Promise<DraftCondition|undefined>{
  if(working.current)throw Error('正在保存草稿，请稍后重试。');
  if(!alive()||!refs.current.enabled||(refs.current.blocked&&!forSubmit))throw Error('请先核对本机保存状态，再同步云端。');
  if(suspended.current||remoteRef.current||stale)throw Error('请先处理草稿同步提示，本机内容仍保留。');
  const original=refs.current.value;if(!original)return;
  const payload=draftPayload(original);if(!force&&!hasCloudContent(payload)&&!original.cloudDraft)return;
  if(original.cloudDraft?.saved&&sameDraft(payload,original.cloudDraft.saved)&&!original.cloudDraft.pending&&!force)return {id:original.cloudDraft.id,revision:original.cloudDraft.revision};
  working.current=true;setBusy(true);
  try{
   let link=refs.current.value?.cloudDraft??{id:crypto.randomUUID(),revision:0};
   // Persist the immutable in-flight operation before sending. Reloads retry
   // that snapshot first; newer edits remain in the live local draft.
   if(!link.pending){link={...link,pending:{operationId:crypto.randomUUID(),revision:link.revision,payload}};updateLink(link);}
   const pending=link.pending!;
   const result=await saveCloudDraft(link.id,pending.revision,pending.payload,pending.operationId,owner);
   if(!alive())return;
   updateLink({id:result.id,revision:result.revision,saved:result.payload});
   setNotice(result.expiresSoon?'云草稿将在7天内到期，请保存最新修改以延长保留。':'已同步到云端 · '+new Intl.DateTimeFormat('zh-CN',{timeZone:'Asia/Shanghai',hour:'2-digit',minute:'2-digit'}).format(new Date(result.updatedAt)));
   return {id:result.id,revision:result.revision};
  }catch(e){if(alive()){setNotice(e instanceof Error?e.message:'云端同步未完成，本机内容保留。');if(e instanceof DraftError){if(e.status===401||e.status===412)suspended.current=true;if(e.status===404){invalidDraftId.current=refs.current.value?.cloudDraft?.id??null;setStale(true);suspended.current=true;}if(e.status===409){const id=refs.current.value?.cloudDraft?.id;if(id)try{await showConflict(id);}catch(error){if(alive()){setNotice(error instanceof Error?error.message:'无法核对云端版本。');if(error instanceof DraftError&&[401,412,404].includes(error.status)){suspended.current=true;if(error.status===404){invalidDraftId.current=id;setStale(true);}}}}}}}throw e;}
  finally{working.current=false;if(alive())setBusy(false);}
 }
 async function flush(next?:T):Promise<DraftCondition|undefined>{
  if(next)store(next);
  // A recovered pending operation can contain the previous keystrokes. Save it,
  // then save the current snapshot before the post consumes this exact version.
  for(let n=0;n<3;n++){const condition=await persist(false,true);if(!alive())throw Error('登录账号或页面已变化，本机内容保留。');const current=refs.current.value;if(current?.cloudDraft?.saved&&sameDraft(draftPayload(current),current.cloudDraft.saved)&&!current.cloudDraft.pending)return condition;}
  throw Error('编辑内容仍在变化，请停止输入后再提交。');
 }
 async function fork(){if(working.current||!alive()||refs.current.blocked)return;working.current=true;setBusy(true);try{const current=refs.current.value;if(!current)return;const payload=draftPayload(current);
   // Attach the new id locally before the request, so lost responses cannot
   // generate a second copy when this operation is retried.
   const prior=current.cloudDraft;const link:PostDraftSync=prior?.revision===0&&prior.pending&&prior.id!==remoteRef.current?.id&&prior.id!==invalidDraftId.current?prior:{id:crypto.randomUUID(),revision:0,pending:{operationId:crypto.randomUUID(),revision:0,payload}};updateLink(link);
   const result=await saveCloudDraft(link.id,0,link.pending!.payload,link.pending!.operationId,owner);if(!alive())return;updateLink({id:result.id,revision:result.revision,saved:result.payload});remoteRef.current=null;setRemote(null);setStale(false);invalidDraftId.current=null;suspended.current=false;setNotice('已建立独立云草稿，本机新修改将继续同步；原云端版本仍保留在“我的草稿”。');
  }catch(e){if(alive())setNotice(e instanceof Error?e.message:'另存未完成，本机内容保留。');}finally{working.current=false;if(alive())setBusy(false);}}
 async function loadSelected(id:string){if(working.current||!alive())return;working.current=true;setBusy(true);try{const result=await readCloudDraft(id,owner);if(!alive())return;const current=refs.current.value;if(!current)return;const local=draftPayload(current);
   if(result.payload.kind!==local.kind||result.payload.postId!==local.postId)throw Error('这份草稿属于其他编辑入口，请从“我的草稿”重新打开。');
   remoteRef.current=result;setRemote(result);setNotice('请核对云端内容，再确认载入；当前编辑内容不会自动替换。');
  }catch(e){if(alive())setNotice(e instanceof Error?e.message:'云草稿读取失败。');}finally{working.current=false;if(alive())setBusy(false);}}
 async function adopt(){if(working.current||!alive()||refs.current.blocked||!remoteRef.current)return;working.current=true;setBusy(true);try{let target=await readCloudDraft(remoteRef.current.id,owner);if(!alive())return;const current=refs.current.value;if(!current)return;const payload=draftPayload(current);
   // A separately saved local copy already preserves this version. Otherwise
   // journal a new copy before sending, just like ordinary saves.
   let backed=false;const prior=current.cloudDraft;if(prior&&prior.id!==target.id&&prior.revision>0&&sameDraft(prior.saved,payload)&&!prior.pending){try{const existing=await readCloudDraft(prior.id,owner);if(!alive())return;backed=sameDraft(existing.payload,payload);}catch(e){if(!(e instanceof DraftError&&e.status===404))throw e;}}
   if(hasCloudContent(payload)&&!sameDraft(payload,target.payload)&&!backed){
    const pendingCopy=current.cloudDraft?.id!==target.id&&current.cloudDraft?.revision===0&&current.cloudDraft.pending&&current.cloudDraft.id!==invalidDraftId.current?current.cloudDraft:undefined;
    const link=pendingCopy??{id:crypto.randomUUID(),revision:0,pending:{operationId:crypto.randomUUID(),revision:0,payload}};updateLink(link);
    const copy=await saveCloudDraft(link.id,0,link.pending!.payload,link.pending!.operationId,owner);if(!alive())return;
    updateLink({id:copy.id,revision:copy.revision,saved:copy.payload});
    if(!sameDraft(copy.payload,payload))throw Error('上次保留操作已确认，本机后续修改仍保留，请再次确认以保存最新内容。');
   }
   target=await readCloudDraft(target.id,owner);if(!alive())return;
   if(!refs.current.value||!sameDraft(draftPayload(refs.current.value),payload))throw Error('保存期间本机内容有新修改，已保留输入；请停止编辑后再确认载入。');
   store(editorDraft(target.payload,{id:target.id,revision:target.revision,saved:target.payload}) as T,true);remoteRef.current=null;setRemote(null);setStale(false);invalidDraftId.current=null;suspended.current=false;setNotice('已载入云端版本；原本机内容已保留，尚未提交帖子。');
  }catch(e){if(alive())setNotice(e instanceof Error?e.message:'载入未完成，本机内容保留。');}finally{working.current=false;if(alive())setBusy(false);}}
 useEffect(()=>{mounted.current=true;stopped.current=false;const ticket=++generation.current;
  const interval=setInterval(()=>{if(!working.current&&alive()&&refs.current.enabled&&!refs.current.blocked&&!remoteRef.current&&!suspended.current)void persist().catch(()=>{});},10000);
  const leave=()=>{if(!working.current&&alive()&&refs.current.enabled&&!refs.current.blocked&&!remoteRef.current&&!suspended.current)void persist().catch(()=>{});};
  window.addEventListener('online',leave);window.addEventListener('pagehide',leave);
  return()=>{if(generation.current===ticket){leave();mounted.current=false;generation.current++;}clearInterval(interval);window.removeEventListener('online',leave);window.removeEventListener('pagehide',leave);};
 },[owner,location.search]);
 // Revision editors finish their initial fetch asynchronously.
 useEffect(()=>{const selected=new URLSearchParams(location.search).get('draft');if(value&&enabled&&selected&&selectedLoaded.current!==selected&&!working.current){selectedLoaded.current=selected;try{decodeObjectId(selected);void loadSelected(selected);}catch{setNotice('草稿链接无效，当前本机内容未改变。');}}},[enabled,!!value,location.search]);
 let dirty=false;try{dirty=!!value?.cloudDraft?.saved&&!sameDraft(draftPayload(value),value.cloudDraft.saved);}catch{}
 const status=dirty&&notice.startsWith('已同步到云端')?'有新修改，等待云端同步。':notice;
 return {notice:status,busy,remote,stale,blocked:!!remote||stale,save:()=>persist(true).catch(()=>{}),flush,fork,adopt,stop:()=>{stopped.current=true;},reset:()=>{remoteRef.current=null;setRemote(null);setStale(false);invalidDraftId.current=null;suspended.current=false;setNotice('已开始新的本机草稿；此前云草稿仍在“我的草稿”。');}};
}
