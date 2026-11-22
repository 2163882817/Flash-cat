import {useEffect,useRef,useState,useId} from 'react';
import {ALLOWED_UPLOAD_MIME_TYPES,MAX_UPLOAD_BYTES} from '@lumi/contracts';
import type {QuestionImage} from '@lumi/contracts';
import {completeQuestionImage,grantQuestionImage,readQuestionImage,readQuestionImagePreview,uploadQuestionImage} from './question-media-client';

export function QuestionImagePreview({id,owner}:{id:string;owner:string}){
  const [url,setUrl]=useState(''),[error,setError]=useState(''),[attempt,setAttempt]=useState(0);
  useEffect(()=>{let active=true,objectUrl='';const controller=new AbortController();setUrl('');setError('');
    readQuestionImagePreview(id,owner,controller.signal).then(blob=>{if(active){objectUrl=URL.createObjectURL(blob);setUrl(objectUrl);}}).catch(e=>{if(active)setError(e instanceof Error?e.message:'预览暂不可用。');});
    return()=>{active=false;controller.abort();if(objectUrl)URL.revokeObjectURL(objectUrl);};
  },[id,owner,attempt]);
  return <div className="question-image-preview">{url?<img src={url} alt="已上传的分享配图，仅本人可见"/>:error?<div role="alert"><p>{error}</p><button type="button" className="button secondary" onClick={()=>setAttempt(value=>value+1)}>重试预览</button></div>:<p role="status">正在读取配图预览…</p>}</div>;
}
export function QuestionImageField({owner,mediaId,disabled,onImage,onReady,onBusy,required=false}:{owner:string;mediaId?:string;required?:boolean;disabled:boolean;onImage:(id:string|undefined)=>boolean;onReady:(ready:boolean)=>void;onBusy:(busy:boolean)=>void}){
  const inputId=useId(),helpId=useId();
  const [file,setFile]=useState<File|null>(null),[grant,setGrant]=useState<Awaited<ReturnType<typeof grantQuestionImage>>|null>(null);
  const [image,setImage]=useState<QuestionImage|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState(''),[phase,setPhase]=useState('');
  const active=useRef(false),working=useRef(false),generation=useRef(0),uploaded=useRef(false);
  const callbacks=useRef({onImage,onReady,onBusy});callbacks.current={onImage,onReady,onBusy};
  useEffect(()=>{active.current=true;return()=>{active.current=false;generation.current++;};},[]);
  useEffect(()=>{
    const ticket=++generation.current;setImage(null);callbacks.current.onReady(!mediaId&&!file);
    if(mediaId)readQuestionImage(mediaId,owner).then(value=>{if(active.current&&ticket===generation.current){setImage(value);callbacks.current.onReady(value.technicalChecked);}}).catch(e=>{if(active.current&&ticket===generation.current)setError(e instanceof Error?e.message:'无法读取配图。');});
  },[mediaId,owner,file]);
  const label=image?.technicalChecked?'已完成格式与隐私校验 · 等待内容审核':image?.status==='REJECTED'?'图片未通过格式校验，请重新选择或移除':image?.status==='FAILED'?'图片处理暂时失败，可以重试校验':mediaId?'已创建私有上传记录，尚未完成校验':file?'已选择图片，点击上传并校验':required?'请上传并校验一张配图':'选填一张配图';
  async function upload(){
    if(working.current||disabled)return;working.current=true;setBusy(true);callbacks.current.onBusy(true);setError('');
    // Persisting a new media ID changes the read generation; operation lifetime
    // follows the mounted account component rather than that read generation.
    try{
      let id=mediaId,currentGrant=grant;
      if(file){
        if(!currentGrant){setPhase('正在申请上传…');currentGrant=await grantQuestionImage(file,owner);if(!active.current)return;setGrant(currentGrant);}
        id=currentGrant.mediaId;
        if(!callbacks.current.onImage(id))throw Error('无法保存配图草稿，请保留当前窗口并检查浏览器存储后重试。');
        if(!uploaded.current){setPhase('正在上传图片…');await uploadQuestionImage(file,currentGrant,owner);if(!active.current)return;uploaded.current=true;}
      }
      if(!id)throw Error('请先选择图片。');
      setPhase('正在校验格式与清除照片元数据…');const value=await completeQuestionImage(id,owner);if(!active.current)return;
      generation.current++;setImage(value);callbacks.current.onReady(value.technicalChecked);
      if(value.status==='REJECTED')setError('图片未通过校验。请确认是真实的静态 JPEG、PNG 或 WebP，且不超过40 MP，或重新转换后上传。');
      if(value.status==='FAILED')setError('图片处理服务暂不可用，图片仍在隔离区，可以重试校验。');
    }catch(e){if(active.current)setError(e instanceof Error?e.message:'上传未完成，可重试或移除。');}
    finally{working.current=false;if(active.current){setBusy(false);setPhase('');callbacks.current.onBusy(false);}}
  }
  return <fieldset className="question-image-field" disabled={disabled||busy}><legend>分享配图（{required?'必填':'选填'}，单张校验）</legend>
    <p id={helpId} className="question-help">支持静态 JPEG、PNG、WebP，每张不超过10 MB、40 MP。照片元数据会在服务端清除，图片审核通过前仅自己可见。未关联帖子的图片24小时后失效。</p>
    <label htmlFor={inputId}>选择配图</label><input id={inputId} type="file" accept="image/jpeg,image/png,image/webp" aria-describedby={helpId} onChange={event=>{
      const selected=event.target.files?.[0];event.target.value='';if(!selected)return;
      if(selected.size<1||selected.size>MAX_UPLOAD_BYTES||!ALLOWED_UPLOAD_MIME_TYPES.some(type=>type===selected.type)){setError('请选择不超过10 MB的 JPEG、PNG 或 WebP；HEIC、SVG 和动图请先转换。');event.target.value='';return;}
      if(!callbacks.current.onImage(undefined)){setError('无法保存草稿，请检查浏览器存储。');return;}
      generation.current++;setFile(selected);setGrant(null);setImage(null);uploaded.current=false;setError('');callbacks.current.onReady(false);
    }}/>
    <p className="question-help" role="status">{phase||label}{file?' · '+file.name:''}</p>
    {image?.technicalChecked&&mediaId&&<QuestionImagePreview key={mediaId} id={mediaId} owner={owner}/>}
    {error&&<p className="form-error" role="alert">{error}</p>}
    <div className="question-actions">{(file||mediaId)&&<button type="button" className="button secondary" onClick={()=>{if(!callbacks.current.onImage(undefined)){setError('无法保存草稿，请检查浏览器存储。');return;}generation.current++;setFile(null);setGrant(null);setImage(null);uploaded.current=false;setError('');callbacks.current.onReady(true);}}>移除配图</button>}{(file||mediaId)&&!image?.technicalChecked&&image?.status!=='REJECTED'&&<button type="button" className="button secondary" onClick={()=>void upload()}>{busy?'正在处理…':mediaId?'重试上传／校验':'上传并校验'}</button>}</div>
  </fieldset>;
}

