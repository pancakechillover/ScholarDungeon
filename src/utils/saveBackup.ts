import { CURRENT_SCHEMA_VERSION, isPlainObject } from '../lib/migrations';
import { scrubExportData } from './exportScrubber';
import type { AppState, Dungeon, MajorDungeon } from '../types';

export const MAIN_STATE_STORAGE_KEY = 'scholars_dungeon_state';
export const DUNGEONS_STORAGE_KEY = 'scholars_dungeon_state_dungeons';
export const MAJOR_DUNGEONS_STORAGE_KEY = 'scholars_dungeon_state_major_dungeons';
export const LEDGER_PAGE_STATE_STORAGE_KEY = 'scholars_dungeon_ledger_page_state';

export const BACKUP_ONLY_STORAGE_KEYS = new Set<string>([
  'scholars_dungeon_state__backup_raw',
  'scholars_dungeon_state__corrupt_raw',
  'scholars_dungeon_pre_demo_backup',
]);

export const LEDGER_STATE_FIELDS = [
  'ledgerEntries',
  'ledgerCategories',
  'ledgerFavorites',
  'ledgerDefaultsSeeded',
] as const;

export function isBackupOnlyStorageKey(key: string): boolean {
  if (BACKUP_ONLY_STORAGE_KEYS.has(key)) return true;
  const lower = key.toLowerCase();
  return lower.endsWith('__backup_raw') || lower.endsWith('__corrupt_raw');
}

