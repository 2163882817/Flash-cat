import {LineupBookmarksPage} from './features/lineups/LineupBookmarksPage';
import {CatalogBookmarksPage} from './features/catalog/CatalogBookmarks';
import {PublicSearchPage} from './features/search/PublicSearchPage';
import {CatalogCorrectionPage,CatalogCorrectionsPage} from './features/catalog/CatalogCorrectionPages';
import {NotificationPage} from './features/notifications/NotificationPage';
import {useNotifications} from './features/notifications/NotificationContext';
import {BookmarkPage} from './features/questions/BookmarkPage';
import {ReportCommentPage} from './features/reports/CommentReportPages';
import {FeedPositionScope} from './features/community/FeedPositionScope';
import {CloudDraftListPage} from './features/drafts/DraftPages';
import {QuestionRevisionPage} from './features/questions/QuestionRevisionPage';
import {ReportPostPage,ReportReceiptsPage} from './features/reports/ReportPages';
import {PublicQuestionListPage,PublicQuestionDetailPage} from './features/questions/PublicQuestionPages';
import {BottomNavIcon} from './BottomNavIcon';
import {MyProfilePage,PublicProfilePage} from './features/profile/ProfilePages';
import {BlockListPage} from './features/blocks/BlockListPage';
import {MyAccountAvatar} from './features/profile/ProfileAvatar';
import {AccountDeletionPage} from './features/auth/AccountDeletionPage';
import {QuestionCreatePage,QuestionListPage,QuestionDetailPage} from './features/questions/QuestionPages';
import {loginUrlFromLocation} from './features/auth/login-return';
import { EmailAuthPage, AuthPolicyPage } from './features/auth/EmailAuthPage';
import { useAccount } from './features/auth/AccountContext';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Bell, Check, Pencil, Users } from 'lucide-react';
import { Link, NavLink, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { asset, featuredPets as pets, recruitments } from './data';
import type { CampState, PetId } from './data';
import { CampContext, useCamp } from './context';
import type { ComposerOptions } from './context';
import { Avatar, Modal, PetArt, SearchForm } from './components';
import {PublicRecruitmentDetail, PublicRecruitmentList, RecruitmentCreate} from './features/recruitments/RecruitmentPages';
import {PublicEventDetailPage,PublicEventListPage} from './features/events/PublicEventPages';
import { About, Discover, EventTopics, LineupDetail, LineupList, LumiDetail, LumiList, WikiLumiList, WikiLumiDetail, Messages, NotFound, PostDetail, Profile as LocalProfile, RecruitmentDetail, RecruitmentList, SearchPage } from './pages';
import { Home, DemoHome } from './features/community/Home';
import { allPosts, applyToTeam, toggleId } from './lib/camp';
import type { DemoCampAdapter } from './adapters/demo-camp';
import { Composer } from './features/creation/Composer';
import type { DemoPostPublished } from './features/creation/Composer';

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
  const account=useAccount();
  const { state, compose } = useCamp();
  const location = useLocation();
  const unread = (useNotifications().count??0)>0;
  return <><header className="site-header"><div className="header-inner"><Link to="/" className="brand" aria-label="噜咪营地首页"><img src={asset('logo')} alt="闪耀吧！噜咪" /><span><strong>噜咪营地</strong><small>玩家社区</small></span></Link><nav className="desktop-nav" aria-label="主导航">{[['/', '社区'], ['/lumis', '噜咪资料'], ['/lineups', '阵容'], ['/recruitments', '招募'], ['/events', '活动']].map(([path, label]) => <NavLink to={path} end={path === '/'} key={path}>{label}</NavLink>)}</nav><SearchForm className="header-search" /><button className="button primary header-publish" onClick={() => compose()}><Pencil size={17} />发布</button><Link to="/messages" className="icon-button notification-button" aria-label={unread ? '消息，有未读消息' : '消息'}><Bell size={21} />{unread && <span className="notification-indicator" />}</Link><Link to={account.user?'/login':loginUrlFromLocation(location)} className="auth-entry">{account.user ? '已登录' : '邮箱登录'}</Link><Link to="/me" className="header-avatar" aria-label="我的营地">{account.user?<MyAccountAvatar compact/>:<Avatar pet={state.avatar} />}</Link></div></header><div className="mobile-search-wrap"><SearchForm /></div><nav className="bottom-nav" aria-label="手机导航">{[
    { to: '/', label: '首页', icon: 'home' as const }, { to: '/lumis', label: '资料', icon: 'catalog' as const }, { to: '/discover', label: '发现', icon: 'discover' as const }, { to: '/messages', label: '消息', icon: 'messages' as const }, { to: '/me', label: '我的', icon: 'profile' as const },
  ].map(item => { const active = item.to === '/' ? location.pathname === '/' : location.pathname === item.to || location.pathname.startsWith(item.to + '/'); return <Link to={item.to} key={item.to} aria-current={active ? 'page' : undefined} className={active ? 'active' : ''}><BottomNavIcon name={item.icon} active={active}/><span>{item.label}</span>{item.to === '/messages' && unread && <i />}</Link>; })}</nav></>;
}

