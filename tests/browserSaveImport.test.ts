import test from 'node:test';
import assert from 'node:assert';
import {
  applyCompleteBrowserStorageImport,
  buildDesktopLocalStorageSnapshot,
  isLocalDevOrigin,
  validateBrowserSaveEntries,
} from '../src/utils/browserSaveImport';
import {
  DUNGEONS_STORAGE_KEY,
  MAIN_STATE_STORAGE_KEY,
  MAJOR_DUNGEONS_STORAGE_KEY,
} from '../src/utils/saveBackup';
import { PIP_HUD_PREFS_KEY } from '../src/lib/desktopBridge';

function createMemoryStorage(
  seed: Record<string, string> = {},
  options: { maxBytes?: number; failKeys?: Set<string> } = {}
): Storage {
  const map = new Map<string, string>(Object.entries(seed));
  const totalBytes = () => {
    let sum = 0;
    for (const [k, v] of map.entries()) sum += k.length + v.length;
    return sum;
  };
  return {
    get length() {
      return map.size;
    },
    clear() {
      map.clear();
    },
    getItem(key: string) {
      return map.has(key) ? map.get(key)! : null;
    },
    key(index: number) {
      return Array.from(map.keys())[index] ?? null;
    },
    removeItem(key: string) {
      map.delete(key);
    },
    setItem(key: string, value: string) {
      const str = String(value);
      if (options.failKeys?.has(key)) {
        const err = new Error('QuotaExceededError');
        err.name = 'QuotaExceededError';
        throw err;
      }
      if (typeof options.maxBytes === 'number') {
        const prev = map.get(key);
        const delta = key.length + str.length - (prev !== undefined ? key.length + prev.length : 0);
        if (totalBytes() + delta > options.maxBytes) {
          const err = new Error('QuotaExceededError');
          err.name = 'QuotaExceededError';
          throw err;
        }
      }
      map.set(key, str);
    },
  };
}

const fullBrowserState = {
  level: 106,
  xp: 4200,
  coins: 9999,
  deviceCode: 'chr123456',
  sageApiKey: 'sk-test-secret',
  webdavSettings: { url: 'https://dav.local', username: 'u' },
  account: { userId: 'usr_abc', token: 'tok_xyz', username: 'scholar' },
  history: [{ id: 's1', duration: 25 }],
  ledgerEntries: [{ id: 'l1', event: 'Paper' }],
  dailyLogs: { '2026-12-30': { reflection: 'Great day' } },
};

test('isLocalDevOrigin distinguishes localhost / 127.0.0.1 from deployed origins', () => {
  assert.strictEqual(isLocalDevOrigin('http://127.0.0.1:4173'), true);
  assert.strictEqual(isLocalDevOrigin('http://localhost:3000'), true);
  assert.strictEqual(isLocalDevOrigin('https://scholars-dungeon.karakan.top'), false);
  assert.strictEqual(isLocalDevOrigin('https://rougue2.vercel.app'), false);
});

