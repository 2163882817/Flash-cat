import { useCallback, useEffect, useRef, useState } from 'react';
import type { ChangeEvent, FormEvent } from 'react';
import { ImagePlus, Pencil, Save, X } from 'lucide-react';
import { pets, postTypes } from '../../data';
import type { CampState, PetId, Post, PostType } from '../../data';
import type { ComposerOptions } from '../../context';
import type { DemoCampAdapter } from '../../adapters/demo-camp';
import type { DemoDraft as Draft } from '../../lib/demo-draft';
import { validatePost } from '../../lib/camp';
import { Modal } from '../../components';
import {hasDraftContent} from '../../adapters/account-camp';

export interface DemoPostPublished {
  state: CampState;
  postId: string;
  draftCleared: boolean;
}

interface ComposerProps {
  onQuestion?:()=>void;
  options: ComposerOptions;
  state: CampState;
  persistence: DemoCampAdapter;
  prepareImage: (file: File) => Promise<string>;
  onClose: () => void;
  onDraftSaved: () => void;
  onPublished: (result: DemoPostPublished) => void;
}

export function Composer({ options, onClose, state, persistence, prepareImage, onDraftSaved, onPublished,onQuestion }: ComposerProps) {
  const [restoredDraft] = useState(() => persistence.loadDraft(options));
  const [draft, setDraft] = useState(restoredDraft.value);
  const [error, setError] = useState(restoredDraft.ok ? '' : '设备草稿暂时无法读取，未修改时不会覆盖原草稿。你仍可继续编辑。');
  const [uploading, setUploading] = useState(false);
  const published = useRef(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const latest=useRef(draft);latest.current=draft;
  const [importing,setImporting]=useState(false);
  useEffect(()=>{
    const flush=()=>{if(!published.current&&(restoredDraft.ok||latest.current!==restoredDraft.value))persistence.saveDraft(latest.current);};
    const unsubscribe=persistence.onDeactivate?.(flush);window.addEventListener('pagehide',flush);
    return()=>{unsubscribe?.();window.removeEventListener('pagehide',flush);flush();};
  },[persistence,restoredDraft]);
  const save = useCallback(() => {
    if (published.current) return true;
    if (!restoredDraft.ok && draft === restoredDraft.value) return false;
    const result = persistence.saveDraft(draft);
    if (!result.ok) setError('草稿暂时无法保存到浏览器，请保留当前窗口或减少配图。');
    return result.ok;
  }, [draft, persistence, restoredDraft]);
  useEffect(() => { const timer = setTimeout(save, 400); return () => clearTimeout(timer); }, [save]);
  const close = () => { if ((!restoredDraft.ok && draft === restoredDraft.value) || save()) onClose(); };
  const update = <K extends keyof Draft>(key: K, value: Draft[K]) => setDraft(d => ({ ...d, [key]: value }));
  async function upload(e: ChangeEvent<HTMLInputElement>) {
    const files = [...(e.target.files ?? [])];
    e.target.value = '';
    if (files.length + draft.images.length > 3) { setError('每篇分享最多添加 3 张图片'); return; }
    setUploading(true); setError('');
    try { const images = await Promise.all(files.map(prepareImage)); if(persistence.isActive?.()===false)return;setDraft(d => ({ ...d, images: [...d.images, ...images].slice(0, 3) })); }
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
    if (!persistence.saveState(nextState).ok) { setError('浏览器空间不足或无法保存，请减少配图后重试。正文仍保留在这里。'); return; }
    published.current = true;
    const cleared = persistence.clearDraft();
    onPublished({ state: nextState, postId: post.id, draftCleared: cleared.ok });
  }
  return <Modal title="分享一个新发现" onClose={close} className="composer-modal"><form className="composer-form" onSubmit={publish}>{onQuestion&&<div className="draft-import"><p>五类分享可提交到社区，经审核后公开。当前支持一张配图。</p><button type="button" className="button secondary" onClick={()=>{if(save())onQuestion();}}>前往社区创作</button></div>}{persistence.mode==='account-local'&&<p className="fine-print">草稿仅保存在本机，按当前账号保留；分享与互动记录在退出时清理。</p>}{persistence.hasGuestDraft?.()&&<div className="draft-import">{importing?<><p>将游客草稿复制到当前账号？原游客草稿会保留，已有账号草稿不会被覆盖。</p><div className="button-row"><button type="button" className="button secondary small" onClick={()=>setImporting(false)}>暂不导入</button><button type="button" className="button primary small" onClick={()=>{if(hasDraftContent(latest.current)){setError('当前草稿已有内容，未导入游客草稿。');setImporting(false);return;}const result=persistence.importGuestDraft?.();if(result?.ok){setDraft(result.value);setError('');}else setError('无法导入：账号草稿已有内容或浏览器无法保存，原草稿未改变。');setImporting(false);}}>确认导入</button></div></>:<button type="button" className="button secondary small" disabled={hasDraftContent(draft)} onClick={()=>setImporting(true)}>导入游客草稿</button>}</div>}<div className="compose-types" aria-label="选择分享类型">{Object.entries(postTypes).map(([id, title]) => <button type="button" key={id} aria-pressed={draft.type === id} className={draft.type === id ? 'selected' : ''} onClick={() => update('type', id as PostType)}>{title}</button>)}</div><label className="field-label" htmlFor="post-title">给分享起个标题<span>{draft.title.length}/60</span></label><input id="post-title" className="text-input" value={draft.title} onChange={e => update('title', e.target.value)} maxLength={60} minLength={2} placeholder="今天想和大家聊点什么？" required /><label className="field-label" htmlFor="post-body">写下你的发现</label><textarea id="post-body" className="compose-body" value={draft.body} onChange={e => update('body', e.target.value)} minLength={10} maxLength={10000} rows={7} placeholder="分享培养思路、伙伴故事或家园日常。提问时，也可以说明玩法、版本和已有伙伴。" required /><div className="compose-counter">{draft.body.length}/10,000</div><div className="compose-fields"><label>关联伙伴<select value={draft.pet} onChange={e => update('pet', e.target.value as PetId)}>{pets.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label><label>标签<input value={draft.tags} maxLength={80} onChange={e => update('tags', e.target.value)} placeholder="例如：新手，养成" /></label></div><div className="upload-row"><button type="button" className="button secondary small" disabled={uploading || draft.images.length >= 3} onClick={() => fileInput.current?.click()}><ImagePlus size={17} />{uploading ? '正在整理图片…' : `添加图片 ${draft.images.length}/3`}</button><span className="fine-print">JPG、PNG、WebP · 每张不超过 10 MB</span><input ref={fileInput} className="sr-only" type="file" accept="image/jpeg,image/png,image/webp" multiple onChange={upload} aria-label="选择帖子配图" /></div>{draft.images.length > 0 && <div className="upload-previews">{draft.images.map((src, i) => <div key={src}><img src={src} alt={`配图${i + 1}`} /><button type="button" className="icon-button" aria-label={`移除配图${i + 1}`} onClick={() => update('images', draft.images.filter((_, index) => i !== index))}><X size={15} /></button></div>)}</div>}{error && <p className="form-error" role="alert">{error}</p>}<div className="compose-footer"><span className="fine-print">内容仅保存在当前设备</span><div><button type="button" className="button secondary" onClick={() => { if (save()) onDraftSaved(); }}><Save size={16} />存草稿</button><button className="button primary" disabled={uploading}><Pencil size={16} />发布分享</button></div></div></form></Modal>;
}

