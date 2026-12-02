import {useEffect,useId,useRef,useState} from 'react';
import type {KeyboardEvent} from 'react';
import {Check,ChevronDown} from 'lucide-react';
export function FeedSelect({label,value,options,onChange}:{label:string;value:string;options:{value:string;label:string}[];onChange:(value:string)=>void}){
 const id=useId(),root=useRef<HTMLDivElement>(null),button=useRef<HTMLButtonElement>(null),[open,setOpen]=useState(false),[active,setActive]=useState(0),[above,setAbove]=useState(false);
 function show(){const rect=button.current?.getBoundingClientRect();if(rect)setAbove(window.innerHeight-rect.bottom<Math.min(264,options.length*44+12)+80&&rect.top>window.innerHeight-rect.bottom);setOpen(true);}
 const selected=Math.max(0,options.findIndex(option=>option.value===value));
 const close=()=>{setOpen(false);button.current?.focus();};
 const choose=(index:number)=>{onChange(options[index].value);close();};
 useEffect(()=>{if(!open)return;const outside=(event:PointerEvent)=>{if(!root.current?.contains(event.target as Node))setOpen(false);};document.addEventListener('pointerdown',outside);return()=>document.removeEventListener('pointerdown',outside);},[open]);
 useEffect(()=>{if(open)document.getElementById(id+'-'+active)?.scrollIntoView({block:'nearest'});},[open,active,id]);
 function key(event:KeyboardEvent<HTMLButtonElement>){
  if(event.key==='Escape'&&open){event.preventDefault();close();return;}
  if(event.key==='Tab'){setOpen(false);return;}
  if(['ArrowDown','ArrowUp','Home','End'].includes(event.key)){event.preventDefault();if(!open){setActive(event.key==='End'?options.length-1:event.key==='Home'?0:selected);show();}else setActive(index=>event.key==='Home'?0:event.key==='End'?options.length-1:(index+(event.key==='ArrowDown'?1:-1)+options.length)%options.length);return;}
  if((event.key==='Enter'||event.key===' ')&&open){event.preventDefault();choose(active);}
 }
 return <div className="feed-select-field" ref={root} onBlur={event=>{if(!event.currentTarget.contains(event.relatedTarget as Node))setOpen(false);}}><span id={id+'-label'} className="feed-select-label">{label}</span><div className="feed-select"><button type="button" className="feed-select-trigger" ref={button} role="combobox" aria-expanded={open} aria-controls={id} aria-labelledby={id+'-label '+id+'-value'} aria-haspopup="listbox" aria-activedescendant={open?id+'-'+active:undefined} onKeyDown={key} onClick={()=>{setActive(selected);if(open)setOpen(false);else show();}}><span id={id+'-value'}>{options[selected]?.label}</span><ChevronDown size={18} aria-hidden="true"/></button>{open&&<div id={id} role="listbox" aria-labelledby={id+'-label'} className={"feed-select-menu"+(above?" opens-above":"")}>{options.map((option,index)=><div key={option.value} id={id+'-'+index} role="option" aria-selected={option.value===value} className={index===active?'is-active':undefined} onPointerMove={()=>setActive(index)} onMouseDown={event=>event.preventDefault()} onClick={()=>choose(index)}><span>{option.label}</span>{option.value===value&&<Check size={17} aria-hidden="true"/>}</div>)}</div>}</div></div>;
}