export function PostImagesField({owner,mediaIds,disabled,required,onImages,onReady,onBusy}:{owner:string;mediaIds:string[];disabled:boolean;required:boolean;onImages:(ids:string[])=>boolean;onReady:(ready:boolean)=>void;onBusy:(busy:boolean)=>void}){
 const [slots,setSlots]=useState(()=>mediaIds.length?mediaIds.map(id=>({key:crypto.randomUUID(),id:id as string|undefined})):[{key:crypto.randomUUID(),id:undefined as string|undefined}]);
 const current=useRef(slots);current.current=slots;const readiness=useRef<Record<string,boolean>>({}),activity=useRef<Record<string,boolean>>({});const [busy,setBusy]=useState(false),[error,setError]=useState('');
 function notify(){onReady(current.current.every(s=>readiness.current[s.key]??!s.id));const working=Object.values(activity.current).some(Boolean);setBusy(working);onBusy(working);}
 function save(key:string,id:string|undefined){const next=current.current.map(s=>s.key===key?{...s,id}:s);if(!onImages(next.flatMap(s=>s.id?[s.id]:[])))return false;current.current=next;setSlots(next);return true;}
 return <div className="post-images"><h2>分享配图 <span>{slots.filter(s=>s.id).length}/9</span></h2><p className="question-help">最多9张，按下方顺序展示。每张单独上传、校验与重试；全部校验完成后才能提交。</p>{slots.map((slot,index)=><div className="post-image-slot" key={slot.key}><p>配图 {index+1}</p><QuestionImageField owner={owner} mediaId={slot.id} disabled={disabled||busy} required={required&&index===0} onImage={id=>save(slot.key,id)} onReady={ready=>{readiness.current[slot.key]=ready;notify();}} onBusy={working=>{activity.current[slot.key]=working;notify();}}/><div className="question-actions"><button type="button" className="button secondary" disabled={disabled||busy||index===0} onClick={()=>{const next=[...current.current];[next[index-1],next[index]]=[next[index],next[index-1]];if(!onImages(next.flatMap(s=>s.id?[s.id]:[]))){setError('顺序无法保存，请检查本机存储。');return;}current.current=next;setSlots(next);}}>上移配图 {index+1}</button><button type="button" className="button secondary" disabled={disabled||busy} onClick={()=>{const next=current.current.filter(s=>s.key!==slot.key);if(!onImages(next.flatMap(s=>s.id?[s.id]:[]))){setError('移除未能保存，原配图仍保留。');return;}delete readiness.current[slot.key];delete activity.current[slot.key];current.current=next;setSlots(next);notify();}}>删除配图 {index+1}</button></div></div>)}<button type="button" className="button secondary" disabled={disabled||busy||slots.length>=9} onClick={()=>{const next=[...current.current,{key:crypto.randomUUID(),id:undefined}];current.current=next;setSlots(next);notify();}}>添加一张配图</button>{error&&<p role="alert" className="form-error">{error}</p>}</div>;
}
