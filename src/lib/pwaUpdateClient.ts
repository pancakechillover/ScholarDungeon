import { APP_VERSION } from '../version';
import {
  buildCacheBustedUrl,
  clearAppShellCaches,
  compareVersions,
  shouldClearCacheForUpdate,
} from './pwaUpdate';

const SW_GET_REG_TIMEOUT_MS = 3000;
const SW_UPDATE_TIMEOUT_MS = 8000;
const SW_INSTALL_TIMEOUT_MS = 10_000;
const SW_CONTROLLER_CHANGE_TIMEOUT_MS = 4000;

export interface VersionManifestReleaseItem {
  category: string;
  description: string;
}

export interface VersionManifestRelease {
  version?: string;
  date?: string;
  time?: string;
  title?: string;
  items?: VersionManifestReleaseItem[];
}

export interface VersionManifest {
  version: string;
  date?: string;
  time?: string;
  latestRelease?: VersionManifestRelease;
}

export type VersionCheckResult =
  | { status: 'available'; manifest: VersionManifest }
  | { status: 'up-to-date'; manifest: VersionManifest }
  | { status: 'error' };

function withTimeout<T>(promise: Promise<T>, ms: number, fallback: T): Promise<T> {
  return new Promise<T>((resolve) => {
    let settled = false;
    const timer = window.setTimeout(() => {
      if (!settled) {
        settled = true;
        resolve(fallback);
      }
    }, ms);
    promise
      .then((value) => {
        if (!settled) {
          settled = true;
          window.clearTimeout(timer);
          resolve(value);
        }
      })
      .catch(() => {
        if (!settled) {
          settled = true;
          window.clearTimeout(timer);
          resolve(fallback);
        }
      });
  });
}

function waitForControllerChange(ms: number): Promise<void> {
  return new Promise<void>((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      resolve();
    };
    const timer = window.setTimeout(finish, ms);
    navigator.serviceWorker.addEventListener('controllerchange', finish, { once: true });
  });
}

function waitForInstalledOrActivated(
  worker: ServiceWorker,
  ms: number
): Promise<ServiceWorker['state'] | 'timeout'> {
  if (worker.state === 'installed' || worker.state === 'activated' || worker.state === 'redundant') {
    return Promise.resolve(worker.state);
  }
  return new Promise((resolve) => {
    let settled = false;
    const finish = (state: ServiceWorker['state'] | 'timeout') => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      worker.removeEventListener('statechange', onStateChange);
      resolve(state);
    };
    const onStateChange = () => {
      if (worker.state === 'installed' || worker.state === 'activated' || worker.state === 'redundant') {
        finish(worker.state);
      }
    };
    const timer = window.setTimeout(() => finish('timeout'), ms);
    worker.addEventListener('statechange', onStateChange);
  });
}

export async function fetchLatestVersionManifest(): Promise<VersionCheckResult> {
  try {
    const res = await fetch('/version.json?t=' + Date.now(), {
      cache: 'no-store',
      headers: { 'Cache-Control': 'no-cache' },
    });
    if (!res.ok) return { status: 'error' };
    const data = (await res.json()) as VersionManifest;
    if (!data?.version) return { status: 'error' };
    if (compareVersions(data.version, APP_VERSION) > 0) {
      return { status: 'available', manifest: data };
    }
    return { status: 'up-to-date', manifest: data };
  } catch {
    return { status: 'error' };
  }
}

export function triggerServiceWorkerPrefetch(): void {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;
  navigator.serviceWorker
    .getRegistration()
    .then((reg) => reg?.update())
    .catch(() => {});
}

export async function applyAppUpdate(
  onStatus?: (message: string) => void,
  onFallbackReset?: () => void
): Promise<void> {
  onStatus?.('Applying update...');
  await new Promise<void>((resolve) => window.requestAnimationFrame(() => resolve()));

  let controllerChanged = false;
  let onControllerChange: (() => void) | null = null;
  const isOnline = typeof navigator === 'undefined' ? true : navigator.onLine !== false;

  const navigateCacheBusted = () => {
    try {
      window.location.replace(buildCacheBustedUrl(window.location.href));
    } catch {
      onFallbackReset?.();
    }
  };

  try {
    if ('serviceWorker' in navigator) {
      onControllerChange = () => {
        controllerChanged = true;
      };
      navigator.serviceWorker.addEventListener('controllerchange', onControllerChange, { once: true });

      const reg = await withTimeout(navigator.serviceWorker.getRegistration(), SW_GET_REG_TIMEOUT_MS, undefined);
      if (reg) {
        onStatus?.('Checking latest...');
        await withTimeout(reg.update(), SW_UPDATE_TIMEOUT_MS, undefined);

        if (!controllerChanged && reg.waiting) {
          onStatus?.('Activating...');
          reg.waiting.postMessage({ type: 'SKIP_WAITING' });
          await waitForControllerChange(SW_CONTROLLER_CHANGE_TIMEOUT_MS);
        } else if (!controllerChanged && reg.installing) {
          onStatus?.('Downloading update...');
          const nextState = await waitForInstalledOrActivated(reg.installing, SW_INSTALL_TIMEOUT_MS);
          if (!controllerChanged && nextState === 'installed' && reg.waiting) {
            onStatus?.('Activating...');
            reg.waiting.postMessage({ type: 'SKIP_WAITING' });
            await waitForControllerChange(SW_CONTROLLER_CHANGE_TIMEOUT_MS);
          } else if (nextState === 'activated') {
            controllerChanged = true;
          }
        }
      }
    }
  } catch (err) {
    console.error('[pwaUpdateClient] forced update failed, falling back to cache-busted reload', err);
  } finally {
    if (onControllerChange && 'serviceWorker' in navigator) {
      navigator.serviceWorker.removeEventListener('controllerchange', onControllerChange);
    }
  }

  if (shouldClearCacheForUpdate({ controllerChanged, isOnline })) {
    onStatus?.('Clearing stale cache...');
    await withTimeout(clearAppShellCaches(), 2000, []);
    onStatus?.('Reloading...');
    navigateCacheBusted();
    return;
  }

  onStatus?.('Reloading...');
  try {
    window.location.reload();
  } catch {
    navigateCacheBusted();
    return;
  }

  window.setTimeout(navigateCacheBusted, 2500);
}
