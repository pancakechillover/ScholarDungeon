import { isPlainObject } from '../lib/migrations';
import { PIP_HUD_PREFS_KEY } from '../lib/desktopBridge';
import {
  DUNGEONS_STORAGE_KEY,
  MAIN_STATE_STORAGE_KEY,
  MAJOR_DUNGEONS_STORAGE_KEY,
  isBackupOnlyStorageKey,
} from './saveBackup';

const DEVICE_CODE_STORAGE_KEY = 'scholars_dungeon_device_code';
const AUTH_STORAGE_KEY = 'scholars_dungeon_auth';
const LEGACY_LOCAL_BACKUPS_KEY = 'scholars_dungeon_local_backups';

export interface BrowserImportSummary {
  level: number | null;
  sessions: number;
  ledgerEntries: number;
  dungeons: number;
  majorDungeons: number;
  journals: number;
  hasAuth: boolean;
  totalKeys: number;
}

export interface BrowserImportApplyResult {
  writtenKeys: number;
  skippedKeys: string[];
  desktopDeviceCode: string;
  summary: BrowserImportSummary;
}

export function isLocalDevOrigin(origin: string): boolean {
  const lower = (origin || '').toLowerCase();
  return (
    lower.startsWith('http://127.0.0.1') ||
    lower.startsWith('https://127.0.0.1') ||
    lower.startsWith('http://localhost') ||
    lower.startsWith('https://localhost')
  );
}

/**
 * Captures all non-backup-only entries currently in localStorage so the desktop
 * shell can save a full rollback file on disk before importing a browser save.
 */
export function buildDesktopLocalStorageSnapshot(
  storage: Storage | null = typeof window !== 'undefined' ? window.localStorage : null
): Record<string, string> {
  const out: Record<string, string> = {};
  if (!storage) return out;
  for (let i = 0; i < storage.length; i++) {
    const key = storage.key(i);
    if (!key || isBackupOnlyStorageKey(key)) continue;
    const val = storage.getItem(key);
    if (val !== null) {
      out[key] = val;
    }
  }
  return out;
}

