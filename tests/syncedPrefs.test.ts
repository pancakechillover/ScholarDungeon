import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isSyncedPrefKey,
  mergeSyncedPrefs,
  seedMissingLocalPrefs,
  applySyncedPrefsToLocalStorage,
} from '../src/lib/syncedPrefs';
import { mergeRemoteProfileIntoState } from '../src/utils/supabaseSyncMap';

function createMemoryStorage(initial: Record<string, string> = {}): Storage {
  const map = new Map<string, string>(Object.entries(initial));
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

test('isSyncedPrefKey allows Group 1 + Group 2 + preset keys and blocks sensitive/ephemeral keys', () => {
  // Allowed
  assert.equal(isSyncedPrefKey('expedition_expanded_majors'), true);
  assert.equal(isSyncedPrefKey('expedition_expanded_subs'), true);
  assert.equal(isSyncedPrefKey('sd_expedition_picker_mode'), true);
  assert.equal(isSyncedPrefKey('sd_expedition_picker_recent'), true);
  assert.equal(isSyncedPrefKey('scholars_ledger_page_state_v1'), true);
  assert.equal(isSyncedPrefKey('sd_ledger_palette_v2'), true);
  assert.equal(isSyncedPrefKey('sd_ledger_breakdown_scope'), true);
  assert.equal(isSyncedPrefKey('saved_common_times'), true);
  assert.equal(isSyncedPrefKey('scholar_editor_typography'), true);
  assert.equal(isSyncedPrefKey('dungeon_major_presets_v2'), true);
  assert.equal(isSyncedPrefKey('dungeon_sub_autoload_v2'), true);
  assert.equal(isSyncedPrefKey('dungeon_sub_active_name_v2'), true);

  // Blocked
  assert.equal(isSyncedPrefKey('scholars_dungeon_device_code'), false);
  assert.equal(isSyncedPrefKey('scholars_dungeon_state'), false);
  assert.equal(isSyncedPrefKey('scholars_dungeon_state__backup_raw'), false);
  assert.equal(isSyncedPrefKey('scholars_dungeon_column_widths'), false);
  assert.equal(isSyncedPrefKey('sd_ledger_back_stack_v1'), false);
  assert.equal(isSyncedPrefKey('timer_studyNote'), false);
  assert.equal(isSyncedPrefKey('sd_last_auto_local_backup_day'), false);
  assert.equal(isSyncedPrefKey('sd_rt_cursor_abc'), false);
});

test('mergeSyncedPrefs applies per-key Last-Write-Wins independently', () => {
  const local = {
    expedition_expanded_majors: { value: '["a"]', updatedAt: 200 },
    sd_ledger_palette_v2: { value: 'tag', updatedAt: 100 },
    scholars_dungeon_device_code: { value: 'SECRET', updatedAt: 999 },
  };
  const remote = {
    expedition_expanded_majors: { value: '["b"]', updatedAt: 150 },
    sd_ledger_palette_v2: { value: 'vivid', updatedAt: 300 },
    sd_ledger_breakdown_scope: { value: 'all', updatedAt: 250 },
  };
  const merged = mergeSyncedPrefs(local, remote);
  assert.deepEqual(merged, {
    expedition_expanded_majors: { value: '["a"]', updatedAt: 200 },
    sd_ledger_palette_v2: { value: 'vivid', updatedAt: 300 },
    sd_ledger_breakdown_scope: { value: 'all', updatedAt: 250 },
  });
});

test('seedMissingLocalPrefs seeds only allowlisted missing keys with updatedAt 0', () => {
  const storage = createMemoryStorage({
    sidebar_collapsed: 'true',
    scholars_dungeon_device_code: 'dev-1',
    sd_ledger_palette_v2: 'tag',
  });
  const { next, changed } = seedMissingLocalPrefs(
    { sd_ledger_palette_v2: { value: 'vivid', updatedAt: 500 } },
    storage
  );
  assert.equal(changed, true);
  assert.deepEqual(next, {
    sd_ledger_palette_v2: { value: 'vivid', updatedAt: 500 },
    sidebar_collapsed: { value: 'true', updatedAt: 0 },
  });
});

test('applySyncedPrefsToLocalStorage writes changes and handles tombstones', () => {
  const storage = createMemoryStorage({
    dungeon_sub_active_name_v2: 'OldPreset',
    sd_ledger_palette_v2: 'tag',
  });
  const changed = applySyncedPrefsToLocalStorage(
    {
      sd_ledger_palette_v2: { value: 'vivid', updatedAt: 10 },
      sd_ledger_breakdown_scope: { value: 'all', updatedAt: 10 },
      dungeon_sub_active_name_v2: { value: '', updatedAt: 20, deleted: true },
    },
    storage
  );
  assert.deepEqual(changed.sort(), [
    'dungeon_sub_active_name_v2',
    'sd_ledger_breakdown_scope',
    'sd_ledger_palette_v2',
  ]);
  assert.equal(storage.getItem('sd_ledger_palette_v2'), 'vivid');
  assert.equal(storage.getItem('sd_ledger_breakdown_scope'), 'all');
  assert.equal(storage.getItem('dungeon_sub_active_name_v2'), null);
});

test('mergeRemoteProfileIntoState preserves newer local syncedPrefs while taking newer remote keys', () => {
  const prevState: any = {
    level: 10,
    syncedPrefs: {
      expedition_expanded_majors: { value: '["local"]', updatedAt: 500 },
      sd_ledger_breakdown_scope: { value: 'awake', updatedAt: 100 },
    },
  };
  const merged = mergeRemoteProfileIntoState(prevState, {
    profile_json: {
      level: 11,
      syncedPrefs: {
        expedition_expanded_majors: { value: '["remote"]', updatedAt: 200 },
        sd_ledger_breakdown_scope: { value: 'all', updatedAt: 600 },
      },
    },
  });
  assert.equal(merged.level, 11);
  assert.deepEqual(merged.syncedPrefs, {
    expedition_expanded_majors: { value: '["local"]', updatedAt: 500 },
    sd_ledger_breakdown_scope: { value: 'all', updatedAt: 600 },
  });
});
