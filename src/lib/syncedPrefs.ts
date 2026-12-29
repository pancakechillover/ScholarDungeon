import {
  EXPANDED_MAJORS_KEY,
  EXPANDED_SUBS_KEY,
  EXPEDITION_EXPANSION_EVENT,
  readExpandedIds,
  type ExpeditionExpansionEventDetail,
} from './expeditionExpansion';

export interface SyncedPrefEntry {
  value: string;
  updatedAt: number;
  deleted?: boolean;
}

export type SyncedPrefsMap = Record<string, SyncedPrefEntry>;

export const SYNCED_PREF_APPLIED_EVENT = 'sd:synced-pref-applied';

export interface SyncedPrefAppliedDetail {
  key: string;
  value: string | null;
}

const EXACT_SYNCED_PREF_KEYS = new Set<string>([
  // Expedition
  EXPANDED_MAJORS_KEY,
  EXPANDED_SUBS_KEY,
  'expedition_view_prefs',
  'sd_expedition_picker_mode',
  'sd_expedition_picker_recent',
  // Ledger (including page state & palette per user preference)
  'scholars_ledger_page_state_v1',
  'sd_ledger_breakdown_scope',
  'sd_ledger_palette_v2',
  // Record / Stats / Share
  'scholar_dungeon_stats_dailyChartLayers',
  'scholar_dungeon_stats_dailyLayerMode',
  'scholar_dungeon_stats_heatmapMode',
  'scholar_dungeon_stats_heatmapMood',
  'scholar_dungeon_stats_sleepMode',
  'scholar_dungeon_stats_weeklyChartLayers',
  'scholar_dungeon_stats_weeklyLayerMode',
  'scholar_dungeon_stats_weeklyMode',
  'scholars_heatmap_metric',
  'scholars_dungeon_recent_sessions_prefs',
  'scholar_dungeon_share_config',
  'scholar_dungeon_share_diary_config',
  'scholar_dungeon_share_export_mode',
  // Editor / TimePicker / Dashboard / Explore / Settings / Vault / Sidebar
  'saved_common_times',
  'scholar_editor_typography',
  'dashboard_showTodayView',
  'expeditionHorizonMode',
  'explore_showWorkstationLogView',
  'record_showJournalView',
  'vault_last_view',
  'settings_recent_searches',
  'scholars_last_ws_location',
  'sidebar_collapsed',
]);

const SYNCED_PREF_SUFFIXES = ['_presets_v2', '_autoload_v2', '_active_name_v2'];

export function isSyncedPrefKey(key: string): boolean {
  if (!key) return false;
  return (
    EXACT_SYNCED_PREF_KEYS.has(key) ||
    SYNCED_PREF_SUFFIXES.some((suffix) => key.endsWith(suffix))
  );
}

/**
 * Per-key Last-Write-Wins merge for synced local preferences.
 */
export function mergeSyncedPrefs(
  local?: SyncedPrefsMap,
  remote?: SyncedPrefsMap
): SyncedPrefsMap {
  const out: SyncedPrefsMap = {};
  if (local && typeof local === 'object') {
    for (const [k, v] of Object.entries(local)) {
      if (!isSyncedPrefKey(k)) continue;
      if (!v || typeof v !== 'object' || typeof v.updatedAt !== 'number') continue;
      out[k] = v;
    }
  }
  if (remote && typeof remote === 'object') {
    for (const [k, rEntry] of Object.entries(remote)) {
      if (!isSyncedPrefKey(k)) continue;
      if (!rEntry || typeof rEntry !== 'object' || typeof rEntry.updatedAt !== 'number') continue;
      const lEntry = out[k];
      if (!lEntry || rEntry.updatedAt > lEntry.updatedAt) {
        out[k] = {
          value: typeof rEntry.value === 'string' ? rEntry.value : '',
          updatedAt: rEntry.updatedAt,
          ...(rEntry.deleted ? { deleted: true } : {}),
        };
      }
    }
  }
  return out;
}

/**
 * Seeds existing localStorage preference keys into `syncedPrefs` with `updatedAt: 0`
 * so an empty cloud profile picks them up while any newer remote write (updatedAt > 0)
 * always wins during catch-up.
 */
export function seedMissingLocalPrefs(
  existing?: SyncedPrefsMap,
  storage?: Storage | null
): { next: SyncedPrefsMap; changed: boolean } {
  const targetStorage = storage ?? (typeof window !== 'undefined' ? window.localStorage : null);
  const next: SyncedPrefsMap = { ...(existing || {}) };
  if (!targetStorage) return { next, changed: false };
  let changed = false;
  for (let i = 0; i < targetStorage.length; i++) {
    const key = targetStorage.key(i);
    if (!key || !isSyncedPrefKey(key) || key in next) continue;
    const value = targetStorage.getItem(key);
    if (value === null) continue;
    next[key] = { value, updatedAt: 0 };
    changed = true;
  }
  return { next, changed };
}