function safeParseJsonObject(raw: string | undefined): Record<string, any> | null {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  try {
    const parsed = JSON.parse(raw);
    return isPlainObject(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function safeParseJsonArray(raw: string | undefined): any[] | null {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

/**
 * Validates that raw browser localStorage entries contain an intact Scholar's
 * Dungeon main save before any destructive write happens.
 */
export function validateBrowserSaveEntries(
  entries: Record<string, string> | null | undefined
): { state: Record<string, any>; summary: BrowserImportSummary } | null {
  if (!entries || typeof entries !== 'object') return null;

  const mainState = safeParseJsonObject(entries[MAIN_STATE_STORAGE_KEY]);
  if (!mainState) return null;

  const dungeons = safeParseJsonArray(entries[DUNGEONS_STORAGE_KEY]) ?? [];
  const majorDungeons = safeParseJsonArray(entries[MAJOR_DUNGEONS_STORAGE_KEY]) ?? [];

  const sessions = Array.isArray(mainState.history) ? mainState.history.length : 0;
  const ledgerEntries = Array.isArray(mainState.ledgerEntries) ? mainState.ledgerEntries.length : 0;
  const journals = isPlainObject(mainState.dailyLogs)
    ? Object.keys(mainState.dailyLogs).length
    : 0;
  const level = typeof mainState.level === 'number' && Number.isFinite(mainState.level)
    ? mainState.level
    : null;

  const looksValid =
    level !== null ||
    sessions > 0 ||
    ledgerEntries > 0 ||
    dungeons.length > 0 ||
    majorDungeons.length > 0;
  if (!looksValid) return null;

  const hasAccountInState =
    isPlainObject(mainState.account) &&
    typeof mainState.account.userId === 'string' &&
    mainState.account.userId.trim().length > 0;
  const hasAuth = hasAccountInState || Boolean(entries[AUTH_STORAGE_KEY]);

  const nonBackupKeys = Object.keys(entries).filter((k) => !isBackupOnlyStorageKey(k));

  return {
    state: mainState,
    summary: {
      level,
      sessions,
      ledgerEntries,
      dungeons: dungeons.length,
      majorDungeons: majorDungeons.length,
      journals,
      hasAuth,
      totalKeys: nonBackupKeys.length,
    },
  };
}

/**
 * Replaces the desktop WebView's localStorage with a complete browser save
 * (main state, dungeons, major dungeons, Scholar Passport auth, API keys,
 * Realtime sync cursors, live timer state, Ledger/Stats/Editor/UI preferences).
 *
 * Keeps the desktop's own `deviceCode` so Supabase Realtime treats Browser and
 * Desktop as distinct devices, preserves desktop PiP HUD preferences if absent
 * from the browser, skips redundant `*__backup_raw` blobs, and rolls back
 * atomically if any core write throws (e.g. QuotaExceededError).
 */
export function applyCompleteBrowserStorageImport(
  entries: Record<string, string>,
  options: {
    desktopDeviceCode: string;
    storage?: Storage;
  }
): BrowserImportApplyResult {
  const storage = options.storage ?? window.localStorage;
  const validated = validateBrowserSaveEntries(entries);
  if (!validated) {
    throw new Error('Browser save is missing a valid main state payload.');
  }

  // Snapshot existing desktop storage for rollback on error.
  const rollbackSnapshot: Array<[string, string]> = [];
  for (let i = 0; i < storage.length; i++) {
    const key = storage.key(i);
    if (!key) continue;
    const val = storage.getItem(key);
    if (val !== null) rollbackSnapshot.push([key, val]);
  }
  const existingPipHudPrefs = storage.getItem(PIP_HUD_PREFS_KEY);

  const patchedMainState: Record<string, any> = {
    ...validated.state,
    deviceCode: options.desktopDeviceCode,
  };
  const patchedMainRaw = JSON.stringify(patchedMainState);

  // Partition non-core keys: smaller preferences/auth/timer/cursors first,
  // legacy bulky backup blobs last so tight quotas never lose important keys.
  const coreKeys = new Set<string>([
    MAIN_STATE_STORAGE_KEY,
    DUNGEONS_STORAGE_KEY,
    MAJOR_DUNGEONS_STORAGE_KEY,
    DEVICE_CODE_STORAGE_KEY,
    AUTH_STORAGE_KEY,
  ]);
  const optionalKeys: Array<[string, string]> = [];
  const bulkyOptionalKeys: Array<[string, string]> = [];
  const skippedKeys: string[] = [];

  for (const [key, val] of Object.entries(entries)) {
    if (typeof val !== 'string') continue;
    if (isBackupOnlyStorageKey(key)) {
      skippedKeys.push(key);
      continue;
    }
    if (coreKeys.has(key)) continue;
    if (key === LEGACY_LOCAL_BACKUPS_KEY || val.length > 250_000) {
      bulkyOptionalKeys.push([key, val]);
    } else {
      optionalKeys.push([key, val]);
    }
  }

  // Smaller preference keys first for maximum resilience.
  optionalKeys.sort((a, b) => a[1].length - b[1].length);

  try {
    storage.clear();

    let writtenKeys = 0;

    // 1. Write canonical core save keys first (must succeed; otherwise rollback).
    storage.setItem(MAIN_STATE_STORAGE_KEY, patchedMainRaw);
    writtenKeys++;

    if (typeof entries[DUNGEONS_STORAGE_KEY] === 'string') {
      storage.setItem(DUNGEONS_STORAGE_KEY, entries[DUNGEONS_STORAGE_KEY]);
      writtenKeys++;
    } else {
      storage.setItem(DUNGEONS_STORAGE_KEY, '[]');
      writtenKeys++;
    }

    if (typeof entries[MAJOR_DUNGEONS_STORAGE_KEY] === 'string') {
      storage.setItem(MAJOR_DUNGEONS_STORAGE_KEY, entries[MAJOR_DUNGEONS_STORAGE_KEY]);
      writtenKeys++;
    } else {
      storage.setItem(MAJOR_DUNGEONS_STORAGE_KEY, '[]');
      writtenKeys++;
    }

    if (typeof entries[AUTH_STORAGE_KEY] === 'string') {
      storage.setItem(AUTH_STORAGE_KEY, entries[AUTH_STORAGE_KEY]);
      writtenKeys++;
    }

    storage.setItem(DEVICE_CODE_STORAGE_KEY, options.desktopDeviceCode);
    writtenKeys++;

    // 2. Write all normal preference/timer/cursor/UI keys (best-effort per key).
    for (const [key, val] of optionalKeys) {
      try {
        storage.setItem(key, val);
        writtenKeys++;
      } catch {
        skippedKeys.push(key);
      }
    }

    // 3. Preserve desktop PiP HUD preferences if browser did not define them.
    if (existingPipHudPrefs && !storage.getItem(PIP_HUD_PREFS_KEY)) {
      try {
        storage.setItem(PIP_HUD_PREFS_KEY, existingPipHudPrefs);
      } catch {
        // Non-fatal
      }
    }

    // 4. Write large legacy optional keys last if space remains.
    for (const [key, val] of bulkyOptionalKeys) {
      try {
        storage.setItem(key, val);
        writtenKeys++;
      } catch {
        skippedKeys.push(key);
      }
    }

    return {
      writtenKeys,
      skippedKeys,
      desktopDeviceCode: options.desktopDeviceCode,
      summary: validated.summary,
    };
  } catch (err) {
    // Roll back to previous desktop state on core write failure.
    try {
      storage.clear();
      for (const [k, v] of rollbackSnapshot) {
        storage.setItem(k, v);
      }
    } catch {
      // Ignore rollback secondary errors
    }
    throw err;
  }
}
