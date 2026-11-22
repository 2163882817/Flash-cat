import {useEffect,useRef,useState} from 'react';
import {decodeObjectId,decodeRecommendationWrite,postDisplayTitle} from '@lumi/contracts';
import type {FeaturedPost,RecommendationSettings,RecommendationWeights,PublicQuestionDto} from '@lumi/contracts';
import {AdminError,previewRecommendedPost,readRecommendation,saveRecommendation} from './admin-client';
const time=(value:string)=>new Intl.DateTimeFormat('zh-CN',{timeZone:'Asia/Shanghai',dateStyle:'medium',timeStyle:'short'}).format(new Date(value));
const weightsInfo=[['completeness','条件完整度',100],['featured','运营精选',1000],['decayPerDay','每天衰减',100]] as const;
function candidateId(text:string){
 try{return decodeObjectId(text.trim());}catch{
  const url=new URL(text.trim(),'https://lumi.invalid'),match=/^\/(?:questions|posts)\/([a-f0-9-]+)\/?$/i.exec(url.pathname);
  if(!match||url.search||url.hash)throw Error('请粘贴公开分享链接或帖子编号。');return decodeObjectId(match[1]);
 }
}
export function RecommendationRules({login,expired}:{login:string;expired:()=>void}){
 const [data,setData]=useState<RecommendationSettings|null>(null),[weights,setWeights]=useState<RecommendationWeights>({completeness:20,featured:120,decayPerDay:5}),[featured,setFeatured]=useState<FeaturedPost[]>([]);
 const [reason,setReason]=useState(''),[candidate,setCandidate]=useState(''),[preview,setPreview]=useState<PublicQuestionDto|null>(null),[busy,setBusy]=useState(true),[error,setError]=useState(''),[notice,setNotice]=useState('');
 const mounted=useRef(false),generation=useRef(0),working=useRef(false);
 function apply(value:RecommendationSettings){setData(value);setWeights(value.current.weights);setFeatured(value.current.featured);setReason('');setPreview(null);setCandidate('');}
 function failed(e:unknown){if(e instanceof AdminError&&e.status===401)expired();else setError(e instanceof AdminError&&e.status===409?'配置或精选公开修订已变化。本页修改仍保留，请先核对，再选择放弃本页修改并刷新。':e instanceof AdminError&&e.status===412?'后台账号已变化，请重新确认当前登录身份。':e instanceof AdminError&&e.status===422?'权重和精选没有变化，无需再次保存。':e instanceof AdminError&&e.status===403?'当前身份无法修改推荐，请重新确认权限。':e instanceof AdminError&&e.status===400?'请检查权重范围、精选和必填变更原因。':e instanceof Error?e.message:'暂时无法完成推荐操作，请重试。');}
 async function load(){if(working.current)return;const ticket=++generation.current;setBusy(true);setError('');try{const value=await readRecommendation(login);if(mounted.current&&ticket===generation.current)apply(value);}catch(e){if(mounted.current&&ticket===generation.current)failed(e);}finally{if(mounted.current&&ticket===generation.current)setBusy(false);}}
 useEffect(()=>{mounted.current=true;void load();return()=>{mounted.current=false;generation.current++;};},[login]);
 async function inspect(){if(working.current)return;let id:string;try{id=candidateId(candidate);}catch{setError('请粘贴公开分享链接或有效帖子编号。');return;}working.current=true;const ticket=++generation.current;setBusy(true);setError('');setPreview(null);try{const post=await previewRecommendedPost(id,login);if(mounted.current&&ticket===generation.current)setPreview(post);}catch(e){if(mounted.current&&ticket===generation.current)setError(e instanceof AdminError&&e.status===404?'该分享当前不可公开阅读，不能加入精选。':e instanceof Error?e.message:'无法预览该分享。');}finally{working.current=false;if(mounted.current&&ticket===generation.current)setBusy(false);}}
 async function save(){
  if(!data||working.current)return;let input:ReturnType<typeof decodeRecommendationWrite>;
  try{input=decodeRecommendationWrite({expectedRevision:data.current.revision,weights,featured,reason});}catch{setError('请检查权重范围、精选和必填变更原因（最多200字）。');return;}
  working.current=true;const ticket=++generation.current;setBusy(true);setError('');setNotice('');
  try{const value=await saveRecommendation(input,login);if(mounted.current&&ticket===generation.current){apply(value);setNotice('推荐规则已保存，权重、精选与审计已一并记录。');}}
  catch(e){if(mounted.current&&ticket===generation.current)failed(e);}finally{working.current=false;if(mounted.current&&ticket===generation.current)setBusy(false);}
 }
 return <section className="admin-panel recommendation-rules" aria-labelledby="recommendation-title">
  <div className="section-heading"><div><h2 id="recommendation-title">推荐规则与精选</h2><p className="intro">使用条件完整度、当前公开修订的精选与时间衰减。回复活跃度和“有帮助”尚未接入，不使用示例互动数。</p></div><button className="button secondary" disabled={busy} onClick={()=>void load()}>{data?'放弃本页修改并刷新':'重试读取规则'}</button></div>
  {error&&<p className="admin-feedback" role="alert">{error}</p>}{notice&&<p className="admin-notice" role="status">{notice}</p>}
  {busy&&!data?<p role="status">正在读取推荐规则…</p>:data&&<>
   <p className="field-help">当前规则版本 {data.current.revision} · {time(data.current.updatedAt)} · {data.current.editor??'系统初始化'}</p>
   <form onSubmit={event=>{event.preventDefault();void save();}}><fieldset disabled={busy} className="recommendation-fields"><legend>排序权重</legend><div className="recommendation-weights">{weightsInfo.map(([key,label,max])=><label key={key}>{label}<input type="number" min={key==='decayPerDay'?1:0} max={max} step={1} required value={weights[key]} onChange={event=>setWeights(old=>({...old,[key]:Number(event.target.value)}))}/><span>{key==='completeness'?'每个明确条件增加的分值（0—100）':key==='featured'?'当前修订入选增加的分值（0—1000）':'每经过一天减少的分值（1—100）'}</span></label>)}</div>
    <p className="field-help">完整度只计明确版本、玩法、配图，各1项；同分按公开时间和帖子编号排序。精选不保证置顶，旧内容仍随时间衰减。</p>
    <h3>精选公开分享（{featured.length}/30）</h3><p className="field-help">仅对核对过的公开修订生效；新修订批准后须重新核对入选，隐藏内容自动退出分发。</p>
    <ul className="recommendation-featured">{featured.map(item=><li key={item.id}><div><strong>公开修订 {item.revision}</strong><p>{item.id}</p></div><button type="button" className="button secondary" onClick={()=>setFeatured(old=>old.filter(post=>post.id!==item.id))}>移出精选</button></li>)}</ul>
    <label>待核对的公开分享链接<input type="text" value={candidate} onChange={event=>{setCandidate(event.target.value);setPreview(null);}} placeholder="粘贴公开分享链接或帖子编号"/></label><div className="form-actions"><button type="button" className="button secondary" disabled={!candidate.trim()} onClick={()=>void inspect()}>核对公开修订</button></div>
    {preview&&<div className="recommendation-preview"><h4>{postDisplayTitle(preview)}</h4><p>公开修订 {preview.revision} · {preview.version}</p><p>{[...preview.body].slice(0,160).join('')||'该分享以图片为主。'}</p><button className="button secondary" type="button" disabled={featured.length>=30&&!featured.some(p=>p.id===preview.id)} onClick={()=>{setFeatured(old=>[...old.filter(p=>p.id!==preview.id),{id:preview.id,revision:preview.revision}]);setPreview(null);setCandidate('');}}>将此修订加入精选</button></div>}
    <label>变更原因（必填）<textarea rows={3} maxLength={400} required value={reason} onChange={event=>setReason(event.target.value)}/></label><div className="form-actions"><button className="button primary" disabled={!reason.trim()}>保存推荐规则并记录审计</button></div>
   </fieldset></form>
   <details className="recommendation-history"><summary>最近10次规则记录</summary><ol>{data.history.map(item=><li key={item.revision}><strong>规则版本 {item.revision} · {item.editor??'系统初始化'}</strong><p>{time(item.updatedAt)} · {item.reason}</p><p>完整度 {item.weights.completeness} / 精选 {item.weights.featured} / 每天衰减 {item.weights.decayPerDay} · 精选 {item.featured.length} 条</p></li>)}</ol></details>
  </>}
 </section>;
}
