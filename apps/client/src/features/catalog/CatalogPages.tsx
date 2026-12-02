import {useEffect,useState} from 'react';
import {Link,useLocation,useParams,useSearchParams} from 'react-router-dom';
import {ArrowLeft,ArrowRight,Bookmark,ExternalLink,MessageCircle,RefreshCw,Search} from 'lucide-react';
import {lumiAttributes,pets,wikiCatalog} from '../../data';
import {useCamp} from '../../context';
import {Breadcrumb,Empty,PageHeading,PetArt,Tag} from '../../components';
import {PostCard} from '../community/PostCard';
import {Sidebar} from '../community/CommunitySidebar';
import './catalog.css';

const stamp=(date:string)=>new Intl.DateTimeFormat('zh-CN',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false}).format(new Date(date));
function CatalogSource(){
  const [state,setState]=useState<'snapshot'|'current'|'syncing'|'error'>('snapshot');
  const [checkedAt,setCheckedAt]=useState(wikiCatalog.checkedAt);
  const [syncError,setSyncError]=useState('');
  const [canSync,setCanSync]=useState(false);
  useEffect(()=>{
    let active=true,supported=true;const controller=new AbortController();
    const check=async()=>{
      if(!supported||document.visibilityState!=='visible')return;
      try{
        const response=await fetch('/__lumi-wiki-sync',{headers:{Accept:'application/json'},credentials:'omit',cache:'no-store',signal:controller.signal});
        if(!response.ok||!response.headers.get('content-type')?.includes('application/json')){supported=false;return;}
        const data=await response.json();
        if(!active)return;
        setCanSync(true);
        if(['current','syncing','error'].includes(data.state))setState(data.state);
        if(typeof data.checkedAt==='string'&&data.checkedAt)setCheckedAt(data.checkedAt);
        setSyncError(typeof data.error==='string'?data.error:'');
      }catch{/* Static builds continue to show their complete bundled snapshot. */}
    };
    void check();const timer=setInterval(()=>void check(),30_000);
    return()=>{active=false;clearInterval(timer);controller.abort();};
  },[]);
  const syncNow=async()=>{
    if(!canSync||state==='syncing')return;
    setState('syncing');setSyncError('');
    try{
      const response=await fetch('/__lumi-wiki-sync',{method:'POST',headers:{Accept:'application/json'},credentials:'omit',cache:'no-store'});
      if(!response.ok||!response.headers.get('content-type')?.includes('application/json'))throw new Error('当前环境暂不支持在线同步');
      const data=await response.json();
      if(['current','syncing','error'].includes(data.state))setState(data.state);
      if(typeof data.checkedAt==='string'&&data.checkedAt)setCheckedAt(data.checkedAt);
      setSyncError(typeof data.error==='string'?data.error:'');
    }catch(error){
      setState('error');
      setSyncError(error instanceof Error?error.message:'同步暂未完成，当前显示上次完整资料');
    }
  };
  return <div className="catalog-provenance"><a className="text-link" href={wikiCatalog.sourceUrl} target="_blank" rel="noreferrer">资料与原图来源：BWIKI<ExternalLink size={14}/></a><span>最近同步 · {stamp(checkedAt)}</span><span role="status">{state==='syncing'?'正在向 BWIKI 检查更新，先浏览已保存资料':state==='error'?(syncError||'同步暂未完成，当前显示上次完整资料'):state==='current'?'已开启每日自动同步':'已保存图鉴资料'}</span>{canSync&&<button type="button" className="button secondary small" disabled={state==='syncing'} onClick={()=>void syncNow()}><RefreshCw size={14}/>{state==='syncing'?'同步中…':'立即同步 BWIKI'}</button>}</div>;
}