function ScrollManager() {
  const { pathname, hash } = useLocation();
  useEffect(()=>{const previous=window.history.scrollRestoration;window.history.scrollRestoration='manual';return()=>{window.history.scrollRestoration=previous;};},[]);
  useEffect(() => { if(pathname==='/'||pathname==='/questions')return; if (hash) { requestAnimationFrame(() => document.getElementById(hash.slice(1))?.scrollIntoView({ behavior: 'smooth', block: 'start' })); } else window.scrollTo({ top: 0, behavior: 'instant' }); }, [pathname, hash]);
  return null;
}

function AccountRecordsPage({recruitment = false}:{recruitment?:boolean}){
  const {user}=useAccount(),location=useLocation();
  return user?(recruitment?<RecruitmentDetail/>:<LocalProfile/>):<section className="surface account-page"><h1>账号本机记录</h1><p>登录后可查看当前账号的记录。</p><Link className="button primary" to={loginUrlFromLocation(location)}>前往邮箱登录</Link></section>;
}

export function App({ persistence, prepareImage }: { persistence: DemoCampAdapter; prepareImage: (file: File) => Promise<string> }) {
  const account=useAccount(),{pathname}=useLocation();
  if(account.loading)return <main className="main-container"><p role="status">正在确认登录状态…</p></main>;
  const local=pathname.startsWith('/local/'),scoped=local?persistence:account.persistence??persistence;
  return <>{account.verificationError&&<div className="storage-warning" role="alert">暂时无法确认登录状态，账号记录已隐藏。<button className="button secondary small" onClick={account.retry}>重试</button></div>}{account.storageWarning&&<div className="storage-warning" role="alert">浏览器未能保存部分草稿或清理缓存，请检查存储空间。草稿不会转给其他账号。</div>}<CampApp key={account.generation+':'+(local?'local':scoped.scopeKey??'guest')} persistence={scoped} prepareImage={prepareImage}/></>;
}

