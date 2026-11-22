import {useRef,useState} from 'react';
import {composePostDocument,safePostLink} from '@lumi/contracts';
import {PostBody} from './PostBody';
export function RichTextEditor({id,value,enabled,disabled,max,onChange,onFormat}:{id:string;value:string;enabled:boolean;disabled:boolean;max:number;onChange:(text:string)=>void;onFormat:(enabled:boolean)=>void}){
 const area=useRef<HTMLTextAreaElement>(null),[preview,setPreview]=useState(false),[link,setLink]=useState(false),[label,setLabel]=useState(''),[href,setHref]=useState(''),[error,setError]=useState('');
 let document;try{if(enabled)document=composePostDocument(value);}catch{}
 function insert(before:string,after='',fallback='文字',replace=false){
  const field=area.current;if(!field)return;const start=field.selectionStart,end=field.selectionEnd,text=replace?fallback:value.slice(start,end)||fallback;
  onChange(value.slice(0,start)+before+text+after+value.slice(end));field.focus();requestAnimationFrame(()=>field.setSelectionRange(start+before.length,start+before.length+text.length));
 }
 return <div className="post-editor">
  <label className="question-check"><input type="checkbox" checked={enabled} disabled={disabled} onChange={e=>onFormat(e.target.checked)}/><span>使用正文格式工具</span></label>
  {enabled&&<><div className="post-editor-toolbar" role="group" aria-label="正文格式工具">{[['加粗','**','**'],['小标题','\n## ',''],['列表','\n- ',''],['引用','\n> ','']].map(([name,before,after])=><button key={name} type="button" className="button secondary" disabled={disabled||preview} onClick={()=>insert(before,after)}>{name}</button>)}<button type="button" className="button secondary" disabled={disabled||preview} onClick={()=>setLink(v=>!v)}>外部链接</button><button type="button" className="button secondary" aria-pressed={preview} onClick={()=>setPreview(v=>!v)}>{preview?'继续编辑':'预览排版'}</button></div><p className="question-help">选中文字再点格式按钮；小标题、列表和引用各占一行。链接只接受 HTTPS，阅读时先显示网址确认。图片按下方顺序展示。</p></>}
  {link&&enabled&&!preview&&<div className="post-link-fields"><label>链接文字<input className="text-input" value={label} disabled={disabled} onChange={e=>setLabel(e.target.value)}/></label><label>HTTPS 网址<input className="text-input" type="url" value={href} disabled={disabled} onChange={e=>setHref(e.target.value)}/></label><button type="button" className="button secondary" disabled={disabled} onClick={()=>{try{const url=safePostLink(href);if(!label.trim()||/[\[\]\n]/.test(label))throw Error();insert('','',`[${label.trim()}](${url.replace(/\(/g,'%28').replace(/\)/g,'%29')})`,true);setLink(false);setError('');}catch{setError('请填写链接文字和有效 HTTPS 网址。');}}}>插入链接</button></div>}
  {preview&&enabled?<div className="post-editor-preview" aria-label="正文排版预览">{document?<PostBody body="" document={document}/>:<p role="alert">格式暂不能识别，请返回编辑核对链接、段落数量与字数。输入仍保留。</p>}</div>:<textarea ref={area} id={id} className="text-input" value={value} maxLength={enabled?120000:max*2} rows={9} disabled={disabled} onChange={e=>onChange(e.target.value)}/>}
  {enabled&&!document&&<p className="form-error" role="alert">请核对正文格式：最多5个 HTTPS 链接、500段，不能引用其他分享的图片。</p>}{error&&<p className="form-error" role="alert">{error}</p>}
 </div>;
}
