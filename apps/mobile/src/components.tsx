import { useEffect, useRef } from 'react';
import type { ReactNode } from 'react';
import { ArrowRight, Search, X } from 'lucide-react';
import { Link, useNavigate } from 'react-router-dom';
import { asset, petById } from './data';
import type { PetId } from './data';

export function PetArt({ id, className = '', eager = false, thumbnail=false, wiki=false }: { id: PetId; className?: string; eager?: boolean; thumbnail?:boolean; wiki?:boolean }) {
  const pet=petById(id),src=thumbnail?(pet?.thumbnail?.path??pet?.portrait?.path):wiki?(pet?.portrait?.path??pet?.thumbnail?.path):asset(id);
  return src?<img className={`pet-art ${className}`} src={src} alt={pet?.name??'噜咪'} loading={eager ? 'eager' : 'lazy'} decoding="async" draggable={false} />:<span className="pet-art-unavailable">来源暂无图片</span>;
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
