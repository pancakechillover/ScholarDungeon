import test from 'node:test';
import assert from 'node:assert';
import {
  MAIN_STATE_STORAGE_KEY,
  DUNGEONS_STORAGE_KEY,
  MAJOR_DUNGEONS_STORAGE_KEY,
  LEDGER_PAGE_STATE_STORAGE_KEY,
  buildExportBackupPayload,
  parseImportedBackup,
  applyImportedBackupToStorage,
} from '../src/utils/saveBackup';

function createMemoryStorage(seed: Record<string, string> = {}): Storage {
  const map = new Map<string, string>(Object.entries(seed));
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
      map.set(key, String(value));
    },
  };
}

const sampleLedgerEntries = [
  {
    id: 'led-1',
    settlementDate: '2026-12-27',
    startedAt: '2026-12-27T09:00:00.000Z',
    endedAt: '2026-12-27T09:50:00.000Z',
    event: 'Study',
    categoryId: 'cat-study',
    note: 'Clean notes',
    source: 'point',
  },
];

const sampleCategories = [
  { id: 'cat-study', name: 'Study', color: 'sky', countsAsProductive: true, order: 0 },
];

const sampleFavorites = [
  { id: 'fav-1', event: 'Study', categoryId: 'cat-study' },
];

const sampleState = {
  level: 10,
  xp: 200,
  coins: 500,
  history: [{ id: 's-1', dungeonId: 'd-1', duration: 25, focusDuration: 25, timestamp: '2026-12-27T09:50:00.000Z' }],
  tags: [{ id: 't-1', name: 'Code', color: 'sky' }],
  ledgerEntries: sampleLedgerEntries,
  ledgerCategories: sampleCategories,
  ledgerFavorites: sampleFavorites,
  ledgerDefaultsSeeded: true,
  dailyLogs: { '2026-12-27': { title: 'Private diary', reflection: 'Secret thought' } },
  account: { token: 'secret-token', userId: 'u-1', username: 'aria' },
  userName: 'Aria',
};

test('Full export always captures live Ledger data even when localStorage is stale', () => {
  const staleState = { ...sampleState, ledgerEntries: [] };
  const storage = createMemoryStorage({
    [MAIN_STATE_STORAGE_KEY]: JSON.stringify(staleState),
    [DUNGEONS_STORAGE_KEY]: JSON.stringify([]),
    [MAJOR_DUNGEONS_STORAGE_KEY]: JSON.stringify([]),
    [LEDGER_PAGE_STATE_STORAGE_KEY]: JSON.stringify({ viewMode: 'calendar' }),
    scholars_dungeon_state__backup_raw: JSON.stringify(staleState),
    scholars_dungeon_pre_demo_backup: JSON.stringify({ state: '{}' }),
  });

  const payload = buildExportBackupPayload({
    state: sampleState,
    dungeons: [{ id: 'd-1', name: 'Code' }],
    majorDungeons: [{ id: 'm-1', name: 'App' }],
    includeSensitiveData: true,
    storage,
  });

  assert.strictEqual(payload.ledgerEntries.length, 1);
  assert.strictEqual(payload.ledgerCategories.length, 1);
  assert.strictEqual(payload.ledgerFavorites.length, 1);
  assert.strictEqual(payload.ledgerDefaultsSeeded, true);
  assert.strictEqual(payload.dungeons.length, 1);
  assert.strictEqual(payload.majorDungeons.length, 1);
  assert.strictEqual(payload.fullLocalStorage[LEDGER_PAGE_STATE_STORAGE_KEY], JSON.stringify({ viewMode: 'calendar' }));
  // Backup-only keys must be excluded to prevent quota bloat
  assert.strictEqual(payload.fullLocalStorage['scholars_dungeon_state__backup_raw'], undefined);
  assert.strictEqual(payload.fullLocalStorage['scholars_dungeon_pre_demo_backup'], undefined);
  // Nested localStorage copy must reflect live Ledger entries, not stale copy
  const nested = JSON.parse(payload.fullLocalStorage[MAIN_STATE_STORAGE_KEY]);
  assert.strictEqual(nested.ledgerEntries.length, 1);
});