function CampApp({ persistence, prepareImage }: { persistence: DemoCampAdapter; prepareImage: (file: File) => Promise<string> }) {
  const navigate = useNavigate();
  const [restored] = useState(() => persistence.loadState());
  const [state, setState] = useState<CampState>(restored.value);
  const [storageError, setStorageError] = useState(!restored.ok);
  const [composer, setComposer] = useState<ComposerOptions | null>(null);
  const [application, setApplication] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [toast, setToast] = useState('');
  const { pathname } = useLocation();
  useEffect(() => {
    // Do not overwrite an unreadable cache with fallback data just by mounting.
    if (!restored.ok && state === restored.value) return;
    setStorageError(!persistence.saveState(state).ok);
  }, [state, persistence, restored]);
  useEffect(() => { if (toast) { const timer = setTimeout(() => setToast(''), 3400); return () => clearTimeout(timer); } }, [toast]);
  useEffect(() => { document.title = `${pathname === '/' ? '把冒险聊成日常' : pathname.startsWith('/lumis') ? '噜咪资料' : pathname.startsWith('/lineups') ? '阵容交流' : pathname.startsWith('/recruitments') ? '找个冒险搭子' : pathname === '/messages' ? '营地消息' : pathname === '/settings/blocks' ? '拉黑名单' : pathname.startsWith('/users/') ? '玩家资料' : pathname === '/local/me' ? '本机演示记录' : pathname === '/me' ? '我的营地' : '玩家的冒险日常'} · 噜咪营地`; }, [pathname]);
  const notify = useCallback((message: string) => setToast(message), []);
  const onPublished = ({ state: nextState, postId, draftCleared }: DemoPostPublished) => {
    setState(nextState);
    setComposer(null);
    navigate(`${pathname.startsWith('/local/')?'/local':''}/posts/${postId}`);
    notify(draftCleared ? '分享已保存到当前设备的营地' : '分享已保存到当前设备，但旧草稿未能清理');
  };
  const posts = useMemo(() => allPosts(state), [state]);
  const value = useMemo(() => ({ state, setState, posts, notify, persistence,
    compose: (options: ComposerOptions = {}) => {if(pathname.startsWith('/local/'))setComposer(options);else navigate('/create');}, apply: (id: string) => setApplication(id), editProfile: () => setEditing(true),
    favorite: (key: string) => setState(s => ({ ...s, favorites: toggleId(s.favorites, key) })),
    like: (id: string) => setState(s => ({ ...s, liked: toggleId(s.liked, id) })),
    follow: (id: string) => setState(s => ({ ...s, following: toggleId(s.following, id) })),
  }), [state, posts, notify, persistence, pathname, navigate]);
  return <CampContext.Provider value={value}><FeedPositionScope><a href="#main-content" className="skip-link">跳到主要内容</a><ScrollManager /><Navigation />{storageError && <div className="storage-warning" role="alert">浏览器暂时无法保存记录。当前内容仍可使用，关闭页面后可能丢失。</div>}<main id="main-content" className={`main-container ${pathname === '/' ? 'home-main' : ''}`}><Routes><Route path="/me/comment-appeals" element={<CommentAppealsPage/>}/><Route path="/me/comments/:id/appeal" element={<CommentAppealPage/>}/><Route path="/me/lineup-bookmarks" element={<LineupBookmarksPage/>}/><Route path="/me/bookmarks" element={<BookmarkPage/>}/><Route path="/me/catalog-bookmarks" element={<CatalogBookmarksPage/>}/><Route path="/me/drafts" element={<CloudDraftListPage/>}/><Route path="/questions/:id/comments/:commentId/report" element={<ReportCommentPage/>}/><Route path="/questions/:id/report" element={<ReportPostPage/>}/><Route path="/me/reports" element={<ReportReceiptsPage/>}/><Route path="/questions" element={<PublicQuestionListPage/>}/><Route path="/questions/:id" element={<PublicQuestionDetailPage/>}/><Route path="/questions/new" element={<QuestionCreatePage/>}/><Route path="/create" element={<QuestionCreatePage/>}/><Route path="/me/posts" element={<QuestionListPage/>}/><Route path="/me/questions" element={<QuestionListPage/>}/><Route path="/me/questions/:id/edit" element={<QuestionRevisionPage/>}/><Route path="/me/questions/:id" element={<QuestionDetailPage/>}/><Route path="/settings/deletion" element={<AccountDeletionPage/>}/><Route path="/settings/blocks" element={<BlockListPage/>}/><Route path="/login" element={<EmailAuthPage />} /><Route path="/auth-policy" element={<AuthPolicyPage />} /><Route path="/" element={<Home />} /><Route path="/local/community" element={<DemoHome/>}/><Route path="/lumis" element={<LumiList />} /><Route path="/lumis/:id" element={<LumiDetail />} /><Route path="/lumis/:id/correct" element={<CatalogCorrectionPage/>}/><Route path="/me/catalog-corrections" element={<CatalogCorrectionsPage/>}/><Route path="/me/catalog-corrections/:receiptId" element={<CatalogCorrectionsPage/>}/><Route path="/lumis/:id/revisions/:publicationId" element={<LumiDetail/>}/><Route path="/lineups" element={<LineupList />} /><Route path="/lineups/:id" element={<LineupDetail />} /><Route path="/recruitments" element={<PublicRecruitmentList />} /><Route path="/recruitments/new" element={<RecruitmentCreate />} /><Route path="/recruitments/:id" element={<PublicRecruitmentDetail />} /><Route path="/posts/:id" element={<PostDetail />} /><Route path="/search" element={<PublicSearchPage />} /><Route path="/local/search" element={<SearchPage />} /><Route path="/discover" element={<Discover />} /><Route path="/messages" element={<NotificationPage />} /><Route path="/local/messages" element={<Messages />} /><Route path="/users/:userId" element={<PublicProfilePage />} /><Route path="/local/me" element={<LocalProfile />} /><Route path="/me" element={<MyProfilePage />} /><Route path="/me/records" element={<AccountRecordsPage/>}/><Route path="/me/records/recruitments/:id" element={<AccountRecordsPage recruitment/>}/><Route path="/local/posts/:id" element={<PostDetail/>}/><Route path="/local/lumis" element={<WikiLumiList/>}/><Route path="/local/lumis/:id" element={<WikiLumiDetail/>}/><Route path="/local/lineups/:id" element={<LineupDetail/>}/><Route path="/local/recruitments" element={<RecruitmentList/>}/><Route path="/local/recruitments/:id" element={<RecruitmentDetail/>}/><Route path="/events" element={<PublicEventListPage/>}/><Route path="/events/topics" element={<EventTopics/>}/><Route path="/events/:id" element={<PublicEventDetailPage/>}/><Route path="/about" element={<About />} /><Route path="*" element={<NotFound />} /></Routes></main><footer className="site-footer"><div><strong>噜咪营地</strong></div><p>分享经审核后公开；本机演示内容与报名意向仅保存在当前浏览器。</p><Link to="/about">营地公约与说明</Link></footer>{composer && <Composer options={composer} state={state} persistence={persistence} prepareImage={prepareImage} onClose={() => setComposer(null)} onDraftSaved={() => { notify('草稿已保存在当前设备'); setComposer(null); }} onPublished={onPublished} onQuestion={persistence.mode==='account-local'?()=>{setComposer(null);navigate('/create')}:undefined} />}{application && <ApplyModal id={application} onClose={() => setApplication(null)} />}{editing && <ProfileEditor onClose={() => setEditing(false)} />}{toast && <div className="toast" role="status"><Check size={17} />{toast}</div>}</FeedPositionScope></CampContext.Provider>;
}
import {CommentAppealPage,CommentAppealsPage} from './features/comments/CommentAppealPages';
