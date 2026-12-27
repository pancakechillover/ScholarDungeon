import type { SupabaseRowMutation, SupabaseSyncTable } from './supabaseSyncMap';

const DB_NAME = 'sd_supabase_outbox_v1';
const STORE_NAME = 'mutations';
const MAX_KEEPALIVE_REST_BYTES = 56 * 1024;

export interface OutboxRecord {
  key: string;
  table: SupabaseSyncTable;
  onConflict: string;
  row: Record<string, any>;
  clientUpdatedAt: string;
}

const memoryFallback = new Map<string, OutboxRecord>();

function hasIndexedDb(): boolean {
  return typeof indexedDB !== 'undefined' && indexedDB !== null;
}

function openOutboxDb(): Promise<IDBDatabase | null> {
  if (!hasIndexedDb()) return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME, { keyPath: 'key' });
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

export async function putOutboxMutations(mutations: SupabaseRowMutation[]): Promise<void> {
  if (mutations.length === 0) return;
  const records: OutboxRecord[] = mutations.map((m) => ({
    key: `${m.table}::${m.pk}`,
    table: m.table,
    onConflict: m.onConflict,
    row: m.row,
    clientUpdatedAt: m.clientUpdatedAt,
  }));

  for (const rec of records) {
    memoryFallback.set(rec.key, rec);
  }

  const db = await openOutboxDb();
  if (!db) return;

  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      for (const rec of records) {
        store.put(rec);
      }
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
}

export async function listOutboxMutations(): Promise<OutboxRecord[]> {
  const db = await openOutboxDb();
  if (!db) return Array.from(memoryFallback.values());

  return new Promise<OutboxRecord[]>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.getAll();
      req.onsuccess = () => {
        const rows = Array.isArray(req.result) ? (req.result as OutboxRecord[]) : [];
        // Merge any newer in-memory entries not yet flushed to IDB.
        const map = new Map<string, OutboxRecord>();
        for (const r of rows) map.set(r.key, r);
        for (const [k, r] of memoryFallback) {
          const existing = map.get(k);
          if (!existing || Date.parse(r.clientUpdatedAt) >= Date.parse(existing.clientUpdatedAt)) {
            map.set(k, r);
          }
        }
        resolve(Array.from(map.values()));
      };
      req.onerror = () => resolve(Array.from(memoryFallback.values()));
    } catch {
      resolve(Array.from(memoryFallback.values()));
    } finally {
      try {
        db.close();
      } catch {}
    }
  });
}

export async function removeOutboxKeys(keys: string[]): Promise<void> {
  if (keys.length === 0) return;
  for (const k of keys) memoryFallback.delete(k);

  const db = await openOutboxDb();
  if (!db) return;

  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      for (const k of keys) store.delete(k);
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
}

export function listMemoryOutboxRecords(): OutboxRecord[] {
  return Array.from(memoryFallback.values());
}

export async function clearOutbox(): Promise<void> {
  memoryFallback.clear();
  const db = await openOutboxDb();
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

/**
 * Best-effort PostgREST upsert with `keepalive: true` for pagehide / app
 * backgrounding so small (< 56 KB) pending row patches survive tab close.
 */
export function flushOutboxWithKeepalive(params: {
  url: string;
  anonKey: string;
  jwt: string;
  records: OutboxRecord[];
}): void {
  const { url, anonKey, jwt, records } = params;
  if (!url || !anonKey || !jwt || records.length === 0 || typeof fetch !== 'function') return;

  const grouped = new Map<string, { table: SupabaseSyncTable; onConflict: string; rows: Record<string, any>[] }>();
  for (const rec of records) {
    const groupKey = `${rec.table}|${rec.onConflict}`;
    let group = grouped.get(groupKey);
    if (!group) {
      group = { table: rec.table, onConflict: rec.onConflict, rows: [] };
      grouped.set(groupKey, group);
    }
    group.rows.push(rec.row);
  }

  for (const group of grouped.values()) {
    const body = JSON.stringify(group.rows);
    if (body.length > MAX_KEEPALIVE_REST_BYTES) continue;
    const endpoint = `${url.replace(/\/$/, '')}/rest/v1/${group.table}?on_conflict=${encodeURIComponent(group.onConflict)}`;
    try {
      void fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          apikey: anonKey,
          Authorization: `Bearer ${jwt}`,
          Prefer: 'resolution=merge-duplicates,return=minimal',
        },
        body,
        keepalive: true,
      }).catch(() => {});
    } catch {
      // Best-effort; IndexedDB still retains rows for replay on next open.
    }
  }
}
