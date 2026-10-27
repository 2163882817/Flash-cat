import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ChangeEvent, FormEvent } from 'react';
import { Bell, BookOpen, Check, Compass, House, ImagePlus, MessageCircle, Pencil, Save, UserRound, Users, X } from 'lucide-react';
import { Link, NavLink, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { asset, initialState, pets, postTypes, recruitments } from './data';
import type { CampState, PetId, Post, PostType } from './data';
import { CampContext, useCamp } from './context';
import type { ComposerOptions } from './context';
import { Avatar, Modal, PetArt, SearchForm } from './components';
import { About, Discover, Events, Home, LineupDetail, LineupList, LumiDetail, LumiList, Messages, NotFound, PostDetail, Profile, RecruitmentDetail, RecruitmentList, SearchPage } from './pages';
import { allPosts, applyToTeam, decodeState, DRAFT_KEY, knownPets, STORAGE_KEY, toggleId, validatePost } from './lib/camp';

interface Draft { type: PostType; title: string; body: string; pet: PetId; tags: string; images: string[]; }
function readDraft(options: ComposerOptions): Draft {
  let draft: Partial<Draft> = {};
  try {
    const saved = JSON.parse(localStorage.getItem(DRAFT_KEY) ?? 'null');
    if (saved && typeof saved === 'object') draft = saved;
  } catch { /* An unavailable or invalid draft must never block writing. */ }
  return {
    type: options.type ?? (draft.type && draft.type in postTypes ? draft.type : 'chat'),
    title: options.title ?? (typeof draft.title === 'string' ? draft.title.slice(0, 60) : ''),
    body: typeof draft.body === 'string' ? draft.body.slice(0, 10000) : '',
    pet: options.pet ?? (knownPets.includes(draft.pet!) ? draft.pet! : 'leaf'),
    tags: typeof draft.tags === 'string' ? draft.tags.slice(0, 80) : '',
    images: Array.isArray(draft.images) ? draft.images.filter((x): x is string => typeof x === 'string' && /^data:image\/(jpeg|png|webp);base64,/.test(x)).slice(0, 3) : [],
  };
}

async function readImage(file: File): Promise<string> {
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) throw new Error('请选择 JPG、PNG 或 WebP 图片');
  if (file.size > 10 * 1024 * 1024) throw new Error('每张图片不能超过 10 MB');
  const bitmap = await createImageBitmap(file);
  try {
    if (bitmap.width * bitmap.height > 40_000_000) throw new Error('图片像素过大，请选择较小的图片');
    const ratio = Math.min(1, 1280 / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(bitmap.width * ratio)); canvas.height = Math.max(1, Math.round(bitmap.height * ratio));
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('当前浏览器暂时无法处理图片');
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const result = canvas.toDataURL('image/webp', 0.8);
    if (result.length > 900_000) throw new Error('图片压缩后仍过大，请换一张较小的图片');
    return result;
  } finally { bitmap.close(); }
}

