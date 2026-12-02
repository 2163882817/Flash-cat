import {useEffect, useRef, useState} from 'react';
import type {decodeAvatarImageGrant} from '@lumi/contracts';
import {ProfileAvatar} from './ProfileAvatar';
import {completeAvatarImage, grantAvatarImage, uploadAvatarImage} from './avatar-client';

type Attempt = {file: File; grant?: ReturnType<typeof decodeAvatarImageGrant>; uploaded?: boolean};
export function AvatarPicker({owner, value, disabled, onChange, onBusy, onBlocking}: {
 owner: string; value: string | null; disabled: boolean;
 onChange: (id: string | null) => void; onBusy: (busy: boolean) => void; onBlocking: (blocked: boolean) => void;
}) {
 const [busy, setBusy] = useState(false), [error, setError] = useState('');
 const [attempt, setAttempt] = useState<Attempt | null>(null);
 const mounted = useRef(false), working = useRef(false), sequence = useRef(0);
 const changed = useRef(onChange); changed.current = onChange;
 const busyChanged = useRef(onBusy); busyChanged.current = onBusy;
 const blockingChanged = useRef(onBlocking); blockingChanged.current = onBlocking;
 useEffect(() => {mounted.current = true; return () => {mounted.current = false; sequence.current++;};}, []);
 async function upload(input: Attempt) {
  if (working.current || disabled) return;
  working.current = true; const ticket = ++sequence.current;
  setBusy(true); busyChanged.current(true); blockingChanged.current(true); setError(''); setAttempt(input);
  let resolved = false;
  try {
   input.grant ??= await grantAvatarImage(input.file, owner);
   if (!mounted.current || ticket !== sequence.current) return;
   if (!input.uploaded) {await uploadAvatarImage(input.file, input.grant, owner); input.uploaded = true;}
   if (!mounted.current || ticket !== sequence.current) return;
   const result = await completeAvatarImage(input.grant.mediaId, owner);
   if (!mounted.current || ticket !== sequence.current) return;
   if (!result.technicalChecked) throw Error(result.status === 'REJECTED' ? '图片格式校验未通过，请重新选择静态 JPEG、PNG 或 WebP。' : '头像暂未处理完成，请重试。');
   changed.current(result.mediaId); setAttempt(null); resolved = true;
  } catch (failure) {
   if (mounted.current && ticket === sequence.current) setError(failure instanceof Error ? failure.message : '头像上传失败，请重试。');
  } finally {
   working.current = false;
   if (mounted.current && ticket === sequence.current) {setBusy(false); busyChanged.current(false); if (resolved) blockingChanged.current(false);}
  }
 }
 function select(file?: File) {
  if (!file) return;
  if (!['image/jpeg','image/png','image/webp'].includes(file.type) || file.size < 1 || file.size > 10 * 1024 * 1024) {
   setAttempt(null); blockingChanged.current(true); setError('请选择10 MB以内的静态 JPEG、PNG 或 WebP 图片。'); return;
  }
  void upload({file});
 }
 return <div className="profile-avatar-picker">
  <div className="profile-avatar-choice"><ProfileAvatar owner={owner} mediaId={value} privateImage/><div>
   <label className="button secondary avatar-upload">选择头像<input type="file" accept="image/jpeg,image/png,image/webp" disabled={disabled || busy} onChange={event => {select(event.target.files?.[0]); event.target.value = '';}}/></label>
   <button className="button secondary" type="button" disabled={disabled || busy || value === null} onClick={() => {setAttempt(null); setError(''); blockingChanged.current(false); changed.current(null);}}>恢复默认头像</button>
  </div></div>
  <p className="fine-print">支持10 MB以内的静态 JPEG、PNG 或 WebP，图片将居中展示。提交后由管理员审核。</p>
  {busy && <p role="status">正在上传并校验头像…</p>}
  {error && <p className="form-error" role="alert">{error}</p>}
  {(attempt || error) && !busy && <div className="button-row">{attempt && <button type="button" className="button secondary" disabled={disabled} onClick={() => void upload(attempt)}>重试头像上传</button>}<button type="button" className="button secondary" disabled={disabled} onClick={() => {setAttempt(null); setError(''); blockingChanged.current(false);}}>放弃本次上传</button></div>}
 </div>;
}