test('Safe export strips credentials and diaries while keeping all Ledger data', () => {
  const storage = createMemoryStorage({
    [LEDGER_PAGE_STATE_STORAGE_KEY]: JSON.stringify({ viewMode: 'list' }),
  });

  const payload = buildExportBackupPayload({
    state: sampleState,
    dungeons: [{ id: 'd-1', name: 'Code' }],
    majorDungeons: [],
    includeSensitiveData: false,
    storage,
  });

  assert.strictEqual(payload.account, undefined);
  assert.strictEqual(payload.userName, undefined);
  assert.deepStrictEqual(payload.dailyLogs, {});
  assert.strictEqual(payload.ledgerEntries.length, 1);
  assert.strictEqual(payload.ledgerCategories.length, 1);
  assert.strictEqual(payload.ledgerFavorites.length, 1);
  assert.strictEqual(payload.ledgerDefaultsSeeded, true);
  const nested = JSON.parse(payload.fullLocalStorage[MAIN_STATE_STORAGE_KEY]);
  assert.strictEqual(nested.ledgerEntries.length, 1);
  assert.strictEqual(payload.fullLocalStorage[LEDGER_PAGE_STATE_STORAGE_KEY], JSON.stringify({ viewMode: 'list' }));
});

test('parseImportedBackup handles wrapped { state, dungeons, majorDungeons } format', () => {
  const parsed = parseImportedBackup({
    state: sampleState,
    dungeons: [{ id: 'd-1', name: 'Code' }],
    majorDungeons: [{ id: 'm-1', name: 'App' }],
    exportDate: '2026-12-27T00:00:00.000Z',
  });

  assert.ok(parsed);
  assert.strictEqual(parsed!.state.ledgerEntries.length, 1);
  assert.strictEqual(parsed!.state.history.length, 1);
  assert.strictEqual(parsed!.dungeons.length, 1);
  assert.strictEqual(parsed!.majorDungeons.length, 1);
  assert.strictEqual(parsed!.summary.ledgerEntries, 1);
});

test('parseImportedBackup handles ErrorBoundary { exportedAt, data } dump format', () => {
  const parsed = parseImportedBackup({
    exportedAt: '2026-12-27T00:00:00.000Z',
    data: {
      [MAIN_STATE_STORAGE_KEY]: sampleState,
      [DUNGEONS_STORAGE_KEY]: [{ id: 'd-1', name: 'Code' }],
      [MAJOR_DUNGEONS_STORAGE_KEY]: [{ id: 'm-1', name: 'App' }],
      [LEDGER_PAGE_STATE_STORAGE_KEY]: { viewMode: 'calendar' },
    },
  });

  assert.ok(parsed);
  assert.strictEqual(parsed!.state.ledgerEntries.length, 1);
  assert.strictEqual(parsed!.dungeons.length, 1);
  assert.strictEqual(parsed!.majorDungeons.length, 1);
  assert.ok(parsed!.extraStorage[LEDGER_PAGE_STATE_STORAGE_KEY]);
});

test('applyImportedBackupToStorage preserves canonical Ledger data over stale fullLocalStorage', () => {
  const parsed = parseImportedBackup({
    ...sampleState,
    dungeons: [{ id: 'd-1', name: 'Code' }],
    majorDungeons: [],
    fullLocalStorage: {
      [MAIN_STATE_STORAGE_KEY]: JSON.stringify({ ...sampleState, ledgerEntries: [] }),
      [LEDGER_PAGE_STATE_STORAGE_KEY]: JSON.stringify({ viewMode: 'analytics' }),
      scholars_dungeon_device_code: 'OLD-DEVICE',
    },
  });

  assert.ok(parsed);
  const storage = createMemoryStorage();
  applyImportedBackupToStorage(parsed!, {
    currentDeviceCode: 'NEW-DEVICE',
    storage,
  });

  const saved = JSON.parse(storage.getItem(MAIN_STATE_STORAGE_KEY)!);
  assert.strictEqual(saved.ledgerEntries.length, 1);
  assert.strictEqual(saved.deviceCode, 'NEW-DEVICE');
  assert.strictEqual(storage.getItem(LEDGER_PAGE_STATE_STORAGE_KEY), JSON.stringify({ viewMode: 'analytics' }));
  assert.strictEqual(storage.getItem('scholars_dungeon_device_code'), null);
});
