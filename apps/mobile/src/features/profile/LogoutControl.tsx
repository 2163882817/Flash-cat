import {useEffect, useRef, useState} from 'react';
import {LogOut} from 'lucide-react';
import {Modal} from '../../components';
import {useAccount} from '../auth/AccountContext';

export function LogoutControl() {
 const {logout} = useAccount();
 const [open, setOpen] = useState(false);
 const [busy, setBusy] = useState(false);
 const [error, setError] = useState('');
 const submitting = useRef(false);
 const mounted = useRef(false);
 const trigger = useRef<HTMLButtonElement>(null);
 const wasOpen = useRef(false);

 useEffect(() => {
  mounted.current = true;
  return () => { mounted.current = false; };
 }, []);

 useEffect(() => {
  if (wasOpen.current && !open) trigger.current?.focus();
  wasOpen.current = open;
 }, [open]);

 function close() {
  if (!submitting.current) setOpen(false);
 }

 async function confirmLogout() {
  if (submitting.current) return;
  submitting.current = true;
  setBusy(true);
  setError('');
  try {
   await logout();
   if (mounted.current) setOpen(false);
  } catch {
   if (mounted.current) setError('暂时无法确认退出，请检查网络后重试。');
  } finally {
   submitting.current = false;
   if (mounted.current) setBusy(false);
  }
 }

 return <>
  <button ref={trigger} type="button" className="button secondary" onClick={() => { setError(''); setOpen(true); }}>
   <LogOut size={16}/>退出账号
  </button>
  {open && <Modal title="确认退出账号？" onClose={close} className="logout-modal">
   <div className="logout-body">
   <p className="logout-explanation">退出后，需要重新登录才能使用发布、收藏和消息等账号功能。</p>
   {error && <p className="form-error" role="alert">{error}</p>}
   <div className="modal-actions">
    <button type="button" className="button logout-cancel" disabled={busy} onClick={close} autoFocus>取消</button>
    <button type="button" className="button primary" disabled={busy} onClick={() => void confirmLogout()}>
     {busy ? '正在退出…' : '确认退出'}
    </button>
   </div>
   </div>
  </Modal>}
 </>;
}
