import { useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { ArrowLeft, ArrowRight, Bell, BookOpen, Bookmark, Check, CheckCheck, ChevronDown, Compass, ExternalLink, House, MapPin, MessageCircle, Pencil, Search, ShieldCheck, SlidersHorizontal, Sparkles, Users } from 'lucide-react';
import { asset, lineups, petById, pets, postTypes, recruitments, seedComments } from './data';
import type { FeedTab } from './data';
import { useCamp } from './context';
import { Avatar, Breadcrumb, Empty, PageHeading, PetArt, PostActions, PostCard, SearchForm, Tag } from './components';
import { dateLabel, recruitmentStatus, searchPosts } from './lib/camp';

export function Sidebar() {
  const { state, apply } = useCamp();
  const applied = state.applications.some(a => a.teamId === 'garden-visit');
  return <aside className="community-sidebar" aria-label="营地快捷入口">
    <h2 className="sidebar-heading">先去哪里逛逛？</h2>
    <Link className="quick-card quick-lumis" to="/lumis"><div><h3>噜咪资料</h3><p>属性与获取方式</p></div><PetArt id="jelly" /><ArrowRight className="quick-arrow" size={19} /></Link>
    <Link className="quick-card quick-lineups" to="/lineups"><div><h3>阵容交流</h3><p>思路与替代方案</p></div><PetArt id="shark" /><ArrowRight className="quick-arrow" size={19} /></Link>
    <section className="recruitment-widget"><div className="section-top"><h2>一起玩</h2><Tag>招募</Tag></div><Link to="/recruitments/garden-visit" className="widget-host"><Avatar pet="capy" /><div><h3>家园互访，来串门呀</h3><p>同好交流 · 轻松参与</p></div></Link><p className="widget-description">看看大家怎样安排噜咪的小家。</p><button className="button primary full-width" onClick={() => apply('garden-visit')}>{applied ? <><Check size={17} />已保存报名意向</> : <>查看招募<ArrowRight size={17} /></>}</button></section>
    <Link to="/about" className="camp-rules"><ShieldCheck size={19} /><div><strong>营地公约</strong><p>友善交流，尊重每一种玩法。</p></div></Link>
  </aside>;
}

export function Home() {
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
    <nav className="mobile-quick-links" aria-label="探索营地"><Link to="/lumis"><span>查噜咪</span><PetArt id="jelly" /></Link><Link to="/lineups"><span>看阵容</span><PetArt id="shark" /></Link><Link to="/recruitments"><span>找搭子</span><PetArt id="capy" /></Link></nav>
    <div className="community-grid"><section className="feed-panel" aria-label="社区讨论"><div className="feed-toolbar"><div className="tabs" role="tablist" aria-label="内容排序">{([['recommended', '推荐'], ['latest', '最新'], ['following', '关注']] as const).map(([id, label]) => <button key={id} id={`tab-${id}`} role="tab" aria-selected={tab === id} className={tab === id ? 'active' : ''} onClick={() => change('tab', id)}>{label}</button>)}</div><label className="select-pill"><SlidersHorizontal size={14} /><select aria-label="筛选帖子类型" value={type} onChange={e => change('type', e.target.value)}><option value="all">全部玩法</option>{Object.entries(postTypes).map(([id, text]) => <option key={id} value={id}>{text}</option>)}</select><ChevronDown size={12} /></label></div>
      <div role="tabpanel" aria-labelledby={`tab-${tab}`} className="feed-content">{visible.length ? visible.map(post => <PostCard key={post.id} post={post} />) : <Empty title={tab === 'following' ? '先认识几位营地朋友吧' : '这里还没有新发现'} description={tab === 'following' ? '关注喜欢的作者，新的分享就会出现在这里。' : '换一个分类看看，或留下你的第一篇分享。'} action={<button className="button secondary" onClick={() => { setParams({}); }}>逛逛推荐<ArrowRight size={16} /></button>} />}</div>
      {visible.length > 0 && <div className="feed-end"><button onClick={() => compose()}>也来聊聊<ArrowRight size={14} /></button></div>}
    </section><Sidebar /></div>
  </>;
}

export function LumiList() {
  const [q, setQ] = useState('');
  const [attribute, setAttribute] = useState('全部');
  const { favorite, state } = useCamp();
  const visible = pets.filter(p => (attribute === '全部' || p.attribute === attribute) && `${p.name}${p.interests.join('')}`.includes(q.trim()));
  return <><PageHeading title="今天，认识哪只噜咪？" description="从喜欢的伙伴出发，找到资料、经验和同好。" /><section className="surface catalog"><div className="catalog-toolbar"><label className="inline-search"><Search size={18} /><input value={q} onChange={e => setQ(e.target.value)} placeholder="输入噜咪的名字" aria-label="查找噜咪" /></label><div className="filter-chips" aria-label="属性筛选">{['全部', '火', '草', '水', '普', '其他'].map(t => <button key={t} className={attribute === t ? 'selected' : ''} aria-pressed={attribute === t} onClick={() => setAttribute(t)}>{t}</button>)}</div></div><div className="pet-grid">{visible.map(p => <article key={p.id} className="pet-card"><Link to={`/lumis/${p.id}`} className="pet-card-art" style={{ background: p.color }}><PetArt id={p.id} /><span className="pet-attribute">{p.attribute === '其他' ? '休闲伙伴' : `${p.attribute}属性`}</span></Link><div className="pet-card-label"><Link to={`/lumis/${p.id}`}><h2>{p.name}</h2><p>{p.interests.join(' · ')}</p></Link><button className={`icon-button ${state.favorites.includes(`lumi:${p.id}`) ? 'is-selected' : ''}`} aria-label={`${state.favorites.includes(`lumi:${p.id}`) ? '取消收藏' : '收藏'}${p.name}`} aria-pressed={state.favorites.includes(`lumi:${p.id}`)} onClick={() => favorite(`lumi:${p.id}`)}><Bookmark size={19} fill={state.favorites.includes(`lumi:${p.id}`) ? 'currentColor' : 'none'} /></button></div></article>)}</div>{!visible.length && <Empty title="还没找到这位伙伴" description="试试更短的名字，或换一个属性筛选。" action={<button className="button secondary" onClick={() => { setQ(''); setAttribute('全部'); }}>查看全部噜咪</button>} />}<p className="catalog-note">先收录这些熟悉的伙伴，更多资料会慢慢补齐。游戏数据请以对应版本与来源说明为准。</p></section></>;
}

export function LumiDetail() {
  const { id } = useParams();
  const p = pets.find(p => p.id === id);
  const { posts, compose, favorite, state } = useCamp();
  if (!p) return <NotFound />;
  const related = posts.filter(post => post.pet === p.id || post.body.includes(p.name));
  const saved = state.favorites.includes(`lumi:${p.id}`);
  return <><Breadcrumb label="噜咪资料" /><section className="surface pet-detail"><div className="pet-detail-art" style={{ background: p.color }}><PetArt id={p.id} eager /></div><div className="pet-detail-copy"><Tag>{p.attribute === '其他' ? '休闲伙伴' : `${p.attribute}属性`}</Tag><h1>{p.name}</h1><p className="detail-lead">{p.description}</p><div className="tags">{p.interests.map(t => <Tag key={t}>{t}</Tag>)}</div><div className="button-row"><button className="button primary" onClick={() => favorite(`lumi:${p.id}`)}><Bookmark size={17} fill={saved ? 'currentColor' : 'none'} />{saved ? '已收藏伙伴' : '收藏这位伙伴'}</button><button className="button secondary" onClick={() => compose({ type: 'question', pet: p.id, title: `${p.name}的培养，想听听大家的想法` })}><MessageCircle size={17} />发起讨论</button></div><a className="text-link source-link" href={p.source} target="_blank" rel="noreferrer">查看游戏资料来源<ExternalLink size={14} /></a><p className="fine-print">原图来自游戏官网或 BWIKI。这里不提供未经核实的强度、概率与数值结论。</p></div></section><div className="community-grid detail-grid"><section className="feed-panel"><div className="section-top section-padding"><h2>关于{p.name}，大家在聊</h2></div>{related.length ? related.map(post => <PostCard key={post.id} post={post} />) : <Empty title="留下第一篇伙伴笔记" description={`分享你和${p.name}的故事，或发起一个养成问题。`} action={<button className="button primary" onClick={() => compose({ pet: p.id })}>分享新发现</button>} />}</section><Sidebar /></div></>;
}

export function LineupList() {
  const [category, setCategory] = useState('全部');
  const { state, favorite, compose } = useCamp();
  return <><PageHeading title="好阵容，从交换思路开始" description="把玩法和培养条件一起写下来，让每一份经验更有帮助。" action={<button className="button primary" onClick={() => compose({ type: 'guide' })}><Pencil size={17} />分享配队心得</button>} /><div className="filter-chips standalone-filters">{['全部', '新手开荒', '日常推图', '休闲收集'].map(t => <button key={t} className={category === t ? 'selected' : ''} onClick={() => setCategory(t)}>{t}</button>)}</div><div className="lineup-grid">{lineups.filter(l => category === '全部' || category === l.category).map(l => <article className="surface lineup-card" key={l.id}><div className="section-top"><Tag>{l.category}</Tag><button className={`icon-button ${state.favorites.includes(`lineup:${l.id}`) ? 'is-selected' : ''}`} aria-label={`收藏${l.title}`} aria-pressed={state.favorites.includes(`lineup:${l.id}`)} onClick={() => favorite(`lineup:${l.id}`)}><Bookmark size={19} fill={state.favorites.includes(`lineup:${l.id}`) ? 'currentColor' : 'none'} /></button></div><Link to={`/lineups/${l.id}`} className="lineup-art">{l.pets.map(id => <PetArt key={id} id={id} />)}</Link><Link to={`/lineups/${l.id}`}><h2>{l.title}</h2></Link><p>{l.description}</p><div className="tags">{l.tags.map(t => <span className="plain-tag" key={t}>{t}</span>)}</div><Link className="card-link" to={`/lineups/${l.id}`}>看看配队思路<ArrowRight size={17} /></Link></article>)}</div><p className="page-footnote">这里分享的是核心伙伴与配队思路，不代表固定游戏槽位或通关保证。</p></>;
}

export function LineupDetail() {
  const { id } = useParams();
  const l = lineups.find(l => l.id === id);
  const { state, favorite, compose } = useCamp();
  if (!l) return <NotFound />;
  const saved = state.favorites.includes(`lineup:${l.id}`);
  return <><Breadcrumb label="阵容交流" /><article className="surface article-panel lineup-detail"><Tag>{l.category}</Tag><h1>{l.title}</h1><p className="article-byline">{l.author} · 核心伙伴记录</p><div className="lineup-detail-art">{l.pets.map(id => <Link key={id} to={`/lumis/${id}`}><PetArt id={id} eager /><span>{petById(id).name}</span></Link>)}</div><h2>为什么把它们放在一起</h2><p>{l.description}</p><h2>适用条件与说明</h2><p>{l.conditions}</p><div className="button-row"><button className="button primary" onClick={() => favorite(`lineup:${l.id}`)}><Bookmark size={17} fill={saved ? 'currentColor' : 'none'} />{saved ? '已收藏思路' : '收藏配队思路'}</button><button className="button secondary" onClick={() => compose({ type: 'question', pet: l.pets[0], title: `关于「${l.title}」，想请教一下` })}><MessageCircle size={17} />我也来聊聊</button></div><Link className="text-link" to="/lineups"><ArrowLeft size={16} />返回阵容交流</Link></article></>;
}

export function RecruitmentList() {
  const [category, setCategory] = useState('全部');
  const [onlyOpen, setOnlyOpen] = useState(false);
  const { state, apply } = useCamp();
  const visible = recruitments.filter(t => (category === '全部' || t.category === category) && (!onlyOpen || recruitmentStatus(t) === 'open'));
  return <><PageHeading title="找一个同频的冒险搭子" description="家园串门、交流养成，或者只是一起慢慢玩。" /><div className="recruitment-filters"><div className="filter-chips">{['全部', '家园互访', '新手搭子', '收集同好'].map(t => <button className={category === t ? 'selected' : ''} key={t} onClick={() => setCategory(t)}>{t}</button>)}</div><label className="checkbox-label"><input type="checkbox" checked={onlyOpen} onChange={e => setOnlyOpen(e.target.checked)} />只看有名额</label></div><div className="recruitment-list">{visible.map(t => { const status = recruitmentStatus(t); const applied = state.applications.some(a => a.teamId === t.id); return <article className="surface recruitment-card" key={t.id}><div className="recruitment-pet" style={{ background: petById(t.pet).color }}><PetArt id={t.pet} /></div><div className="recruitment-copy"><div className="tags"><Tag>{t.category}</Tag><span className={`status-label ${status}`}>{status === 'open' ? '招募中' : status === 'full' ? '暂时满员' : '已结束'}</span></div><Link to={`/recruitments/${t.id}`}><h2>{t.title}</h2></Link><p>{t.description}</p><div className="recruitment-meta"><span><MapPin size={14} />{t.region}</span><span>{t.time}</span><span><Users size={15} />{t.joined}/{t.capacity} 位伙伴</span></div></div><div className="recruitment-action"><button className={`button ${applied ? 'secondary' : 'primary'}`} disabled={status !== 'open' && !applied} onClick={() => apply(t.id)}>{applied ? <><Check size={16} />已申请</> : status === 'open' ? '申请加入' : status === 'full' ? '暂时满员' : '已结束'}</button><Link to={`/recruitments/${t.id}`} className="text-link">了解更多<ArrowRight size={14} /></Link></div></article>; })}</div>{!visible.length && <Empty title="暂时没有合适的招募" description="换一个条件看看，或稍后再来营地逛逛。" action={<button className="button secondary" onClick={() => { setCategory('全部'); setOnlyOpen(false); }}>重置筛选</button>} />}</>;
}

export function RecruitmentDetail() {
  const { id } = useParams();
  const t = recruitments.find(t => t.id === id);
  const { state, setState, apply, notify } = useCamp();
  if (!t) return <NotFound />;
  const application = state.applications.find(a => a.teamId === t.id);
  return <><Breadcrumb label="搭子招募" /><section className="surface team-detail"><div className="team-detail-art" style={{ background: petById(t.pet).color }}><PetArt id={t.pet} eager /></div><div><Tag>{t.category}</Tag><h1>{t.title}</h1><p className="detail-lead">{t.description}</p><div className="detail-facts"><div><span>发起人</span><strong>{t.host}</strong></div><div><span>平台与区服</span><strong>{t.region}</strong></div><div><span>活跃时间</span><strong>{t.time}</strong></div><div><span>本次人数</span><strong>{t.joined}/{t.capacity} 位伙伴</strong></div></div>{application ? <div className="application-saved"><h3><CheckCheck size={19} />报名意向已保存</h3><p>{application.note}</p><p className="fine-print">报名说明仅保存在当前设备，尚未发送给其他玩家。</p><button className="text-button" onClick={() => { setState(s => ({ ...s, applications: s.applications.filter(a => a.teamId !== t.id) })); notify('已撤回本地报名意向'); }}>撤回报名意向</button></div> : <button className="button primary" disabled={recruitmentStatus(t) !== 'open'} onClick={() => apply(t.id)}><Users size={17} />{recruitmentStatus(t) === 'open' ? '申请加入' : '这条招募暂时不能报名'}</button>}</div></section></>;
}

export function PostDetail() {
  const { id } = useParams();
  const { posts, state, setState, favorite, follow, notify, compose } = useCamp();
  const post = posts.find(p => p.id === id);
  const [reply, setReply] = useState('');
  if (!post) return <NotFound />;
  const comments = [...seedComments, ...state.comments].filter(c => c.postId === id);
  return <><Breadcrumb label={postTypes[post.type]} /><div className="community-grid detail-grid"><article className="surface article-panel"><div className="tags"><Tag>{postTypes[post.type]}</Tag>{post.tags.map(t => <span key={t} className="plain-tag">{t}</span>)}</div><h1>{post.title}</h1><div className="post-author"><Avatar pet={post.pet} /><div><span className="author-name">{post.author}</span><span className="post-date">{dateLabel(post.createdAt)} · {post.version ?? '玩家分享'}</span></div>{post.authorId !== 'me' && <button className="button small secondary" onClick={() => follow(post.authorId)}>{state.following.includes(post.authorId) ? '已关注' : '+ 关注作者'}</button>}</div><div className="article-body">{post.body.split(/\n\s*\n/).map((paragraph, i) => <p key={i}>{paragraph}</p>)}{post.images?.length ? <div className="article-images">{post.images.map((src, i) => <img key={i} src={src} alt={`${post.title}的第${i + 1}张配图`} />)}</div> : <Link className={`article-pet pet-${post.pet}`} to={`/lumis/${post.pet}`}><PetArt id={post.pet} /><span>认识{petById(post.pet).name}<ArrowRight size={16} /></span></Link>}</div><PostActions post={post} /><section className="comments" id="comments"><div className="section-top"><h2>一起聊聊 <span className="muted-count">{comments.length}</span></h2><MessageCircle size={20} /></div><form onSubmit={e => { e.preventDefault(); if (!reply.trim() || reply.trim().length > 2000) return; const comment = { id: crypto.randomUUID(), postId: post.id, author: state.nickname, body: reply.trim(), createdAt: new Date().toISOString() }; setState(s => ({ ...s, comments: [...s.comments, comment] })); setReply(''); notify('评论已保存在当前设备'); }}><label className="sr-only" htmlFor="comment-body">说说你的想法</label><textarea id="comment-body" value={reply} onChange={e => setReply(e.target.value)} maxLength={2000} placeholder="说说你的想法，也请友善对待每一种玩法。" rows={3} required /><div className="comment-submit"><span>{reply.length}/2000</span><button className="button primary small" disabled={!reply.trim()}>发布评论<ArrowRight size={15} /></button></div></form>{comments.map(comment => <div className="comment" key={comment.id}><Avatar pet={comment.author === state.nickname ? state.avatar : 'jelly'} /><div><strong>{comment.author}</strong><span>{dateLabel(comment.createdAt)}</span><p>{comment.body}</p></div></div>)}{!comments.length && <p className="comments-empty">还没有留言，来分享第一个想法吧。</p>}</section><div className="related-actions"><button className="text-link" onClick={() => favorite(`post:${post.id}`)}><Bookmark size={16} />收藏起来慢慢看</button><button className="text-link" onClick={() => compose({ type: 'question', pet: post.pet })}>还有问题？发起提问<ArrowRight size={15} /></button></div></article><Sidebar /></div></>;
}

export function SearchPage() {
  const [params] = useSearchParams();
  const q = params.get('q')?.trim() ?? '';
  const { posts } = useCamp();
  const found = searchPosts(posts, q);
  const foundPets = q ? pets.filter(p => `${p.name}${p.interests.join(' ')}`.includes(q)) : [];
  const keywords = q.toLocaleLowerCase().split(/\s+/).filter(Boolean);
  const matches = (text: string) => keywords.length > 0 && keywords.every(word => text.toLocaleLowerCase().includes(word));
  const foundTeams = recruitments.filter(t => matches(`${t.title} ${t.category} ${t.description} ${t.region}`));
  const foundLineups = lineups.filter(l => matches(`${l.title} ${l.category} ${l.description}`));
  const related = <>{foundTeams.length > 0 && <section className="surface search-related"><h2>搭子招募</h2>{foundTeams.map(t => <Link className="saved-lineup" key={t.id} to={`/recruitments/${t.id}`}><Avatar pet={t.pet} /><div><h3>{t.title}</h3><p>{t.category} · {t.region}</p></div><ArrowRight size={17} /></Link>)}</section>}{foundLineups.length > 0 && <section className="surface search-related"><h2>阵容交流</h2>{foundLineups.map(l => <Link className="saved-lineup" key={l.id} to={`/lineups/${l.id}`}><Compass size={22} /><div><h3>{l.title}</h3><p>{l.category}</p></div><ArrowRight size={17} /></Link>)}</section>}</>;
  return <><PageHeading title={q ? `寻找「${q}」` : '想在营地找点什么？'} description="噜咪、攻略、伙伴故事，都可以从这里开始。" /><SearchForm className="page-search" initial={q} />{related}<div className="search-suggestions"><span>也可以搜：</span>{['小火喵', '家园', '阵容', '猫鲨'].map(t => <Link to={`/search?q=${encodeURIComponent(t)}`} key={t}>{t}</Link>)}</div>{foundPets.length > 0 && <section className="surface search-pets"><h2>噜咪资料</h2><div>{foundPets.map(p => <Link key={p.id} to={`/lumis/${p.id}`}><PetArt id={p.id} /><span>{p.name}<ArrowRight size={15} /></span></Link>)}</div></section>}<section className="feed-panel search-results"><div className="section-top section-padding"><h2>{q ? '相关讨论' : '营地里的新发现'}</h2><span className="fine-print">{found.length} 篇分享</span></div>{found.length ? found.map(p => <PostCard key={p.id} post={p} />) : <Empty title="暂时没有找到相关内容" description="试试更短的关键词，或者把问题带到营地问问大家。" action={<Link className="button secondary" to="/lumis">先逛逛噜咪资料<BookOpen size={16} /></Link>} />}</section></>;
}

export function Discover() {
  const { compose } = useCamp();
  return <><PageHeading title="今天，想去哪儿逛逛？" description="找到喜欢的伙伴，也找到喜欢同样事物的人。" /><div className="discover-grid">{[
    { title: '噜咪资料', text: '认识熟悉的伙伴，收藏下一次想了解的噜咪。', href: '/lumis', pet: 'jelly' as const, icon: BookOpen },
    { title: '阵容交流', text: '从已有伙伴出发，交换自己的培养与配队思路。', href: '/lineups', pet: 'shark' as const, icon: Compass },
    { title: '搭子招募', text: '家园互访、一起闲聊，找一个同频的冒险搭子。', href: '/recruitments', pet: 'capy' as const, icon: Users },
    { title: '家园灵感', text: '收藏那些让人想多待一会儿的小小角落。', href: '/?type=home', pet: 'leaf' as const, icon: House },
  ].map(item => <Link className="surface discover-card" to={item.href} key={item.href}><item.icon size={25} /><h2>{item.title}</h2><p>{item.text}</p><PetArt id={item.pet} /><span className="text-link">去逛逛<ArrowRight size={17} /></span></Link>)}</div><section className="surface prompt-strip"><div><h2>有新的发现，或者一个小问题？</h2><p>你的日常，也许正是另一位玩家需要的灵感。</p></div><button className="button primary" onClick={() => compose()}><Pencil size={17} />分享新发现</button></section></>;
}

export function Messages() {
  const { state, setState } = useCamp();
  const [unreadOnly, setUnreadOnly] = useState(false);
  const visible = state.notifications.filter(n => !unreadOnly || !n.read);
  return <><PageHeading title="营地消息" description="把值得回应的事，放在这里。" action={<button className="button secondary" disabled={state.notifications.every(n => n.read)} onClick={() => setState(s => ({ ...s, notifications: s.notifications.map(n => ({ ...n, read: true })) }))}><CheckCheck size={17} />全部已读</button>} /><div className="filter-chips standalone-filters"><button className={!unreadOnly ? 'selected' : ''} onClick={() => setUnreadOnly(false)}>全部消息</button><button className={unreadOnly ? 'selected' : ''} onClick={() => setUnreadOnly(true)}>未读</button></div><section className="surface notification-list">{visible.length ? visible.map(n => <Link to={n.href} key={n.id} className={`notification ${n.read ? '' : 'unread'}`} onClick={() => setState(s => ({ ...s, notifications: s.notifications.map(item => item.id === n.id ? { ...item, read: true } : item) }))}><span className="notification-icon"><Bell size={22} /></span><div><h2>{n.title}{!n.read && <span className="unread-dot" aria-label="未读" />}</h2><p>{n.body}</p><span className="fine-print">{dateLabel(n.createdAt)}</span></div><ArrowRight size={18} /></Link>) : <Empty title="消息都看完啦" description="慢慢逛，新的相遇会来到这里。" action={<Link to="/" className="button secondary">回营地看看</Link>} />}</section></>;
}

export function Profile() {
  const { state, posts, editProfile, compose } = useCamp();
  const [params, setParams] = useSearchParams();
  const requestedTab = params.get('tab');
  const tab = requestedTab === 'saved' || requestedTab === 'applications' ? requestedTab : 'posts';
  const savedPosts = posts.filter(p => state.favorites.includes(`post:${p.id}`));
  const own = posts.filter(p => p.authorId === 'me');
  const savedPets = pets.filter(p => state.favorites.includes(`lumi:${p.id}`));
  const savedLineups = lineups.filter(l => state.favorites.includes(`lineup:${l.id}`));
  return <><section className="surface profile-header"><Avatar pet={state.avatar} /><div><h1>{state.nickname}</h1><p>收藏喜欢的伙伴，记录自己的冒险。</p><span className="fine-print">当前设备上的个人营地</span></div><button className="button secondary" onClick={editProfile}><Pencil size={16} />编辑资料</button></section><section className="surface profile-content"><div className="tabs profile-tabs">{[['posts', `我的分享 ${own.length}`], ['saved', `我的收藏 ${state.favorites.length}`], ['applications', `报名意向 ${state.applications.length}`]].map(([id, text]) => <button key={id} className={tab === id ? 'active' : ''} onClick={() => setParams({ tab: id }, { replace: true })}>{text}</button>)}</div>{tab === 'posts' && (own.length ? own.map(p => <PostCard key={p.id} post={p} />) : <Empty title="你的冒险，值得被记录" description="一份心得、一位伙伴、一个小小的家园角落，都可以是第一篇分享。" action={<button className="button primary" onClick={() => compose()}>写下第一篇分享<Pencil size={16} /></button>} />)}{tab === 'saved' && <>{savedPets.length > 0 && <div className="saved-pets">{savedPets.map(p => <Link to={`/lumis/${p.id}`} key={p.id}><PetArt id={p.id} /><strong>{p.name}</strong></Link>)}</div>}{savedLineups.map(l => <Link to={`/lineups/${l.id}`} key={l.id} className="saved-lineup"><Compass size={22} /><div><h3>{l.title}</h3><p>{l.category}</p></div><ArrowRight size={17} /></Link>)}{savedPosts.map(p => <PostCard key={p.id} post={p} />)}{!savedPosts.length && !savedPets.length && !savedLineups.length && <Empty title="把喜欢的内容留在这里" description="遇到有用的攻略或喜欢的伙伴，点一下收藏，下次就能轻松找到。" action={<Link className="button secondary" to="/lumis">去认识噜咪<BookOpen size={16} /></Link>} />}</>}{tab === 'applications' && (state.applications.length ? state.applications.map(a => { const t = recruitments.find(t => t.id === a.teamId); return t ? <Link key={a.teamId} to={`/recruitments/${t.id}`} className="saved-lineup"><Avatar pet={t.pet} /><div><h3>{t.title}</h3><p>已保存报名意向 · {dateLabel(a.createdAt)}</p></div><ArrowRight size={17} /></Link> : null; }) : <Empty title="寻找一起冒险的人" description="看看营地里的招募，也许就能遇见同频的朋友。" action={<Link className="button secondary" to="/recruitments">去找搭子<Users size={16} /></Link>} />)}</section></>;
}

export function Events() {
  const { compose } = useCamp();
  return <><PageHeading title="营地主题角" description="从一个小话题开始，分享属于你的噜咪日常。" /><div className="topic-grid"><section className="surface topic-card"><PetArt id="leaf" /><Tag>家园灵感</Tag><h2>留一个角落，给喜欢的伙伴</h2><p>无论是整齐的生产区，还是随手布置的小花园，都欢迎带到营地一起看看。</p><button className="button primary" onClick={() => compose({ type: 'home', pet: 'leaf' })}><House size={17} />分享家园日常</button></section><section className="surface topic-card"><PetArt id="fire" /><Tag>伙伴故事</Tag><h2>还记得第一只喜欢的噜咪吗？</h2><p>从第一次遇见到一路陪伴，聊聊你和那位特别伙伴的故事。</p><button className="button primary" onClick={() => compose({ type: 'pet', pet: 'fire' })}><Sparkles size={17} />写下伙伴故事</button></section></div><a href="https://game.bilibili.com/lumi/" target="_blank" rel="noreferrer" className="surface official-news"><div><h2>寻找游戏官方活动与公告？</h2><p>游戏内活动信息，请前往游戏官网核对参与条件与有效期。</p></div><span className="text-link">前往游戏官网<ExternalLink size={17} /></span></a></>;
}

export function About() {
  return <article className="surface article-panel about-page"><ShieldCheck className="about-symbol" size={35} /><h1>在营地，温柔相遇</h1><p className="detail-lead">这里是《闪耀吧！噜咪》玩家的交流空间。一起查资料、交换养成经验，也给休闲和喜欢留下位置。</p><h2>友善交流，尊重不同玩法</h2><p>表达观点时说明版本、玩法与培养条件，不以消费或进度衡量其他玩家。拒绝人身攻击、诈骗、账号交易与隐私曝光。</p><h2>记录来源，尊重原作</h2><p>页面的宠物与主视觉使用游戏官网和 BWIKI 原图，未使用 AI 重新绘制。社区为独立玩家项目，不代表游戏官方。</p><div className="about-links"><a href="https://game.bilibili.com/lumi/" target="_blank" rel="noreferrer">游戏官网<ExternalLink size={14} /></a><a href="https://wiki.biligame.com/lumi/噜咪图鉴" target="_blank" rel="noreferrer">BWIKI 噜咪图鉴<ExternalLink size={14} /></a></div><h2>关于当前体验</h2><p>当前为本地前端体验。初始内容用于展示社区场景；你发布的内容、评论、收藏和报名意向仅保存在此浏览器，不会发送给其他玩家。清除浏览器数据后这些记录也会消失。</p><p>当前未接入手机号登录、游戏账号、审核、官方数据同步和跨设备消息。报名人数是页面预置内容，本地申请不会占用实际名额。</p><Link to="/" className="button primary">回到营地<ArrowRight size={16} /></Link></article>;
}

export function NotFound() {
  return <section className="surface not-found"><Empty title="这条小路，暂时还没有足迹" description="内容可能已离开营地，回首页看看其他新发现吧。" action={<Link to="/" className="button primary"><ArrowLeft size={16} />回到营地</Link>} /></section>;
}
