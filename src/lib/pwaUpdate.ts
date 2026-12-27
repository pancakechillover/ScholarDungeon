export const RELOAD_PARAM = '_r';
export const SHELL_CACHE_PREFIX = 'sd-shell-';
export const PRECACHE_CACHE_PREFIX = 'workbox-precache';

export function compareVersions(v1: string, v2: string): number {
  const p1 = v1.replace(/^v/, '').split('.').map(Number);
  const p2 = v2.replace(/^v/, '').split('.').map(Number);
  const len = Math.max(p1.length, p2.length);
  for (let i = 0; i < len; i++) {
    const num1 = Number.isFinite(p1[i]) ? p1[i] : 0;
    const num2 = Number.isFinite(p2[i]) ? p2[i] : 0;
    if (num1 > num2) return 1;
    if (num1 < num2) return -1;
  }
  return 0;
}

export function isAppShellCacheName(name: string): boolean {
  return name.startsWith(PRECACHE_CACHE_PREFIX) || name.startsWith(SHELL_CACHE_PREFIX);
}

export function shouldClearCacheForUpdate(params: {
  controllerChanged: boolean;
  isOnline: boolean;
}): boolean {
  return !params.controllerChanged && params.isOnline;
}

export function buildCacheBustedUrl(href: string, timestamp: number = Date.now()): string {
  const url = new URL(href);
  url.searchParams.set(RELOAD_PARAM, String(timestamp));
  return url.toString();
}

export async function clearAppShellCaches(
  cacheStorage: Pick<CacheStorage, 'keys' | 'delete'> | undefined = typeof caches !== 'undefined'
    ? caches
    : undefined
): Promise<string[]> {
  if (!cacheStorage) return [];
  const names = await cacheStorage.keys();
  const targets = names.filter(isAppShellCacheName);
  await Promise.all(targets.map((name) => cacheStorage.delete(name)));
  return targets;
}