function Composer({ options, onClose }: { options: ComposerOptions; onClose: () => void }) {
  const { state, setState, notify } = useCamp();
  const navigate = useNavigate();
  const [draft, setDraft] = useState(() => readDraft(options));
  const [error, setError] = useState('');
  const [uploading, setUploading] = useState(false);
  const published = useRef(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const save = useCallback(() => {
    if (published.current) return true;
    try { localStorage.setItem(DRAFT_KEY, JSON.stringify(draft)); return true; }
    catch { setError('草稿暂时无法保存到浏览器，请保留当前窗口或减少配图。'); return false; }
  }, [draft]);
  useEffect(() => { const timer = window.setTimeout(save, 400); return () => clearTimeout(timer); }, [save]);
  const close = () => { if (save()) onClose(); };
  const update = <K extends keyof Draft>(key: K, value: Draft[K]) => setDraft(d => ({ ...d, [key]: value }));
  async function upload(e: ChangeEvent<HTMLInputElement>) {
    const files = [...(e.target.files ?? [])];
    e.target.value = '';
    if (files.length + draft.images.length > 3) { setError('每篇分享最多添加 3 张图片'); return; }
    setUploading(true); setError('');
    try { const images = await Promise.all(files.map(readImage)); setDraft(d => ({ ...d, images: [...d.images, ...images].slice(0, 3) })); }
    catch (error) { setError(error instanceof Error ? error.message : '图片处理失败，请换一张试试'); }
    finally { setUploading(false); }
  }
  function publish(e: FormEvent) {
    e.preventDefault();
    const validation = validatePost(draft.title, draft.body);
    if (validation) { setError(validation); return; }
    if (state.posts.length >= 100) { setError('当前设备最多保存 100 篇分享，请先备份已有内容。'); return; }
    const post: Post = { id: crypto.randomUUID(), title: draft.title.trim(), body: draft.body.trim(), type: draft.type, pet: draft.pet, author: state.nickname, authorId: 'me', tags: draft.tags.split(/[,，]/).map(t => t.trim()).filter(Boolean).slice(0, 5), createdAt: new Date().toISOString(), likes: 0, images: draft.images };
    const nextState: CampState = { ...state, posts: [post, ...state.posts], notifications: [{ id: `post:${post.id}`, title: '新的冒险记录已保存', body: `「${post.title}」已保存在当前设备。`, href: `/posts/${post.id}`, createdAt: post.createdAt, read: false }, ...state.notifications] };
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(nextState)); }
    catch { setError('浏览器空间不足或无法保存，请减少配图后重试。正文仍保留在这里。'); return; }
    setState(nextState);
    published.current = true;
    try { localStorage.removeItem(DRAFT_KEY); } catch { /* The created record remains in memory. */ }
    onClose(); navigate(`/posts/${post.id}`); notify('分享已保存到当前设备的营地');
  }
  return <Modal title="分享一个新发现" onClose={close} className="composer-modal"><form className="composer-form" onSubmit={publish}><div className="compose-types" aria-label="选择分享类型">{Object.entries(postTypes).map(([id, title]) => <button type="button" key={id} aria-pressed={draft.type === id} className={draft.type === id ? 'selected' : ''} onClick={() => update('type', id as PostType)}>{title}</button>)}</div><label className="field-label" htmlFor="post-title">给分享起个标题<span>{draft.title.length}/60</span></label><input id="post-title" className="text-input" value={draft.title} onChange={e => update('title', e.target.value)} maxLength={60} minLength={2} placeholder="今天想和大家聊点什么？" required /><label className="field-label" htmlFor="post-body">写下你的发现</label><textarea id="post-body" className="compose-body" value={draft.body} onChange={e => update('body', e.target.value)} minLength={10} maxLength={10000} rows={7} placeholder="分享培养思路、伙伴故事或家园日常。提问时，也可以说明玩法、版本和已有伙伴。" required /><div className="compose-counter">{draft.body.length}/10,000</div><div className="compose-fields"><label>关联伙伴<select value={draft.pet} onChange={e => update('pet', e.target.value as PetId)}>{pets.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label><label>标签<input value={draft.tags} maxLength={80} onChange={e => update('tags', e.target.value)} placeholder="例如：新手，养成" /></label></div><div className="upload-row"><button type="button" className="button secondary small" disabled={uploading || draft.images.length >= 3} onClick={() => fileInput.current?.click()}><ImagePlus size={17} />{uploading ? '正在整理图片…' : `添加图片 ${draft.images.length}/3`}</button><span className="fine-print">JPG、PNG、WebP · 每张不超过 10 MB</span><input ref={fileInput} className="sr-only" type="file" accept="image/jpeg,image/png,image/webp" multiple onChange={upload} aria-label="选择帖子配图" /></div>{draft.images.length > 0 && <div className="upload-previews">{draft.images.map((src, i) => <div key={src}><img src={src} alt={`配图${i + 1}`} /><button type="button" className="icon-button" aria-label={`移除配图${i + 1}`} onClick={() => update('images', draft.images.filter((_, index) => i !== index))}><X size={15} /></button></div>)}</div>}{error && <p className="form-error" role="alert">{error}</p>}<div className="compose-footer"><span className="fine-print">内容仅保存在当前设备</span><div><button type="button" className="button secondary" onClick={() => { if (save()) { notify('草稿已保存在当前设备'); onClose(); } }}><Save size={16} />存草稿</button><button className="button primary" disabled={uploading}><Pencil size={16} />发布分享</button></div></div></form></Modal>;
}

