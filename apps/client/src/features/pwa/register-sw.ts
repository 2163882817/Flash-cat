const UPDATE_EVENT = 'lumi:sw-update-available';
let waitingWorker: ServiceWorker | null = null;

export function registerServiceWorker() {
  if (typeof window === 'undefined' || !('serviceWorker' in navigator) || !import.meta.env.PROD) return;
  window.addEventListener('load', () => {
    void navigator.serviceWorker.register('/sw.js').then(registration => {
      const announce = (worker: ServiceWorker | null) => {
        if (!worker) return;
        waitingWorker = worker;
        window.dispatchEvent(new Event(UPDATE_EVENT));
      };
      if (registration.waiting) announce(registration.waiting);
      registration.addEventListener('updatefound', () => {
        const installing = registration.installing;
        if (!installing) return;
        installing.addEventListener('statechange', () => {
          if (installing.state === 'installed' && navigator.serviceWorker.controller) {
            announce(installing);
          }
        });
      });
    }).catch(() => undefined);
  });
}

export function onServiceWorkerUpdate(callback: () => void) {
  window.addEventListener(UPDATE_EVENT, callback);
  return () => window.removeEventListener(UPDATE_EVENT, callback);
}

export function applyServiceWorkerUpdate() {
  if (waitingWorker) {
    waitingWorker.postMessage('SKIP_WAITING');
    waitingWorker = null;
  }
  window.location.reload();
}
