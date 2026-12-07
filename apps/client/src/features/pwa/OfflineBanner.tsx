import {useEffect, useState} from 'react';
import {applyServiceWorkerUpdate, onServiceWorkerUpdate} from './register-sw';

export function OfflineBanner() {
  const [offline, setOffline] = useState(() => typeof navigator !== 'undefined' && navigator.onLine === false);
  const [updateReady, setUpdateReady] = useState(false);

  useEffect(() => {
    const onOffline = () => setOffline(true);
    const onOnline = () => setOffline(false);
    window.addEventListener('offline', onOffline);
    window.addEventListener('online', onOnline);
    const stop = onServiceWorkerUpdate(() => setUpdateReady(true));
    return () => {
      window.removeEventListener('offline', onOffline);
      window.removeEventListener('online', onOnline);
      stop();
    };
  }, []);

  if (!offline && !updateReady) return null;
  return <>
    {offline && (
      <div className="storage-warning" role="status" aria-live="polite">
        当前处于离线状态，已编辑的本机草稿会保存在当前设备，恢复网络后可继续提交。
      </div>
    )}
    {updateReady && (
      <div className="storage-warning" role="status" aria-live="polite">
        <span>发现新版本应用资源，刷新后生效。</span>{' '}
        <button type="button" className="text-button" onClick={() => applyServiceWorkerUpdate()}>立即刷新</button>
      </div>
    )}
  </>;
}
