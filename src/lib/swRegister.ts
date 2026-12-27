const SW_UPDATE_THROTTLE_MS = 30_000;

function promoteWaitingWorker(worker: ServiceWorker | null): void {
  if (!worker) return;
  try {
    worker.postMessage({ type: 'SKIP_WAITING' });
  } catch {
    // Ignore transient postMessage failures during worker shutdown.
  }
}

export function installServiceWorkerUpdates(): void {
  if (typeof window === 'undefined' || !('serviceWorker' in navigator)) return;
  if (!import.meta.env.PROD) return;

  let lastUpdateCheckMs = 0;

  const triggerUpdate = (registration: ServiceWorkerRegistration, force = false) => {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
    const now = Date.now();
    if (!force && now - lastUpdateCheckMs < SW_UPDATE_THROTTLE_MS) return;
    lastUpdateCheckMs = now;
    registration.update().catch(() => {
      // Ignore offline/transient SW update fetch errors.
    });
    if (registration.waiting) {
      promoteWaitingWorker(registration.waiting);
    }
  };

  window.addEventListener('load', () => {
    navigator.serviceWorker
      .register('/sw.js', { scope: '/', updateViaCache: 'none' })
      .then((registration) => {
        if (registration.waiting) {
          promoteWaitingWorker(registration.waiting);
        }

        registration.addEventListener('updatefound', () => {
          const installing = registration.installing;
          if (!installing) return;
          installing.addEventListener('statechange', () => {
            if (installing.state === 'installed' && navigator.serviceWorker.controller) {
              promoteWaitingWorker(registration.waiting || installing);
            }
          });
        });

        triggerUpdate(registration, true);

        const onWake = () => {
          if (document.visibilityState === 'visible') {
            triggerUpdate(registration);
          }
        };

        document.addEventListener('visibilitychange', onWake);
        window.addEventListener('pageshow', (event) => {
          if ((event as PageTransitionEvent).persisted) {
            triggerUpdate(registration, true);
          } else {
            onWake();
          }
        });
        window.addEventListener('focus', onWake);
        window.addEventListener('online', () => triggerUpdate(registration, true));
      })
      .catch((err) => {
        console.warn('[SW] Registration failed:', err);
      });
  });
}