export function WikiLumiList(){
  const [params,setParams]=useSearchParams();
  const q=params.get('q')??'',attribute=lumiAttributes.includes(params.get('attribute')??'')?params.get('attribute')!:'全部';
  const stage=['1','2','3'].includes(params.get('stage')??'')?params.get('stage')!:'全部';
  const {favorite,state}=useCamp();
  const active=pets.filter(p=>!p.retired);
  const visible=active.filter(p=>(attribute==='全部'||p.attributes.includes(attribute))&&(stage==='全部'||String(p.stage)===stage)&&`${p.name} ${p.acquisition??''} ${p.attributes.join(' ')} ${p.type??''}`.toLocaleLowerCase().includes(q.trim().toLocaleLowerCase()));
  const pages=Math.max(1,Math.ceil(visible.length/40)),requested=Number(params.get('page')??1),page=Math.min(pages,Number.isSafeInteger(requested)&&requested>0?requested:1);
  const update=(key:string,value:string)=>{const next=new URLSearchParams(params);if(value==='全部'||!value)next.delete(key);else next.set(key,value);if(key!=='page')next.delete('page');setParams(next,{replace:key==='q'});};
  return <><PageHeading title="噜咪资料" description={`已收录 BWIKI 图鉴中的 ${active.length} 位伙伴，按名字、属性或进化阶段寻找。`}/><section className="surface catalog wiki-catalog">
    <div className="catalog-search-row"><label className="inline-search"><Search size={18}/><input value={q} onChange={e=>update('q',e.target.value)} placeholder="名字或获取途径" aria-label="查找噜咪"/></label><label className="catalog-stage">进化阶段<select value={stage} onChange={e=>update('stage',e.target.value)} aria-label="筛选进化阶段"><option value="全部">全部阶段</option>{[1,2,3].map(n=><option value={n} key={n}>{n}阶</option>)}</select></label></div>
    <div className="filter-chips wiki-attributes" aria-label="属性筛选">{['全部',...lumiAttributes].map(value=><button key={value} className={attribute===value?'selected':''} aria-pressed={attribute===value} onClick={()=>update('attribute',value)}>{value}</button>)}</div>
    <div className="catalog-result-line"><p role="status">共找到 <strong>{visible.length}</strong> 位伙伴</p>{(q||attribute!=='全部'||stage!=='全部')&&<button className="text-link" onClick={()=>setParams({})}>清除筛选</button>}</div>
    <div className="pet-grid">{visible.slice((page-1)*40,page*40).map(p=>{const saved=state.favorites.includes(`lumi:${p.id}`);return <article key={p.id} className="pet-card"><Link to={`/lumis/${p.id}`} className="pet-card-art" style={{background:p.color}}><PetArt id={p.id} thumbnail/><span className="pet-attribute">{p.attribute}</span></Link><div className="pet-card-label"><Link to={`/lumis/${p.id}`}><h2>{p.name}</h2><p>{p.interests.join(' · ')||'BWIKI图鉴'}</p></Link><button className={`icon-button ${saved?'is-selected':''}`} aria-label={`${saved?'取消收藏':'收藏'}${p.name}`} aria-pressed={saved} onClick={()=>favorite(`lumi:${p.id}`)}><Bookmark size={19} fill={saved?'currentColor':'none'}/></button></div></article>;})}</div>
    {!visible.length&&<Empty title="还没找到这位伙伴" description="试试更短的名字，或换一个属性和进化阶段。" action={<button className="button secondary" onClick={()=>setParams({})}>查看全部噜咪</button>}/>}
    {pages>1&&<nav className="catalog-pagination" aria-label="图鉴分页"><button className="button secondary" disabled={page===1} onClick={()=>update('page',String(page-1))}><ArrowLeft size={16}/>上一页</button><span>第 {page} / {pages} 页</span><button className="button secondary" disabled={page===pages} onClick={()=>update('page',String(page+1))}>下一页<ArrowRight size={16}/></button></nav>}
    <CatalogSource/>
  </section></>;
}