function safeReadJsonArray<T = any>(storage: Storage | null, key: string): T[] {
  if (!storage) return [];
  try {
    const raw = storage.getItem(key);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function safeParseJsonObject(raw: unknown): Record<string, any> | null {
  if (isPlainObject(raw)) return raw;
  if (typeof raw !== 'string' || !raw.trim()) return null;
  try {
    const parsed = JSON.parse(raw);
    return isPlainObject(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function safeParseJsonArray<T = any>(raw: unknown): T[] | null {
  if (Array.isArray(raw)) return raw;
  if (typeof raw !== 'string' || !raw.trim()) return null;
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

export interface BuildExportOptions {
  state: AppState | Record<string, any>;
  dungeons?: Dungeon[] | any[];
  majorDungeons?: MajorDungeon[] | any[];
  includeSensitiveData?: boolean;
  storage?: Storage | null;
}

/**
 * Builds a complete, consistent backup payload from live React state (never
 * trusting a potentially stale debounced `localStorage` copy for core state or
 * Ledger entries). Backup-only raw snapshots are excluded to keep exports lean
 * and prevent `QuotaExceededError` on re-import.
 */
export function buildExportBackupPayload(options: BuildExportOptions): Record<string, any> {
  const {
    state,
    includeSensitiveData = true,
    storage = typeof window !== 'undefined' ? window.localStorage : null,
  } = options;

  const liveDungeons = Array.isArray(options.dungeons)
    ? options.dungeons
    : safeReadJsonArray(storage, DUNGEONS_STORAGE_KEY);
  const liveMajorDungeons = Array.isArray(options.majorDungeons)
    ? options.majorDungeons
    : safeReadJsonArray(storage, MAJOR_DUNGEONS_STORAGE_KEY);

  const liveState: Record<string, any> = {
    ...state,
    schemaVersion: CURRENT_SCHEMA_VERSION,
  };

  // Guarantee Ledger fields are always explicitly materialized in the export.
  if (Array.isArray(state.ledgerEntries)) {
    liveState.ledgerEntries = state.ledgerEntries;
  }
  if (Array.isArray(state.ledgerCategories)) {
    liveState.ledgerCategories = state.ledgerCategories;
  }
  if (Array.isArray(state.ledgerFavorites)) {
    liveState.ledgerFavorites = state.ledgerFavorites;
  }
  if (typeof state.ledgerDefaultsSeeded === 'boolean') {
    liveState.ledgerDefaultsSeeded = state.ledgerDefaultsSeeded;
  }

  const fullLocalStorage: Record<string, string> = {};
  if (storage) {
    for (let i = 0; i < storage.length; i++) {
      const key = storage.key(i);
      if (!key || isBackupOnlyStorageKey(key)) continue;
      const value = storage.getItem(key);
      if (value !== null) {
        fullLocalStorage[key] = value;
      }
    }
  }

  // Always overwrite core keys inside `fullLocalStorage` with live in-memory
  // data so debounced writes never drop recent Ledger or Session edits.
  fullLocalStorage[MAIN_STATE_STORAGE_KEY] = JSON.stringify(liveState);
  fullLocalStorage[DUNGEONS_STORAGE_KEY] = JSON.stringify(liveDungeons);
  fullLocalStorage[MAJOR_DUNGEONS_STORAGE_KEY] = JSON.stringify(liveMajorDungeons);

  let payload: Record<string, any> = {
    ...liveState,
    dungeons: liveDungeons,
    majorDungeons: liveMajorDungeons,
    exportDate: new Date().toISOString(),
    fullLocalStorage,
  };

  if (!includeSensitiveData) {
    payload = scrubExportData(payload);
  }

  return payload;
}

/**
 * Triggers a JSON download via Blob URL instead of a `data:` URI so large saves
 * (with extensive Ledger logs or non-ASCII text) never truncate or fail.
 */
export function downloadJsonBackup(payload: unknown, filename: string): void {
  const jsonText = JSON.stringify(payload);
  const blob = new Blob([jsonText], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  // Defer revocation so Safari/Firefox finish reading the blob.
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export interface ParsedImportedBackup {
  state: Record<string, any>;
  dungeons: any[];
  majorDungeons: any[];
  extraStorage: Record<string, string>;
  summary: {
    sessions: number;
    ledgerEntries: number;
    dungeons: number;
    majorDungeons: number;
  };
}

function mergeLedgerFields(
  primary: Record<string, any>,
  fallback: Record<string, any> | null
): Record<string, any> {
  if (!fallback) return primary;
  const merged = { ...primary };

  // Prefer whichever source actually holds populated arrays if one is missing/empty.
  for (const field of ['ledgerEntries', 'ledgerCategories', 'ledgerFavorites'] as const) {
    const primaryArr = Array.isArray(merged[field]) ? merged[field] : null;
    const fallbackArr = Array.isArray(fallback[field]) ? fallback[field] : null;
    if ((!primaryArr || primaryArr.length === 0) && fallbackArr && fallbackArr.length > 0) {
      merged[field] = fallbackArr;
    } else if (!primaryArr && fallbackArr) {
      merged[field] = fallbackArr;
    }
  }

  if (typeof merged.ledgerDefaultsSeeded !== 'boolean' && typeof fallback.ledgerDefaultsSeeded === 'boolean') {
    merged.ledgerDefaultsSeeded = fallback.ledgerDefaultsSeeded;
  }

  return merged;
}

/**
 * Normalizes any supported backup JSON shape into a single canonical save:
 * 1. CloudSettingsSection export: `{ ...state, dungeons, majorDungeons, fullLocalStorage? }`
 * 2. Settings / CloudSyncModal export: `{ state: { ... }, dungeons, majorDungeons, exportDate }`
 * 3. ErrorBoundary crash dump: `{ exportedAt, data: { scholars_dungeon_state, ... } }`
 * 4. Plain raw `AppState` / Preview demo JSON object
 */
export function parseImportedBackup(rawData: unknown): ParsedImportedBackup | null {
  if (!isPlainObject(rawData)) return null;

  const extraStorage: Record<string, string> = {};
  let candidateState: Record<string, any> | null = null;
  let storageState: Record<string, any> | null = null;
  let candidateDungeons: any[] | null = null;
  let candidateMajorDungeons: any[] | null = null;

  // Extract ErrorBoundary dump format: { exportedAt, data: { scholars_dungeon_state: ... } }
  if (isPlainObject(rawData.data) && MAIN_STATE_STORAGE_KEY in rawData.data) {
    const dump = rawData.data;
    for (const [key, val] of Object.entries(dump)) {
      if (isBackupOnlyStorageKey(key)) continue;
      if (key === MAIN_STATE_STORAGE_KEY) {
        storageState = safeParseJsonObject(val);
      } else if (key === DUNGEONS_STORAGE_KEY) {
        candidateDungeons = safeParseJsonArray(val);
      } else if (key === MAJOR_DUNGEONS_STORAGE_KEY) {
        candidateMajorDungeons = safeParseJsonArray(val);
      } else {
        extraStorage[key] = typeof val === 'string' ? val : JSON.stringify(val);
      }
    }
    candidateState = storageState;
  } else {
    // Extract fullLocalStorage side-channel entries (used by Full/Safe Export)
    if (isPlainObject(rawData.fullLocalStorage)) {
      for (const [key, val] of Object.entries(rawData.fullLocalStorage)) {
        if (isBackupOnlyStorageKey(key) || typeof val !== 'string') continue;
        if (key === MAIN_STATE_STORAGE_KEY) {
          storageState = safeParseJsonObject(val);
        } else if (key === DUNGEONS_STORAGE_KEY) {
          candidateDungeons = candidateDungeons ?? safeParseJsonArray(val);
        } else if (key === MAJOR_DUNGEONS_STORAGE_KEY) {
          candidateMajorDungeons = candidateMajorDungeons ?? safeParseJsonArray(val);
        } else {
          extraStorage[key] = val;
        }
      }
    }

    // Wrapped format: { state: { ... }, dungeons, majorDungeons, exportDate }
    if (isPlainObject(rawData.state)) {
      candidateState = { ...rawData.state };
    } else {
      const {
        dungeons: _d,
        majorDungeons: _m,
        fullLocalStorage: _f,
        exportDate: _ed,
        exportedAt: _ea,
        ...rest
      } = rawData;
      candidateState = rest;
    }

    if (Array.isArray(rawData.dungeons)) {
      candidateDungeons = rawData.dungeons;
    } else if (Array.isArray(candidateState?.dungeons)) {
      candidateDungeons = candidateState.dungeons;
    }

    if (Array.isArray(rawData.majorDungeons)) {
      candidateMajorDungeons = rawData.majorDungeons;
    } else if (Array.isArray(candidateState?.majorDungeons)) {
      candidateMajorDungeons = candidateState.majorDungeons;
    }
  }

  if (!candidateState || !isPlainObject(candidateState)) return null;

  // If the top-level object was essentially empty/wrapper-only, fall back to storageState
  const topHasCore =
    typeof candidateState.level === 'number' ||
    Array.isArray(candidateState.history) ||
    Array.isArray(candidateState.ledgerEntries);
  const storageHasCore =
    storageState &&
    (typeof storageState.level === 'number' ||
      Array.isArray(storageState.history) ||
      Array.isArray(storageState.ledgerEntries));

  let canonicalState: Record<string, any>;
  if (!topHasCore && storageHasCore) {
    canonicalState = { ...storageState };
  } else {
    canonicalState = mergeLedgerFields(candidateState, storageState);
  }

  // Strip embedded dungeon arrays from main state object so they stay in their dedicated keys
  delete canonicalState.dungeons;
  delete canonicalState.majorDungeons;
  delete canonicalState.fullLocalStorage;

  const dungeons = candidateDungeons ?? [];
  const majorDungeons = candidateMajorDungeons ?? [];

  // Guard against completely unrelated JSON files
  const looksValid =
    typeof canonicalState.level === 'number' ||
    Array.isArray(canonicalState.history) ||
    Array.isArray(canonicalState.ledgerEntries) ||
    dungeons.length > 0 ||
    majorDungeons.length > 0;
  if (!looksValid) return null;

  return {
    state: canonicalState,
    dungeons,
    majorDungeons,
    extraStorage,
    summary: {
      sessions: Array.isArray(canonicalState.history) ? canonicalState.history.length : 0,
      ledgerEntries: Array.isArray(canonicalState.ledgerEntries) ? canonicalState.ledgerEntries.length : 0,
      dungeons: dungeons.length,
      majorDungeons: majorDungeons.length,
    },
  };
}

export interface ApplyImportedBackupOptions {
  currentDeviceCode: string;
  storage?: Storage;
  backupKey?: string;
}

/**
 * Persists a normalized imported backup into localStorage.
 * Core keys (`scholars_dungeon_state`, `_dungeons`, `_major_dungeons`) are
 * always written from the canonical parsed objects so stale side-channel data
 * can never overwrite recent Ledger or Session records.
 */
export function applyImportedBackupToStorage(
  parsed: ParsedImportedBackup,
  options: ApplyImportedBackupOptions
): void {
  const {
    currentDeviceCode,
    storage = window.localStorage,
    backupKey = 'scholars_dungeon_state__backup_raw',
  } = options;

  const existingRaw = storage.getItem(MAIN_STATE_STORAGE_KEY);
  if (existingRaw) {
    try {
      storage.setItem(backupKey, existingRaw);
    } catch {
      // Ignore quota failure on optional pre-import backup
    }
  }

  // Clear local auth/sync/team tokens when importing a save without them
  if (!parsed.extraStorage['scholars_dungeon_auth'] && !parsed.state.account) {
    storage.removeItem('scholars_dungeon_auth');
  }
  if (!parsed.extraStorage['scholars_dungeon_sync_code'] && !parsed.state.secretCode) {
    storage.removeItem('scholars_dungeon_sync_code');
  }
  if (!parsed.extraStorage['team_identity_code'] && !parsed.state.teamId) {
    storage.removeItem('team_identity_code');
  }

  // Write auxiliary preferences first (best-effort; never abort core restore)
  for (const [key, val] of Object.entries(parsed.extraStorage)) {
    if (
      key === 'scholars_dungeon_device_code' ||
      key === MAIN_STATE_STORAGE_KEY ||
      key === DUNGEONS_STORAGE_KEY ||
      key === MAJOR_DUNGEONS_STORAGE_KEY ||
      isBackupOnlyStorageKey(key)
    ) {
      continue;
    }
    try {
      storage.setItem(key, val);
    } catch {
      // Skip non-essential key if quota is tight
    }
  }

  // Write canonical core save keys (throws on real quota error so UI reports it)
  storage.setItem(
    MAIN_STATE_STORAGE_KEY,
    JSON.stringify({
      ...parsed.state,
      schemaVersion: CURRENT_SCHEMA_VERSION,
      deviceCode: currentDeviceCode,
    })
  );
  storage.setItem(DUNGEONS_STORAGE_KEY, JSON.stringify(parsed.dungeons));
  storage.setItem(MAJOR_DUNGEONS_STORAGE_KEY, JSON.stringify(parsed.majorDungeons));
}
