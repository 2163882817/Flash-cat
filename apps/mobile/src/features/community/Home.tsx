import { ArrowRight, ChevronDown, Pencil, SlidersHorizontal } from 'lucide-react';
import { Link, useSearchParams } from 'react-router-dom';
import { asset, postTypes } from '../../data';
import type { FeedTab } from '../../data';
import { Empty, PetArt } from '../../components';
import { useCamp } from '../../context';
import { searchPosts } from '../../lib/camp';
import { Sidebar } from './CommunitySidebar';
import { PostCard } from './PostCard';
import {PublicFeed} from './PublicFeed';

export function Home() {
  const {compose}=useCamp();
  return <>
    <section className="home-hero" aria-labelledby="welcome-title"><div className="hero-art"><img src={asset('hero')} alt="闪耀吧！噜咪官网冒险原画，冒险家与噜咪伙伴一同出发" fetchPriority="high" /></div><div className="hero-welcome"><div><h1 id="welcome-title"><span className="hero-greeting">和噜咪一起，<br /></span>把冒险聊成日常。</h1><p>查图鉴 · 交流配队 · 晒家园</p></div><button className="button primary hero-publish" onClick={()=>compose()}><Pencil size={18}/><span className="desktop-publish-label">分享新发现</span><span className="mobile-publish-label">发布</span></button></div></section>
    <nav className="mobile-quick-links" aria-label="探索营地"><Link to="/lumis"><span>查噜咪</span><PetArt id="jelly"/></Link><Link to="/lineups"><span>看阵容</span><PetArt id="shark"/></Link><Link to="/recruitments"><span>找搭子</span><PetArt id="capy"/></Link></nav>
    <div className="community-grid"><PublicFeed/><aside className="community-sidebar live-home-links" aria-label="营地快捷入口"><h2>先去哪里逛逛？</h2><Link className="quick-card quick-lumis" to="/lumis"><div><h3>噜咪资料</h3><p>属性与获取方式</p></div><PetArt id="jelly"/><ArrowRight className="quick-arrow" size={19}/></Link><Link className="quick-card quick-lineups" to="/lineups"><div><h3>阵容交流</h3><p>思路与替代方案</p></div><PetArt id="shark"/><ArrowRight className="quick-arrow" size={19}/></Link><Link className="quick-card" to="/recruitments"><div><h3>搭子招募</h3><p>找伙伴一起玩</p></div><PetArt id="capy"/><ArrowRight className="quick-arrow" size={19}/></Link><Link to="/create">分享你的冒险发现<ArrowRight size={16}/></Link><Link to="/about">营地公约与说明</Link><Link to="/local/community">查看本机社区演示</Link></aside></div>
  </>;
}

export function DemoHome() {
  const { posts, state, compose } = useCamp();
  const [params, setParams] = useSearchParams();
  const requestedTab = params.get('tab');
  const tab: FeedTab = requestedTab === 'latest' || requestedTab === 'following' ? requestedTab : 'recommended';
  const requestedType = params.get('type');
  const type = requestedType && requestedType in postTypes ? requestedType : 'all';
  let visible = searchPosts(posts, '', type);
  if (tab === 'following') visible = visible.filter(p => state.following.includes(p.authorId));
  if (tab === 'latest') visible = [...visible].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const change = (key: string, value: string) => setParams(p => { p.set(key, value); return p; }, { replace: true });
  return <>
    <section className="home-hero" aria-labelledby="welcome-title"><div className="hero-art"><img src={asset('hero')} alt="闪耀吧！噜咪官网冒险原画，冒险家与噜咪伙伴一同出发" fetchPriority="high" /></div><div className="hero-welcome"><div><h1 id="welcome-title"><span className="hero-greeting">和噜咪一起，<br /></span>把冒险聊成日常。</h1><p>查图鉴 · 交流配队 · 晒家园</p></div><button className="button primary hero-publish" onClick={() => compose()}><Pencil size={18} /><span className="desktop-publish-label">分享新发现</span><span className="mobile-publish-label">发布</span></button></div></section>
    <nav className="mobile-quick-links" aria-label="探索营地"><Link to="/lumis"><span>查噜咪</span><PetArt id="jelly" /></Link><Link to="/lineups"><span>看阵容</span><PetArt id="shark" /></Link><Link to="/local/recruitments"><span>找搭子</span><PetArt id="capy" /></Link></nav>
    <div className="public-questions-entry"><Link className="button secondary" to="/questions">浏览公开分享<ArrowRight size={16}/></Link></div>
    <div className="community-grid"><section className="feed-panel" aria-label="社区讨论"><div className="feed-toolbar"><div className="tabs" role="tablist" aria-label="内容排序">{([['recommended', '推荐'], ['latest', '最新'], ['following', '关注']] as const).map(([id, label]) => <button key={id} id={`tab-${id}`} role="tab" aria-selected={tab === id} className={tab === id ? 'active' : ''} onClick={() => change('tab', id)}>{label}</button>)}</div><label className="select-pill"><SlidersHorizontal size={14} /><select aria-label="筛选帖子类型" value={type} onChange={e => change('type', e.target.value)}><option value="all">全部玩法</option>{Object.entries(postTypes).map(([id, text]) => <option key={id} value={id}>{text}</option>)}</select><ChevronDown size={12} /></label></div>
      <p className="fine-print">本机演示：这里的内容与互动只保存在当前浏览器。<Link to="/">浏览真实公开分享</Link></p><div role="tabpanel" aria-labelledby={`tab-${tab}`} className="feed-content">{visible.length ? visible.map(post => <PostCard key={post.id} post={post} hrefPrefix="/local" />) : <Empty title={tab === 'following' ? '先认识几位营地朋友吧' : '这里还没有新发现'} description={tab === 'following' ? '关注喜欢的作者，新的分享就会出现在这里。' : '换一个分类看看，或留下你的第一篇分享。'} action={<button className="button secondary" onClick={() => { setParams({}); }}>逛逛推荐<ArrowRight size={16} /></button>} />}</div>
      {visible.length > 0 && <div className="feed-end"><button onClick={() => compose()}>也来聊聊<ArrowRight size={14} /></button></div>}
    </section><Sidebar /></div>
  </>;
}