export function WikiLumiDetail(){
  const {id}=useParams(),prefix=useLocation().pathname.startsWith('/local/')?'/local':'';
  const p=pets.find(p=>p.id===id),{posts,compose,favorite,state}=useCamp();
  if(!p)return <><Breadcrumb label="噜咪资料"/><Empty title="暂未找到这位伙伴" description="返回图鉴查看已收录的伙伴。" action={<Link className="button secondary" to="/lumis">返回噜咪资料</Link>}/></>;
  const saved=state.favorites.includes(`lumi:${p.id}`),related=posts.filter(post=>post.pet===p.id||post.body.includes(p.name));
  const stats=[['攻击',p.stats?.attack],['防御',p.stats?.defense],['生命',p.stats?.health],['工作',p.stats?.work]] as const;
  return <><Breadcrumb label="噜咪资料"/>
    {p.retired&&<p className="wiki-missing-note">原站当前图鉴已移除此条，以下保留上次同步资料，方便查看已有收藏和讨论。</p>}
    <section className="surface pet-detail"><div className="pet-detail-art" style={{background:p.color}}><PetArt id={p.id} eager wiki/></div><div className="pet-detail-copy"><div className="tags">{p.attributes.map(a=><Tag key={a}>{a}属性</Tag>)}{p.interests.map(t=><Tag key={t}>{t}</Tag>)}</div><h1>{p.name}</h1><p className="detail-lead">{p.description}</p><p className="wiki-job">工种：{p.jobs?.join('、')||'原站未提供'}</p>
      <dl className="wiki-stats">{stats.map(([label,value])=><div key={label}><dt>{label}</dt><dd>{value??'未提供'}</dd></div>)}</dl>
      <div className="button-row"><button className="button primary" onClick={()=>favorite(`lumi:${p.id}`)}><Bookmark size={17} fill={saved?'currentColor':'none'}/>{saved?'已收藏伙伴':'收藏这位伙伴'}</button><button className="button secondary" onClick={()=>compose({type:'question',pet:p.id,title:`${p.name}的培养，想听听大家的想法`})}><MessageCircle size={17}/>发起讨论</button></div>
      <a className="text-link source-link" href={p.sourceUrl} target="_blank" rel="noreferrer">查看 BWIKI 原始资料<ExternalLink size={14}/></a><p className="fine-print">原站更新：{p.sourceUpdatedAt?stamp(p.sourceUpdatedAt):'未标注'}。{!p.portrait?'原站暂无详情立绘，当前使用同一伙伴的图鉴图片。':''}</p>
    </div></section>
    <section className="surface wiki-section"><h2>属性关系</h2><dl className="wiki-matchups">{([['我克制',p.matchups?.strongAgainst],['抵抗我',p.matchups?.resistedBy],['克制我',p.matchups?.weakAgainst],['我抵抗',p.matchups?.resists]] as const).filter(([,value])=>value).map(([label,value])=><div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl></section>
    {!!p.evolutions?.length&&<section className="surface wiki-section"><h2>进化链</h2><ol className="wiki-evolutions">{p.evolutions.map((e,index)=><li key={e.image.file}><figure><img src={e.image.path} alt={`${p.name}进化链第${index+1}张原图`} loading="lazy" decoding="async"/><figcaption>形态 {index+1}</figcaption></figure>{index<p.evolutions!.length-1&&<span className="wiki-evolution-step">{e.nextLevel!==null&&<span>{e.nextLevel}级</span>}<ArrowRight size={20}/></span>}</li>)}</ol></section>}
    <section className="surface wiki-section"><h2>特性与技能</h2>{p.skills?.some(s=>/\{\d+\}/.test(s.description))&&<p className="fine-print">部分技能参数仍为原站占位符，尚未公布的数值不作推算。</p>}{!p.skills?.length?<p className="detail-lead">原站尚未提供技能资料。</p>:['特性','固有技能','可替换技能'].map(category=>{const skills=p.skills!.filter(s=>s.category===category);return !!skills.length&&<div className="wiki-skill-group" key={category}><h3>{category}</h3><ul>{skills.map((skill,index)=><li key={`${skill.name}-${index}`} className={skill.image?'has-icon':''}>{skill.image&&<img className="wiki-skill-icon" src={skill.image.path} alt={`${skill.name}招式图标`} loading="lazy" decoding="async"/>}<div className="wiki-skill-body"><div className="wiki-skill-title"><h4>{skill.name}</h4>{skill.attribute&&<span>{skill.attribute}</span>}<span>{skill.energy!==null&&skill.energy!==''?`能量 ${skill.energy}`:''}</span><span>{skill.power!==null&&skill.power!==''?`威力 ${skill.power}`:''}</span></div><p>{skill.description||'原站暂未填写描述。'}</p></div></li>)}</ul></div>;})}<CatalogSource/></section>
    <div className="community-grid detail-grid"><section className="feed-panel"><div className="section-top section-padding"><h2>关于{p.name}，大家在聊</h2></div>{related.length?related.map(post=><PostCard key={post.id} post={post} hrefPrefix={prefix}/>):<Empty title="留下第一篇伙伴笔记" description={`分享你和${p.name}的故事，或发起一个养成问题。`} action={<button className="button primary" onClick={()=>compose({pet:p.id})}>分享新发现</button>}/>}</section><Sidebar/></div>
  </>;
}