function ApplyModal({ id, onClose }: { id: string; onClose: () => void }) {
  const { state, setState, notify } = useCamp();
  const navigate = useNavigate();
  const team = recruitments.find(t => t.id === id)!;
  const existing = state.applications.find(a => a.teamId === id);
  const [note, setNote] = useState(existing?.note ?? '');
  const [error, setError] = useState('');
  return <Modal title={existing ? '我的报名意向' : '认识新的冒险搭子'} onClose={onClose}><div className="apply-intro"><Avatar pet={team.pet} /><div><h3>{team.title}</h3><p>{team.region} · {team.time}</p></div></div><form className="apply-form" onSubmit={e => { e.preventDefault(); const result = applyToTeam(state, team, note); if (result.error) { setError(result.error); return; } setState(result.state); onClose(); navigate(`/recruitments/${id}`); notify('报名意向已保存在当前设备'); }}><label className="field-label" htmlFor="application-note">和搭子打个招呼<span>{note.length}/300</span></label><textarea id="application-note" value={note} readOnly={!!existing} onChange={e => setNote(e.target.value)} placeholder="说说你的游戏平台、区服和想一起做的事。请勿填写密码或手机号。" rows={5} maxLength={300} required /><p className="local-explanation">当前报名仅保存在此浏览器，不会发送给招募者，也不会占用实际游戏名额。</p>{error && <p role="alert" className="form-error">{error}</p>}<div className="modal-actions">{existing ? <><button type="button" className="button secondary" onClick={() => { setState(s => ({ ...s, applications: s.applications.filter(a => a.teamId !== id) })); onClose(); notify('已撤回本地报名意向'); }}>撤回意向</button><button type="button" className="button primary" onClick={() => { onClose(); navigate(`/recruitments/${id}`); }}>查看招募</button></> : <><button type="button" className="button secondary" onClick={onClose}>再想想</button><button className="button primary" disabled={!note.trim()}><Users size={17} />保存报名意向</button></>}</div></form></Modal>;
}

function ProfileEditor({ onClose }: { onClose: () => void }) {
  const { state, setState, notify } = useCamp();
  const [name, setName] = useState(state.nickname);
  const [pet, setPet] = useState<PetId>(state.avatar);
  const [error, setError] = useState('');
  return <Modal title="布置我的个人营地" onClose={onClose}><form className="profile-form" onSubmit={e => { e.preventDefault(); if (name.trim().length < 2 || name.trim().length > 20) { setError('昵称需要 2—20 字'); return; } setState(s => ({ ...s, nickname: name.trim(), avatar: pet })); onClose(); notify('个人资料已保存'); }}><label className="field-label" htmlFor="nickname">营地昵称</label><input id="nickname" className="text-input" value={name} onChange={e => setName(e.target.value)} minLength={2} maxLength={20} required /><label className="field-label">选择一位头像伙伴</label><div className="avatar-choices">{pets.map(p => <button key={p.id} type="button" className={pet === p.id ? 'selected' : ''} aria-pressed={pet === p.id} aria-label={`选择${p.name}头像`} onClick={() => setPet(p.id)}><PetArt id={p.id} />{pet === p.id && <Check size={16} />}</button>)}</div>{error && <p className="form-error" role="alert">{error}</p>}<p className="fine-print">资料仅保存在当前设备，不会绑定游戏账号。</p><div className="modal-actions"><button type="button" className="button secondary" onClick={onClose}>取消</button><button className="button primary">保存资料</button></div></form></Modal>;
}

function Navigation() {
  const { state, compose } = useCamp();
  const location = useLocation();
  const unread = state.notifications.some(n => !n.read);
  return <><header className="site-header"><div className="header-inner"><Link to="/" className="brand" aria-label="噜咪营地首页"><img src={asset('logo')} alt="闪耀吧！噜咪" /><span><strong>噜咪营地</strong><small>玩家社区</small></span></Link><nav className="desktop-nav" aria-label="主导航">{[['/', '社区'], ['/lumis', '噜咪资料'], ['/lineups', '阵容'], ['/recruitments', '招募'], ['/events', '活动']].map(([path, label]) => <NavLink to={path} end={path === '/'} key={path}>{label}</NavLink>)}</nav><SearchForm className="header-search" /><button className="button primary header-publish" onClick={() => compose()}><Pencil size={17} />发布</button><Link to="/messages" className="icon-button notification-button" aria-label={unread ? '消息，有未读消息' : '消息'}><Bell size={21} />{unread && <span className="notification-indicator" />}</Link><Link to="/me" className="header-avatar" aria-label="我的营地"><Avatar pet={state.avatar} /></Link></div></header><div className="mobile-search-wrap"><SearchForm /></div><nav className="bottom-nav" aria-label="手机导航">{[
    { to: '/', label: '首页', icon: House }, { to: '/lumis', label: '资料', icon: BookOpen }, { to: '/discover', label: '发现', icon: Compass }, { to: '/messages', label: '消息', icon: MessageCircle }, { to: '/me', label: '我的', icon: UserRound },
  ].map(item => { const active = item.to === '/' ? location.pathname === '/' : location.pathname.startsWith(item.to); return <Link to={item.to} key={item.to} aria-current={active ? 'page' : undefined} className={active ? 'active' : ''}><item.icon size={23} strokeWidth={1.6} /><span>{item.label}</span>{item.to === '/messages' && unread && <i />}</Link>; })}</nav></>;
}