let isApplyingRemotePref = false;
let bridgeInstalled = false;
let bridgeListener: ((updates: Array<{ key: string; value: string; deleted?: boolean; updatedAt: number }>) => void) | null = null;
let pendingWrites = new Map<string, { value: string; deleted?: boolean; updatedAt: number }>();
let flushTimer: number | null = null;

function flushPendingWrites() {
  flushTimer = null;
  if (pendingWrites.size === 0 || !bridgeListener) return;
  const batch = Array.from(pendingWrites.entries()).map(([key, item]) => ({
    key,
    ...item,
  }));
  pendingWrites.clear();
  bridgeListener(batch);
}

function queueLocalPrefChange(key: string, value: string, deleted?: boolean) {
  pendingWrites.set(key, { value, updatedAt: Date.now(), ...(deleted ? { deleted: true } : {}) });
  if (typeof window === 'undefined') return;
  if (flushTimer !== null) window.clearTimeout(flushTimer);
  flushTimer = window.setTimeout(flushPendingWrites, 120);
}

/**
 * Installs a single idempotent wrapper on `Storage.prototype` (scoped strictly
 * to `window.localStorage` and allowlisted keys) so every preference write is
 * captured into `AppState.syncedPrefs` without editing every caller.
 */
export function installSyncedPrefsBridge(
  onBatch: (updates: Array<{ key: string; value: string; deleted?: boolean; updatedAt: number }>) => void
): () => void {
  bridgeListener = onBatch;
  if (typeof window !== 'undefined' && !bridgeInstalled && typeof Storage !== 'undefined') {
    bridgeInstalled = true;
    const origSetItem = Storage.prototype.setItem;
    const origRemoveItem = Storage.prototype.removeItem;

    Storage.prototype.setItem = function patchedSetItem(this: Storage, key: string, value: string) {
      let changed = false;
      const strVal = String(value);
      if (this === window.localStorage && !isApplyingRemotePref && isSyncedPrefKey(key)) {
        try {
          changed = window.localStorage.getItem(key) !== strVal;
        } catch {
          changed = true;
        }
      }
      origSetItem.call(this, key, strVal);
      if (changed) {
        queueLocalPrefChange(key, strVal, false);
      }
    };

    Storage.prototype.removeItem = function patchedRemoveItem(this: Storage, key: string) {
      let existed = false;
      if (this === window.localStorage && !isApplyingRemotePref && isSyncedPrefKey(key)) {
        try {
          existed = window.localStorage.getItem(key) !== null;
        } catch {
          existed = false;
        }
      }
      origRemoveItem.call(this, key);
      if (existed) {
        queueLocalPrefChange(key, '', true);
      }
    };
  }

  return () => {
    if (bridgeListener === onBatch) {
      if (flushTimer !== null && typeof window !== 'undefined') {
        window.clearTimeout(flushTimer);
        flushTimer = null;
      }
      pendingWrites.clear();
      bridgeListener = null;
    }
  };
}

/**
 * Applies synced preference entries into `localStorage` without echoing back
 * into the bridge, and dispatches live refresh events for mounted views.
 */
export function applySyncedPrefsToLocalStorage(
  prefs?: SyncedPrefsMap,
  storage?: Storage | null
): string[] {
  const targetStorage = storage ?? (typeof window !== 'undefined' ? window.localStorage : null);
  if (!targetStorage || !prefs || typeof prefs !== 'object') return [];

  const changedKeys: string[] = [];
  isApplyingRemotePref = true;
  try {
    for (const [key, entry] of Object.entries(prefs)) {
      if (!isSyncedPrefKey(key)) continue;
      if (!entry || typeof entry !== 'object' || typeof entry.updatedAt !== 'number') continue;
      if (entry.deleted) {
        if (targetStorage.getItem(key) !== null) {
          targetStorage.removeItem(key);
          changedKeys.push(key);
        }
      } else if (typeof entry.value === 'string') {
        if (targetStorage.getItem(key) !== entry.value) {
          targetStorage.setItem(key, entry.value);
          changedKeys.push(key);
        }
      }
    }
  } finally {
    isApplyingRemotePref = false;
  }

  if (typeof window !== 'undefined' && changedKeys.length > 0) {
    queueMicrotask(() => {
      for (const key of changedKeys) {
        if (key === EXPANDED_MAJORS_KEY || key === EXPANDED_SUBS_KEY) {
          window.dispatchEvent(
            new CustomEvent<ExpeditionExpansionEventDetail>(EXPEDITION_EXPANSION_EVENT, {
              detail: { key, ids: readExpandedIds(key) },
            })
          );
        }
        window.dispatchEvent(
          new CustomEvent<SyncedPrefAppliedDetail>(SYNCED_PREF_APPLIED_EVENT, {
            detail: { key, value: targetStorage.getItem(key) },
          })
        );
      }
    });
  }

  return changedKeys;
}
