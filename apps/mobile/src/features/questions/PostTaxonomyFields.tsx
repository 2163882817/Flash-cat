import {useEffect,useState} from 'react';
import {decodePostTaxonomyDictionary} from '@lumi/contracts';
import type {PostClassification,PostTaxonomyDictionary} from '@lumi/contracts';
let pending:Promise<PostTaxonomyDictionary>|undefined,until=0;
export function readPostTaxonomy(){
 if(!pending||Date.now()>until){until=Date.now()+60000;const request=fetch('/api/v1/post-taxonomy',{credentials:'omit',cache:'no-store'}).then(async response=>{if(!response.ok)throw Error('分类字典暂时无法读取，请重试。');return decodePostTaxonomyDictionary((await response.json()).data);});pending=request;void request.catch(()=>{if(pending===request)pending=undefined;});}
 return pending;
}
export function usePostTaxonomy(){
 const [data,setData]=useState<PostTaxonomyDictionary|null>(null),[error,setError]=useState(''),[attempt,setAttempt]=useState(0);
 useEffect(()=>{let active=true;setError('');readPostTaxonomy().then(value=>{if(active)setData(value);}).catch(()=>{if(active)setError('分类字典暂时无法读取，当前选择仍保留。');});return()=>{active=false;};},[attempt]);
 return {data,error,retry:()=>{pending=undefined;setAttempt(value=>value+1);}};
}
export function PostTaxonomyFields({value,disabled,onChange,idPrefix}:{value:PostClassification;disabled:boolean;onChange:(value:Pick<PostClassification,'boardId'|'tagIds'>)=>void;idPrefix:string}){
 const {data,error,retry}=usePostTaxonomy(),selected=value.tagIds??[],board=data?.boards.find(term=>term.id===value.boardId);
 const missing=selected.filter(id=>!data?.tags.some(term=>term.id===id));
 return <fieldset className="post-taxonomy-fields" disabled={disabled}><legend>板块与标签（选填）</legend>
  <p className="question-help">板块与分享类型独立，标签最多5个；修改分类也会重新审核。</p>
  {error?<div role="alert"><p>{error}</p><button type="button" className="button secondary" onClick={retry}>重试读取分类</button></div>:!data?<p role="status">正在读取可选分类…</p>:null}
  <label htmlFor={idPrefix+'-board'}>发布板块</label><select className="text-input" id={idPrefix+'-board'} value={value.boardId??''} onChange={event=>onChange({boardId:event.target.value||undefined,tagIds:selected})}><option value="">暂不归入板块</option>{value.boardId&&!board&&<option value={value.boardId} disabled>已选板块（需重新核对）</option>}{data?.boards.map(term=><option key={term.id} value={term.id} disabled={!term.enabled}>{term.name}{!term.enabled?'（已停用，请移除）':''}</option>)}</select>
  <div className="taxonomy-options" role="group" aria-label="选择帖子标签">{data?.tags.map(term=>{const checked=selected.includes(term.id);return <label key={term.id}><input type="checkbox" checked={checked} disabled={!checked&&(!term.enabled||selected.length>=5)} onChange={()=>onChange({boardId:value.boardId,tagIds:checked?selected.filter(id=>id!==term.id):[...selected,term.id].sort()})}/><span>{term.name}{!term.enabled?'（已停用）':''}</span></label>;})}</div>
  {missing.map((id,index)=><button className="button secondary" type="button" key={id} onClick={()=>onChange({boardId:value.boardId,tagIds:selected.filter(tag=>tag!==id)})}>移除待核对标签 {index+1}</button>)}
  <p className="question-help">已选择 {selected.length}/5 个标签。停用或未知分类需移除后再提交。</p>
  {data&&<button className="button secondary taxonomy-refresh" type="button" onClick={retry}>重新核对可选分类</button>}
 </fieldset>;
}