test('applyCompleteBrowserStorageImport copies all keys while preserving desktop deviceCode and PiP prefs', () => {
  const desktopStorage = createMemoryStorage({
    [MAIN_STATE_STORAGE_KEY]: JSON.stringify({ level: 1, history: [] }),
    [PIP_HUD_PREFS_KEY]: JSON.stringify({ visibility: 'always', placement: 'below' }),
    stale_desktop_key: 'should-be-cleared',
    scholars_dungeon_device_code: 'dsk999999',
  });

  const browserEntries: Record<string, string> = {
    [MAIN_STATE_STORAGE_KEY]: JSON.stringify(fullBrowserState),
    [DUNGEONS_STORAGE_KEY]: JSON.stringify([{ id: 'd1', name: 'Thesis' }]),
    [MAJOR_DUNGEONS_STORAGE_KEY]: JSON.stringify([{ id: 'm1', name: 'PhD' }]),
    scholars_dungeon_auth: JSON.stringify(fullBrowserState.account),
    scholars_dungeon_device_code: 'chr123456',
    scholars_dungeon_state__backup_raw: '{"stale":true}',
    timer_stopwatch_state: JSON.stringify({ isRunning: false, elapsedMs: 1200 }),
    sd_ledger_palette: 'vivid',
    sd_rt_cursor_v2_usr_abc: '2026-12-30T10:00:00Z',
    scholar_editor_typography: JSON.stringify({ fontSize: 16 }),
  };

  const result = applyCompleteBrowserStorageImport(browserEntries, {
    desktopDeviceCode: 'dsk999999',
    storage: desktopStorage,
  });

  assert.strictEqual(result.summary.level, 106);
  assert.strictEqual(result.summary.sessions, 1);
  assert.strictEqual(result.summary.ledgerEntries, 1);
  assert.strictEqual(result.summary.dungeons, 1);
  assert.strictEqual(result.summary.majorDungeons, 1);
  assert.strictEqual(result.summary.journals, 1);
  assert.strictEqual(result.summary.hasAuth, true);

  // Stale desktop keys cleared
  assert.strictEqual(desktopStorage.getItem('stale_desktop_key'), null);
  // Backup-only key skipped
  assert.strictEqual(desktopStorage.getItem('scholars_dungeon_state__backup_raw'), null);
  assert.ok(result.skippedKeys.includes('scholars_dungeon_state__backup_raw'));

  // Core data + secrets + preferences preserved completely
  const savedMain = JSON.parse(desktopStorage.getItem(MAIN_STATE_STORAGE_KEY)!);
  assert.strictEqual(savedMain.level, 106);
  assert.strictEqual(savedMain.sageApiKey, 'sk-test-secret');
  assert.strictEqual(savedMain.webdavSettings.url, 'https://dav.local');
  assert.strictEqual(savedMain.account.token, 'tok_xyz');
  // Device code kept as desktop's own for Supabase Realtime isolation
  assert.strictEqual(savedMain.deviceCode, 'dsk999999');
  assert.strictEqual(desktopStorage.getItem('scholars_dungeon_device_code'), 'dsk999999');

  // Auxiliary keys preserved
  assert.strictEqual(desktopStorage.getItem('sd_ledger_palette'), 'vivid');
  assert.strictEqual(desktopStorage.getItem('sd_rt_cursor_v2_usr_abc'), '2026-12-30T10:00:00Z');
  assert.strictEqual(
    desktopStorage.getItem('timer_stopwatch_state'),
    JSON.stringify({ isRunning: false, elapsedMs: 1200 })
  );
  // Desktop PiP HUD prefs retained when browser lacks them
  assert.strictEqual(
    desktopStorage.getItem(PIP_HUD_PREFS_KEY),
    JSON.stringify({ visibility: 'always', placement: 'below' })
  );
});

test('applyCompleteBrowserStorageImport rolls back desktop storage if a core write fails', () => {
  const originalMain = JSON.stringify({ level: 5, history: [{ id: 'old' }] });
  const desktopStorage = createMemoryStorage(
    {
      [MAIN_STATE_STORAGE_KEY]: originalMain,
      custom_pref: 'keep-me',
    },
    { failKeys: new Set([DUNGEONS_STORAGE_KEY]) }
  );

  assert.throws(() => {
    applyCompleteBrowserStorageImport(
      {
        [MAIN_STATE_STORAGE_KEY]: JSON.stringify(fullBrowserState),
        [DUNGEONS_STORAGE_KEY]: JSON.stringify([{ id: 'd1' }]),
        [MAJOR_DUNGEONS_STORAGE_KEY]: '[]',
      },
      { desktopDeviceCode: 'dsk999999', storage: desktopStorage }
    );
  });

  // Rollback restored previous desktop state
  assert.strictEqual(desktopStorage.getItem(MAIN_STATE_STORAGE_KEY), originalMain);
  assert.strictEqual(desktopStorage.getItem('custom_pref'), 'keep-me');
});

test('validateBrowserSaveEntries rejects invalid or empty saves and buildDesktopLocalStorageSnapshot skips backup-only keys', () => {
  assert.strictEqual(validateBrowserSaveEntries({}), null);
  assert.strictEqual(validateBrowserSaveEntries({ [MAIN_STATE_STORAGE_KEY]: 'not-json' }), null);

  const storage = createMemoryStorage({
    [MAIN_STATE_STORAGE_KEY]: '{"level":3}',
    scholars_dungeon_state__backup_raw: '{"level":1}',
    sd_ledger_palette: 'soft',
  });
  const snap = buildDesktopLocalStorageSnapshot(storage);
  assert.strictEqual(snap[MAIN_STATE_STORAGE_KEY], '{"level":3}');
  assert.strictEqual(snap['sd_ledger_palette'], 'soft');
  assert.strictEqual(snap['scholars_dungeon_state__backup_raw'], undefined);
});
