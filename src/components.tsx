import { useEffect, useRef } from 'react';
import type { ReactNode } from 'react';
import { ArrowRight, Bookmark, Check, Heart, MessageCircle, Search, X } from 'lucide-react';
import { Link, useNavigate } from 'react-router-dom';
import { asset, petById, postTypes, seedComments } from './data';
import type { PetId, Post } from './data';
import { dateLabel } from './lib/camp';
import { useCamp } from './context';

export function PetArt({ id, className = '', eager = false }: { id: PetId; className?: string; eager?: boolean }) {
  return <img className={`pet-art ${className}`} src={asset(id)} alt={petById(id).name} loading={eager ? 'eager' : 'lazy'} draggable={false} />;
}
export function Avatar({ pet, className = '' }: { pet: PetId; className?: string }) {
  return <span className={`avatar ${className}`}><PetArt id={pet} /></span>;
}
export function Tag({ children, className = '' }: { children: ReactNode; className?: string }) {
  return <span className={`tag ${className}`}>{children}</span>;
}
export function SearchForm({ className = '', initial = '', onSearch }: { className?: string; initial?: string; onSearch?: () => void }) {
  const navigate = useNavigate();
  return <form className={`search-box ${className}`} role="search" onSubmit={e => {
    e.preventDefault();
    const q = new FormData(e.currentTarget).get('q')?.toString().trim() ?? '';
    navigate(`/search${q ? `?q=${encodeURIComponent(q)}` : ''}`);
    onSearch?.();
  }}>
    <Search size={19} aria-hidden="true" />
    <input key={initial} name="q" defaultValue={initial} placeholder="搜索噜咪、攻略和搭子" aria-label="搜索噜咪、攻略和搭子" maxLength={80} autoComplete="off" />
    <button className="search-submit" type="submit" aria-label="提交搜索"><ArrowRight size={17} /></button>
  </form>;
}
export function Empty({ title, description, action }: { title: string; description: string; action?: ReactNode }) {
  return <div className="empty-state"><PetArt id="capy" /><h3>{title}</h3><p>{description}</p>{action}</div>;
}
export function PageHeading({ title, description, action }: { title: string; description: string; action?: ReactNode }) {
  return <div className="page-heading"><div><h1>{title}</h1><p>{description}</p></div>{action}</div>;
}
export function Breadcrumb({ label }: { label: string }) {
  return <div className="breadcrumb"><Link to="/">营地首页</Link><span>/</span><span>{label}</span></div>;
}
export function Modal({ title, children, onClose, className = '' }: { title: string; children: ReactNode; onClose: () => void; className?: string }) {
  const ref = useRef<HTMLDialogElement>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => { const dialog = ref.current; dialog?.showModal(); return () => { dialog?.close(); }; }, []);
  return <dialog ref={ref} className={`modal ${className}`} aria-labelledby="dialog-title" onCancel={e => { e.preventDefault(); closeRef.current(); }} onClick={e => { if (e.target === e.currentTarget) closeRef.current(); }}>
    <header className="modal-header"><h2 id="dialog-title">{title}</h2><button type="button" className="icon-button" aria-label="关闭弹窗" onClick={onClose}><X size={22} /></button></header>
    {children}
  </dialog>;
}
export function PostActions({ post }: { post: Post }) {
  const { state, like, favorite } = useCamp();
  const comments = [...seedComments, ...state.comments].filter(c => c.postId === post.id).length;
  const liked = state.liked.includes(post.id);
  const saved = state.favorites.includes(`post:${post.id}`);
  return <div className="post-actions">
    <button className={liked ? 'is-selected' : ''} aria-pressed={liked} onClick={() => like(post.id)}><Heart size={17} fill={liked ? 'currentColor' : 'none'} /><span>{liked ? '已喜欢' : '喜欢'}</span><span className="action-count">{post.likes + Number(liked)}</span></button>
    <Link to={`/posts/${post.id}#comments`}><MessageCircle size={17} /><span>参与讨论</span>{comments > 0 && <span className="action-count">{comments}</span>}</Link>
    <button className={saved ? 'is-selected' : ''} aria-pressed={saved} onClick={() => favorite(`post:${post.id}`)}><Bookmark size={17} fill={saved ? 'currentColor' : 'none'} /><span>{saved ? '已收藏' : '收藏'}</span></button>
  </div>;
}
export function PostCard({ post }: { post: Post }) {
  const { state, follow } = useCamp();
  const own = post.authorId === 'me';
  const followed = state.following.includes(post.authorId);
  return <article className="post-card">
    <div className="post-author"><Avatar pet={post.pet} /><div><span className="author-name">{post.author}</span><span className="post-date">{dateLabel(post.createdAt)}</span></div>{!own && <button className={`follow-button ${followed ? 'is-following' : ''}`} onClick={() => follow(post.authorId)} aria-pressed={followed}>{followed ? <><Check size={13} />已关注</> : '+ 关注'}</button>}</div>
    <div className="post-card-body"><div className="post-copy"><Link to={`/posts/${post.id}`} className="post-title-link"><h2>{post.title}</h2></Link><div className="tags"><Tag>{postTypes[post.type]}</Tag>{post.tags.slice(0, 2).map(t => <span className="plain-tag" key={t}>{t}</span>)}</div><p className="post-excerpt">{post.body.split('\n')[0]}</p></div><Link to={`/posts/${post.id}`} tabIndex={-1} className={`post-thumbnail pet-${post.pet}`} aria-hidden="true">{post.images?.[0] ? <img src={post.images[0]} alt="" className="uploaded-thumb" /> : <PetArt id={post.pet} />}</Link></div>
    <PostActions post={post} />
  </article>;
}
