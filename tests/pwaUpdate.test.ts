import test from 'node:test';
import assert from 'node:assert/strict';
import {
  RELOAD_PARAM,
  buildCacheBustedUrl,
  clearAppShellCaches,
  compareVersions,
  isAppShellCacheName,
  shouldClearCacheForUpdate,
} from '../src/lib/pwaUpdate';

test('compareVersions handles v-prefixes, multi-digit segments, and mismatched lengths', () => {
  assert.equal(compareVersions('v1.9.20', 'v1.9.19'), 1);
  assert.equal(compareVersions('v1.10.0', 'v1.9.99'), 1);
  assert.equal(compareVersions('v1.9.19', '1.9.19'), 0);
  assert.equal(compareVersions('v1.9.19', 'v1.9.20'), -1);
  assert.equal(compareVersions('v2.0', 'v2.0.0'), 0);
  assert.equal(compareVersions('v2.0.1', 'v2.0'), 1);
});

test('isAppShellCacheName matches only Workbox precache and shell caches', () => {
  assert.equal(isAppShellCacheName('workbox-precache-v2-https://scholars-dungeon.karakan.top/'), true);
  assert.equal(isAppShellCacheName('sd-shell-v1'), true);
  assert.equal(isAppShellCacheName('user-custom-cache'), false);
  assert.equal(isAppShellCacheName('runtime-api'), false);
});

test('shouldClearCacheForUpdate only clears when online and SW controller did not switch', () => {
  assert.equal(shouldClearCacheForUpdate({ controllerChanged: false, isOnline: true }), true);
  assert.equal(shouldClearCacheForUpdate({ controllerChanged: true, isOnline: true }), false);
  assert.equal(shouldClearCacheForUpdate({ controllerChanged: false, isOnline: false }), false);
});

test('buildCacheBustedUrl sets reload param without dropping path or other query params', () => {
  const result = buildCacheBustedUrl('https://scholars-dungeon.karakan.top/ledger?tab=day', 1700000000000);
  const parsed = new URL(result);
  assert.equal(parsed.pathname, '/ledger');
  assert.equal(parsed.searchParams.get('tab'), 'day');
  assert.equal(parsed.searchParams.get(RELOAD_PARAM), '1700000000000');
});

test('clearAppShellCaches deletes only app-shell caches and leaves unrelated caches untouched', async () => {
  const store = new Set([
    'workbox-precache-v2-https://example.com/',
    'sd-shell-v1',
    'sd-shell-v0',
    'other-data-cache',
  ]);
  const deleted = await clearAppShellCaches({
    async keys() {
      return Array.from(store);
    },
    async delete(name: string) {
      return store.delete(name);
    },
  });
  assert.deepEqual(deleted.sort(), [
    'sd-shell-v0',
    'sd-shell-v1',
    'workbox-precache-v2-https://example.com/',
  ]);
  assert.deepEqual(Array.from(store), ['other-data-cache']);
});