function ScrollManager() {
  const { pathname, hash } = useLocation();
  useEffect(() => { if (hash) { requestAnimationFrame(() => document.getElementById(hash.slice(1))?.scrollIntoView({ behavior: 'smooth', block: 'start' })); } else window.scrollTo({ top: 0, behavior: 'instant' }); }, [pathname, hash]);
  return null;
}

export function App() {
  const [state, setState] = useState<CampState>(() => { try { return decodeState(localStorage.getItem(STORAGE_KEY)); } catch { return initialState(); } });
  const [storageError, setStorageError] = useState(false);
  const [composer, setComposer] = useState<ComposerOptions | null>(null);
  const [application, setApplication] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [toast, setToast] = useState('');
  const { pathname } = useLocation();
  useEffect(() => { try { localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); setStorageError(false); } catch { setStorageError(true); } }, [state]);
  useEffect(() => { if (toast) { const timer = setTimeout(() => setToast(''), 3400); return () => clearTimeout(timer); } }, [toast]);
  useEffect(() => { document.title = `${pathname === '/' ? '把冒险聊成日常' : pathname.startsWith('/lumis') ? '噜咪资料' : pathname.startsWith('/lineups') ? '阵容交流' : pathname.startsWith('/recruitments') ? '找个冒险搭子' : pathname === '/messages' ? '营地消息' : pathname === '/me' ? '我的营地' : '玩家的冒险日常'} · 噜咪营地`; }, [pathname]);
  const notify = useCallback((message: string) => setToast(message), []);
  const posts = useMemo(() => allPosts(state), [state]);
  const value = useMemo(() => ({ state, setState, posts, notify,
    compose: (options: ComposerOptions = {}) => setComposer(options), apply: (id: string) => setApplication(id), editProfile: () => setEditing(true),
    favorite: (key: string) => setState(s => ({ ...s, favorites: toggleId(s.favorites, key) })),
    like: (id: string) => setState(s => ({ ...s, liked: toggleId(s.liked, id) })),
    follow: (id: string) => setState(s => ({ ...s, following: toggleId(s.following, id) })),
  }), [state, posts, notify]);
  return <CampContext.Provider value={value}><a href="#main-content" className="skip-link">跳到主要内容</a><ScrollManager /><Navigation />{storageError && <div className="storage-warning" role="alert">浏览器暂时无法保存记录。当前内容仍可使用，关闭页面后可能丢失。</div>}<main id="main-content" className={`main-container ${pathname === '/' ? 'home-main' : ''}`}><Routes><Route path="/" element={<Home />} /><Route path="/lumis" element={<LumiList />} /><Route path="/lumis/:id" element={<LumiDetail />} /><Route path="/lineups" element={<LineupList />} /><Route path="/lineups/:id" element={<LineupDetail />} /><Route path="/recruitments" element={<RecruitmentList />} /><Route path="/recruitments/:id" element={<RecruitmentDetail />} /><Route path="/posts/:id" element={<PostDetail />} /><Route path="/search" element={<SearchPage />} /><Route path="/discover" element={<Discover />} /><Route path="/messages" element={<Messages />} /><Route path="/me" element={<Profile />} /><Route path="/events" element={<Events />} /><Route path="/about" element={<About />} /><Route path="*" element={<NotFound />} /></Routes></main><footer className="site-footer"><div><strong>噜咪营地</strong></div><p>当前为本地体验，发布与报名意向仅保存在此浏览器。</p><Link to="/about">营地公约与说明</Link></footer>{composer && <Composer options={composer} onClose={() => setComposer(null)} />}{application && <ApplyModal id={application} onClose={() => setApplication(null)} />}{editing && <ProfileEditor onClose={() => setEditing(false)} />}{toast && <div className="toast" role="status"><Check size={17} />{toast}</div>}</CampContext.Provider>;
}
