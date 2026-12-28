import type { AppState, Dungeon, MajorDungeon } from '../types';

const DB_NAME = 'sd_local_backups_v1';
const STORE_NAME = 'snapshots';
export const LOCAL_BACKUP_MAX_DAYS = 7;

export interface LocalDailyBackupRecord {
  dateStr: string;
  createdAt: string;
  deviceCode: string;
  deviceNickname?: string;
  ledgerCount: number;
  sessionCount: number;
  dungeonCount: number;
  state: Partial<AppState>;
  dungeons: Dungeon[];
  majorDungeons: MajorDungeon[];
}

const memoryFallback = new Map<string, LocalDailyBackupRecord>();

const SCRUBBED_KEYS = new Set([
  'sageApiKey',
  'sageModels',
  'account',
  'googleDriveTokens',
  'googleDriveFileId',
  'webdavSettings',
  'pushSubscription',
  'secretCode',
  'lastTeamData',
]);

function hasIndexedDb(): boolean {
  return typeof indexedDB !== 'undefined' && indexedDB !== null;
}

function openBackupDb(): Promise<IDBDatabase | null> {
  if (!hasIndexedDb()) return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME, { keyPath: 'dateStr' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

function scrubStateForBackup(state: AppState): Partial<AppState> {
  const out: Record<string, any> = {};
  const src = state as Record<string, any>;
  for (const key of Object.keys(src)) {
    if (SCRUBBED_KEYS.has(key)) continue;
    if (src[key] !== undefined) out[key] = src[key];
  }
  return out as Partial<AppState>;
}

function trimToMaxDays(
  records: LocalDailyBackupRecord[],
  maxKeep: number
): { kept: LocalDailyBackupRecord[]; droppedKeys: string[] } {
  const sorted = [...records].sort((a, b) => b.dateStr.localeCompare(a.dateStr));
  const kept = sorted.slice(0, maxKeep);
  const droppedKeys = sorted.slice(maxKeep).map((r) => r.dateStr);
  return { kept, droppedKeys };
}

export async function listLocalBackups(): Promise<LocalDailyBackupRecord[]> {
  const db = await openBackupDb();
  if (!db) {
    return Array.from(memoryFallback.values()).sort((a, b) => b.dateStr.localeCompare(a.dateStr));
  }

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).getAll();
      req.onsuccess = () => {
        const rows = Array.isArray(req.result) ? (req.result as LocalDailyBackupRecord[]) : [];
        const map = new Map<string, LocalDailyBackupRecord>();
        for (const r of rows) map.set(r.dateStr, r);
        for (const [k, r] of memoryFallback) map.set(k, r);
        resolve(Array.from(map.values()).sort((a, b) => b.dateStr.localeCompare(a.dateStr)));
      };
      req.onerror = () =>
        resolve(Array.from(memoryFallback.values()).sort((a, b) => b.dateStr.localeCompare(a.dateStr)));
    } catch {
      resolve(Array.from(memoryFallback.values()).sort((a, b) => b.dateStr.localeCompare(a.dateStr)));
    } finally {
      try {
        db.close();
      } catch {}
    }
  });
}

export async function saveDailyLocalBackup(params: {
  dateStr: string;
  state: AppState;
  dungeons: Dungeon[];
  majorDungeons: MajorDungeon[];
  deviceCode: string;
  deviceNickname?: string;
  maxKeep?: number;
  nowIso?: string;
}): Promise<LocalDailyBackupRecord> {
  const {
    dateStr,
    state,
    dungeons,
    majorDungeons,
    deviceCode,
    deviceNickname,
    maxKeep = LOCAL_BACKUP_MAX_DAYS,
    nowIso = new Date().toISOString(),
  } = params;

  const record: LocalDailyBackupRecord = {
    dateStr,
    createdAt: nowIso,
    deviceCode,
    deviceNickname: deviceNickname || state.deviceNickname || state.deviceType || 'This Device',
    ledgerCount: Array.isArray(state.ledgerEntries) ? state.ledgerEntries.length : 0,
    sessionCount: Array.isArray(state.history) ? state.history.length : 0,
    dungeonCount: Array.isArray(dungeons) ? dungeons.length : 0,
    state: scrubStateForBackup(state),
    dungeons: Array.isArray(dungeons) ? dungeons : [],
    majorDungeons: Array.isArray(majorDungeons) ? majorDungeons : [],
  };

  memoryFallback.set(dateStr, record);
  const memTrim = trimToMaxDays(Array.from(memoryFallback.values()), maxKeep);
  for (const dropKey of memTrim.droppedKeys) {
    memoryFallback.delete(dropKey);
  }

  const db = await openBackupDb();
  if (!db) return record;

  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      store.put(record);
      const allReq = store.getAllKeys();
      allReq.onsuccess = () => {
        const keys = Array.isArray(allReq.result) ? allReq.result.map(String) : [];
        keys.sort((a, b) => b.localeCompare(a));
        for (const dropKey of keys.slice(maxKeep)) {
          store.delete(dropKey);
        }
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      resolve();
    } finally {
      try {
        db.close();
      } catch {}
    }
  });

  return record;
}

export async function clearLocalBackups(): Promise<void> {
  memoryFallback.clear();
  const db = await openBackupDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    } finally {
      try {
        db.close();
      } catch {}
    }
  });
}
