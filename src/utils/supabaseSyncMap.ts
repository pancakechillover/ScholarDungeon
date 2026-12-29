import type { AppState, DailyLog, Dungeon, LedgerEntry, MajorDungeon, TodayTodo } from '../types';
import { extractLiveTimerSnapshot, normalizeLiveTimerForComparison } from './liveTimerSync';
import { mergeSyncedPrefs } from '../lib/syncedPrefs';

export const SUPABASE_SYNC_TABLES = [
  'sd_profiles',
  'sd_ledger_entries',
  'sd_study_sessions',
  'sd_dungeons',
  'sd_major_dungeons',
  'sd_daily_logs',
  'sd_todos',
  'sd_records',
] as const;

export type SupabaseSyncTable = (typeof SUPABASE_SYNC_TABLES)[number];

export type RecordCollectionName = 'rewardHistory' | 'transactionHistory' | 'workstationLogs';

export interface SupabaseSyncMeta {
  userId: string;
  deviceCode: string;
  clientUpdatedAt: string;
}

export interface SupabaseRowMutation {
  table: SupabaseSyncTable;
  /** Coalescing key within the outbox (unique per logical row). */
  pk: string;
  /** PostgREST conflict target column list. */
  onConflict: string;
  /** Full row payload sent via upsert. */
  row: Record<string, any>;
  clientUpdatedAt: string;
}

export interface CanonicalSyncState {
  profileJson: Record<string, any>;
  ledgerCategories: any[];
  tags: any[];
  ledgerFavorites: any[];
  liveTimerNormalized: Record<string, any> | null;
  liveTimerRaw: Record<string, any> | null;
  ledgerEntries: Map<string, any>;
  studySessions: Map<string, any>;
  dungeons: Map<string, any>;
  majorDungeons: Map<string, any>;
  dailyLogs: Map<string, any>;
  todos: Map<string, any>;
  records: Map<string, { collection: RecordCollectionName; id: string; payload: any }>;
}

const VOLATILE_KEYS = new Set([
  'lastUpdated',
  'syncHistory',
  'deviceType',
  'deviceNickname',
  'deviceCode',
  'pushSubscription',
  'secretCode',
  'googleDriveTokens',
  'googleDriveFileId',
  'webdavSettings',
  'syncProvider',
  'isGoogleDriveUnlocked',
  'isRedisUnlocked',
  'account',
  'lastTeamData',
  'sageApiKey',
  'sageModels',
]);

const SPLIT_STATE_KEYS = new Set([
  'ledgerCategories',
  'tags',
  'ledgerFavorites',
  'ledgerEntries',
  'history',
  'dailyLogs',
  'todayTodos',
  'rewardHistory',
  'transactionHistory',
  'workstationLogs',
  'dungeons',
  'majorDungeons',
]);

function stableJson(value: unknown): string {
  if (value === null || value === undefined) return 'null';
  if (typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) {
    return `[${value.map((item) => stableJson(item)).join(',')}]`;
  }
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj)
    .filter((k) => obj[k] !== undefined)
    .sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stableJson(obj[k])}`).join(',')}}`;
}

function arrayToIdMap(items: unknown): Map<string, any> {
  const map = new Map<string, any>();
  if (!Array.isArray(items)) return map;
  for (const item of items) {
    if (item && typeof item === 'object' && typeof (item as any).id === 'string' && (item as any).id) {
      map.set((item as any).id, item);
    }
  }
  return map;
}

/**
 * Strips all local-only credentials, tokens, device identifiers, and split
 * collections so they never leave the browser.
 */
export function buildCanonicalSyncState(input: {
  state: AppState;
  dungeons: Dungeon[];
  majorDungeons: MajorDungeon[];
  liveTimer?: any;
}): CanonicalSyncState {
  const profileJson: Record<string, any> = {};
  const rawState = input.state as Record<string, any>;
  for (const key of Object.keys(rawState)) {
    if (VOLATILE_KEYS.has(key) || SPLIT_STATE_KEYS.has(key)) continue;
    const val = rawState[key];
    if (val !== undefined) profileJson[key] = val;
  }

  const dailyLogs = new Map<string, any>();
  if (rawState.dailyLogs && typeof rawState.dailyLogs === 'object') {
    for (const [dateStr, log] of Object.entries(rawState.dailyLogs as Record<string, DailyLog>)) {
      if (dateStr && log && typeof log === 'object') dailyLogs.set(dateStr, log);
    }
  }

  const records = new Map<string, { collection: RecordCollectionName; id: string; payload: any }>();
  if (Array.isArray(rawState.rewardHistory)) {
    for (const item of rawState.rewardHistory) {
      if (item && typeof item.id === 'string' && item.id) {
        records.set(`rewardHistory:${item.id}`, {
          collection: 'rewardHistory',
          id: item.id,
          payload: item,
        });
      }
    }
  }
  if (Array.isArray(rawState.transactionHistory)) {
    for (const item of rawState.transactionHistory) {
      if (item && typeof item.id === 'string' && item.id) {
        records.set(`transactionHistory:${item.id}`, {
          collection: 'transactionHistory',
          id: item.id,
          payload: item,
        });
      }
    }
  }
  if (rawState.workstationLogs && typeof rawState.workstationLogs === 'object') {
    for (const [dateStr, intervals] of Object.entries(rawState.workstationLogs)) {
      if (dateStr && Array.isArray(intervals)) {
        records.set(`workstationLogs:${dateStr}`, {
          collection: 'workstationLogs',
          id: dateStr,
          payload: intervals,
        });
      }
    }
  }

  const liveTimerRaw = input.liveTimer ? extractLiveTimerSnapshot(input.liveTimer) : null;
  const liveTimerNormalized = liveTimerRaw ? normalizeLiveTimerForComparison(liveTimerRaw) : null;

  return {
    profileJson,
    ledgerCategories: Array.isArray(rawState.ledgerCategories) ? rawState.ledgerCategories : [],
    tags: Array.isArray(rawState.tags) ? rawState.tags : [],
    ledgerFavorites: Array.isArray(rawState.ledgerFavorites) ? rawState.ledgerFavorites : [],
    liveTimerNormalized,
    liveTimerRaw,
    ledgerEntries: arrayToIdMap(rawState.ledgerEntries),
    studySessions: arrayToIdMap(rawState.history),
    dungeons: arrayToIdMap(input.dungeons),
    majorDungeons: arrayToIdMap(input.majorDungeons),
    dailyLogs,
    todos: arrayToIdMap(rawState.todayTodos),
    records,
  };
}

function buildProfileRow(next: CanonicalSyncState, meta: SupabaseSyncMeta): SupabaseRowMutation {
  return {
    table: 'sd_profiles',
    pk: meta.userId,
    onConflict: 'user_id',
    clientUpdatedAt: meta.clientUpdatedAt,
    row: {
      user_id: meta.userId,
      profile_json: next.profileJson,
      ledger_categories: next.ledgerCategories,
      tags: next.tags,
      ledger_favorites: next.ledgerFavorites,
      live_timer_state: next.liveTimerNormalized ? next.liveTimerRaw : null,
      updated_by_device: meta.deviceCode,
      client_updated_at: meta.clientUpdatedAt,
    },
  };
}

function diffSimpleMap(params: {
  table: Exclude<SupabaseSyncTable, 'sd_profiles' | 'sd_records' | 'sd_ledger_entries'>;
  prev: Map<string, any>;
  next: Map<string, any>;
  meta: SupabaseSyncMeta;
  out: SupabaseRowMutation[];
}) {
  const { table, prev, next, meta, out } = params;
  for (const [id, payload] of next) {
    const prevPayload = prev.get(id);
    if (prevPayload === undefined || stableJson(prevPayload) !== stableJson(payload)) {
      out.push({
        table,
        pk: `${meta.userId}:${id}`,
        onConflict: 'user_id,id',
        clientUpdatedAt: meta.clientUpdatedAt,
        row: {
          user_id: meta.userId,
          id,
          payload,
          updated_by_device: meta.deviceCode,
          client_updated_at: meta.clientUpdatedAt,
          deleted_at: null,
        },
      });
    }
  }
  for (const [id, prevPayload] of prev) {
    if (!next.has(id)) {
      out.push({
        table,
        pk: `${meta.userId}:${id}`,
        onConflict: 'user_id,id',
        clientUpdatedAt: meta.clientUpdatedAt,
        row: {
          user_id: meta.userId,
          id,
          payload: prevPayload,
          updated_by_device: meta.deviceCode,
          client_updated_at: meta.clientUpdatedAt,
          deleted_at: meta.clientUpdatedAt,
        },
      });
    }
  }
}

/**
 * Computes minimal row-level upserts and tombstone soft deletes between two
 * canonical snapshots. When `prev` is null, emits the full initial migration.
 */
export function diffSyncSnapshots(
  prev: CanonicalSyncState | null,
  next: CanonicalSyncState,
  meta: SupabaseSyncMeta
): SupabaseRowMutation[] {
  const out: SupabaseRowMutation[] = [];

  if (!prev) {
    out.push(buildProfileRow(next, meta));
    const empty = new Map<string, any>();
    for (const [id, entry] of next.ledgerEntries as Map<string, LedgerEntry>) {
      out.push({
        table: 'sd_ledger_entries',
        pk: `${meta.userId}:${id}`,
        onConflict: 'user_id,id',
        clientUpdatedAt: meta.clientUpdatedAt,
        row: {
          user_id: meta.userId,
          id,
          settlement_date: entry.settlementDate || '',
          payload: entry,
          updated_by_device: meta.deviceCode,
          client_updated_at: meta.clientUpdatedAt,
          deleted_at: null,
        },
      });
    }
    diffSimpleMap({ table: 'sd_study_sessions', prev: empty, next: next.studySessions, meta, out });
    diffSimpleMap({ table: 'sd_dungeons', prev: empty, next: next.dungeons, meta, out });
    diffSimpleMap({ table: 'sd_major_dungeons', prev: empty, next: next.majorDungeons, meta, out });
    diffSimpleMap({ table: 'sd_daily_logs', prev: empty, next: next.dailyLogs, meta, out });
    diffSimpleMap({ table: 'sd_todos', prev: empty, next: next.todos, meta, out });
    for (const [key, rec] of next.records) {
      out.push({
        table: 'sd_records',
        pk: `${meta.userId}:${key}`,
        onConflict: 'user_id,collection,id',
        clientUpdatedAt: meta.clientUpdatedAt,
        row: {
          user_id: meta.userId,
          collection: rec.collection,
          id: rec.id,
          payload: rec.payload,
          updated_by_device: meta.deviceCode,
          client_updated_at: meta.clientUpdatedAt,
          deleted_at: null,
        },
      });
    }
    return out;
  }

  const profileChanged =
    stableJson(prev.profileJson) !== stableJson(next.profileJson) ||
    stableJson(prev.ledgerCategories) !== stableJson(next.ledgerCategories) ||
    stableJson(prev.tags) !== stableJson(next.tags) ||
    stableJson(prev.ledgerFavorites) !== stableJson(next.ledgerFavorites) ||
    stableJson(prev.liveTimerNormalized) !== stableJson(next.liveTimerNormalized);

  if (profileChanged) {
    out.push(buildProfileRow(next, meta));
  }

  // Ledger entries (carries indexed `settlement_date`)
  for (const [id, entry] of next.ledgerEntries as Map<string, LedgerEntry>) {
    const prevEntry = prev.ledgerEntries.get(id);
    if (prevEntry === undefined || stableJson(prevEntry) !== stableJson(entry)) {
      out.push({
        table: 'sd_ledger_entries',
        pk: `${meta.userId}:${id}`,
        onConflict: 'user_id,id',
        clientUpdatedAt: meta.clientUpdatedAt,
        row: {
          user_id: meta.userId,
          id,
          settlement_date: entry.settlementDate || '',
          payload: entry,
          updated_by_device: meta.deviceCode,
          client_updated_at: meta.clientUpdatedAt,
          deleted_at: null,
        },
      });
    }
  }
  for (const [id, prevEntry] of prev.ledgerEntries as Map<string, LedgerEntry>) {
    if (!next.ledgerEntries.has(id)) {
      out.push({
        table: 'sd_ledger_entries',
        pk: `${meta.userId}:${id}`,
        onConflict: 'user_id,id',
        clientUpdatedAt: meta.clientUpdatedAt,
        row: {
          user_id: meta.userId,
          id,
          settlement_date: prevEntry?.settlementDate || '',
          payload: prevEntry,
          updated_by_device: meta.deviceCode,
          client_updated_at: meta.clientUpdatedAt,
          deleted_at: meta.clientUpdatedAt,
        },
      });
    }
  }

  diffSimpleMap({ table: 'sd_study_sessions', prev: prev.studySessions, next: next.studySessions, meta, out });
  diffSimpleMap({ table: 'sd_dungeons', prev: prev.dungeons, next: next.dungeons, meta, out });
  diffSimpleMap({ table: 'sd_major_dungeons', prev: prev.majorDungeons, next: next.majorDungeons, meta, out });
  diffSimpleMap({ table: 'sd_daily_logs', prev: prev.dailyLogs, next: next.dailyLogs, meta, out });
  diffSimpleMap({ table: 'sd_todos', prev: prev.todos, next: next.todos, meta, out });

  // Generic records bucket (`sd_records`)
  for (const [key, rec] of next.records) {
    const prevRec = prev.records.get(key);
    if (prevRec === undefined || stableJson(prevRec.payload) !== stableJson(rec.payload)) {
      out.push({
        table: 'sd_records',
        pk: `${meta.userId}:${key}`,
        onConflict: 'user_id,collection,id',
        clientUpdatedAt: meta.clientUpdatedAt,
        row: {
          user_id: meta.userId,
          collection: rec.collection,
          id: rec.id,
          payload: rec.payload,
          updated_by_device: meta.deviceCode,
          client_updated_at: meta.clientUpdatedAt,
          deleted_at: null,
        },
      });
    }
  }
  for (const [key, prevRec] of prev.records) {
    if (!next.records.has(key)) {
      out.push({
        table: 'sd_records',
        pk: `${meta.userId}:${key}`,
        onConflict: 'user_id,collection,id',
        clientUpdatedAt: meta.clientUpdatedAt,
        row: {
          user_id: meta.userId,
          collection: prevRec.collection,
          id: prevRec.id,
          payload: prevRec.payload,
          updated_by_device: meta.deviceCode,
          client_updated_at: meta.clientUpdatedAt,
          deleted_at: meta.clientUpdatedAt,
        },
      });
    }
  }

  return out;
}

export function getOutboxKeyForRow(table: SupabaseSyncTable, row: Record<string, any>): string {
  const userId = String(row?.user_id || '');
  if (table === 'sd_profiles') return `${table}::${userId}`;
  if (table === 'sd_records') return `${table}::${userId}:${row?.collection || ''}:${row?.id || ''}`;
  return `${table}::${userId}:${row?.id || ''}`;
}

/**
 * Echo suppression + Last-Write-Wins guard for incoming Realtime / delta rows.
 */
export function shouldApplyRemoteRow(params: {
  localDeviceCode: string;
  remoteDeviceCode?: string | null;
  remoteClientUpdatedAt?: string | null;
  pendingClientUpdatedAt?: string | null;
  ignoreEcho?: boolean;
}): boolean {
  const {
    localDeviceCode,
    remoteDeviceCode,
    remoteClientUpdatedAt,
    pendingClientUpdatedAt,
    ignoreEcho = true,
  } = params;

  if (ignoreEcho && remoteDeviceCode && localDeviceCode && remoteDeviceCode === localDeviceCode) {
    return false;
  }
  if (pendingClientUpdatedAt) {
    const pendingMs = Date.parse(pendingClientUpdatedAt);
    const remoteMs = remoteClientUpdatedAt ? Date.parse(remoteClientUpdatedAt) : 0;
    if (Number.isFinite(pendingMs) && (!Number.isFinite(remoteMs) || pendingMs >= remoteMs)) {
      return false;
    }
  }
  return true;
}

export function upsertArrayItemById<T extends { id: string }>(
  list: T[] | undefined,
  item: T,
  deleted: boolean
): T[] {
  const base = Array.isArray(list) ? list : [];
  if (deleted) {
    return base.filter((row) => row.id !== item.id);
  }
  const idx = base.findIndex((row) => row.id === item.id);
  if (idx === -1) return [...base, item];
  const next = base.slice();
  next[idx] = item;
  return next;
}

/**
 * Preserves local-only volatile fields (auth session, API keys, WebDAV/Drive
 * credentials, device info) while applying a remote `sd_profiles` row.
 */
export function mergeRemoteProfileIntoState(
  prevState: AppState,
  profileRow: Record<string, any>
): AppState {
  const preserved: Record<string, any> = {};
  const prevRec = prevState as Record<string, any>;
  for (const key of VOLATILE_KEYS) {
    if (prevRec[key] !== undefined) preserved[key] = prevRec[key];
  }

  const remoteProfile =
    profileRow.profile_json && typeof profileRow.profile_json === 'object'
      ? profileRow.profile_json
      : {};

  return {
    ...prevState,
    ...remoteProfile,
    ...preserved,
    syncedPrefs: mergeSyncedPrefs(prevState.syncedPrefs, remoteProfile.syncedPrefs),
    ledgerCategories: Array.isArray(profileRow.ledger_categories)
      ? profileRow.ledger_categories
      : prevState.ledgerCategories,
    tags: Array.isArray(profileRow.tags) ? profileRow.tags : prevState.tags,
    ledgerFavorites: Array.isArray(profileRow.ledger_favorites)
      ? profileRow.ledger_favorites
      : prevState.ledgerFavorites,
    history: prevState.history,
    ledgerEntries: prevState.ledgerEntries,
    dailyLogs: prevState.dailyLogs,
    todayTodos: prevState.todayTodos,
    rewardHistory: prevState.rewardHistory,
    transactionHistory: prevState.transactionHistory,
    workstationLogs: prevState.workstationLogs,
    lastUpdated: profileRow.client_updated_at || profileRow.updated_at || new Date().toISOString(),
  };
}

/**
 * Builds an updated AppState/dungeons/majorDungeons/liveTimer bundle from a
 * full initial snapshot of Supabase tables (used on login / device catch-up).
 */
export function applyTableRowsToLocalBundle(params: {
  prevState: AppState;
  prevDungeons: Dungeon[];
  prevMajorDungeons: MajorDungeon[];
  rowsByTable: Partial<Record<SupabaseSyncTable, Array<Record<string, any>>>>;
  replaceMissing?: boolean;
}): {
  state: AppState;
  dungeons: Dungeon[];
  majorDungeons: MajorDungeon[];
  liveTimer: Record<string, any> | null | undefined;
} {
  const { prevState, prevDungeons, prevMajorDungeons, rowsByTable, replaceMissing = false } = params;
  let nextState: AppState = prevState;
  let nextDungeons = prevDungeons;
  let nextMajorDungeons = prevMajorDungeons;
  let liveTimer: Record<string, any> | null | undefined = undefined;

  const profileRows = rowsByTable.sd_profiles;
  if (profileRows && profileRows.length > 0) {
    const profileRow = profileRows[0];
    nextState = mergeRemoteProfileIntoState(nextState, profileRow);
    liveTimer = profileRow.live_timer_state ?? null;
  }

  const applyEntityTable = <T extends { id: string }>(
    current: T[] | undefined,
    rows: Array<Record<string, any>> | undefined
  ): T[] => {
    if (!rows) return Array.isArray(current) ? current : [];
    if (replaceMissing) {
      return rows.filter((r) => !r.deleted_at && r.payload).map((r) => r.payload as T);
    }
    let acc = Array.isArray(current) ? current : [];
    for (const r of rows) {
      const id = String(r.id || r.payload?.id || '');
      if (!id) continue;
      acc = upsertArrayItemById(acc, (r.payload || { id }) as T, Boolean(r.deleted_at));
    }
    return acc;
  };

  if (rowsByTable.sd_ledger_entries) {
    nextState = {
      ...nextState,
      ledgerEntries: applyEntityTable<LedgerEntry>(nextState.ledgerEntries, rowsByTable.sd_ledger_entries),
    };
  }
  if (rowsByTable.sd_study_sessions) {
    nextState = {
      ...nextState,
      history: applyEntityTable(nextState.history, rowsByTable.sd_study_sessions),
    };
  }
  if (rowsByTable.sd_dungeons) {
    nextDungeons = applyEntityTable(nextDungeons, rowsByTable.sd_dungeons);
  }
  if (rowsByTable.sd_major_dungeons) {
    nextMajorDungeons = applyEntityTable(nextMajorDungeons, rowsByTable.sd_major_dungeons);
  }
  if (rowsByTable.sd_todos) {
    nextState = {
      ...nextState,
      todayTodos: applyEntityTable<TodayTodo>(nextState.todayTodos, rowsByTable.sd_todos),
    };
  }
  if (rowsByTable.sd_daily_logs) {
    const logs: Record<string, DailyLog> = replaceMissing ? {} : { ...(nextState.dailyLogs || {}) };
    for (const r of rowsByTable.sd_daily_logs) {
      const dateStr = String(r.id || '');
      if (!dateStr) continue;
      if (r.deleted_at) delete logs[dateStr];
      else if (r.payload) logs[dateStr] = r.payload as DailyLog;
    }
    nextState = { ...nextState, dailyLogs: logs };
  }
  if (rowsByTable.sd_records) {
    let rewardHistory = replaceMissing ? [] : [...(nextState.rewardHistory || [])];
    let transactionHistory = replaceMissing ? [] : [...(nextState.transactionHistory || [])];
    const workstationLogs: Record<string, any[]> = replaceMissing
      ? {}
      : { ...(nextState.workstationLogs || {}) };

    for (const r of rowsByTable.sd_records) {
      const col = r.collection as RecordCollectionName;
      const id = String(r.id || '');
      if (!id) continue;
      if (col === 'rewardHistory') {
        rewardHistory = upsertArrayItemById(rewardHistory, (r.payload || { id }) as any, Boolean(r.deleted_at));
      } else if (col === 'transactionHistory') {
        transactionHistory = upsertArrayItemById(transactionHistory, (r.payload || { id }) as any, Boolean(r.deleted_at));
      } else if (col === 'workstationLogs') {
        if (r.deleted_at) delete workstationLogs[id];
        else if (Array.isArray(r.payload)) workstationLogs[id] = r.payload;
      }
    }

    nextState = {
      ...nextState,
      rewardHistory,
      transactionHistory,
      workstationLogs,
    };
  }

  return { state: nextState, dungeons: nextDungeons, majorDungeons: nextMajorDungeons, liveTimer };
}

export const CURSOR_OVERLAP_MS = 2 * 60_000;

/**
 * Returns the `updated_at` lower bound for a delta pull, rewinding by
 * `overlapMs` so out-of-order DB commits or minor clock skew can never skip
 * rows. Returns `null` when no valid cursor exists (triggering a full pull).
 */
export function computePullSinceIso(
  cursorIso: string | null | undefined,
  overlapMs = CURSOR_OVERLAP_MS
): string | null {
  if (!cursorIso) return null;
  const ms = Date.parse(cursorIso);
  if (!Number.isFinite(ms)) return null;
  return new Date(Math.max(0, ms - Math.max(0, overlapMs))).toISOString();
}

/**
 * Returns the lexicographically/chronologically newest valid ISO timestamp.
 */
export function pickNewestIso(
  currentIso: string | null | undefined,
  candidateIso: string | null | undefined
): string {
  const curMs = currentIso ? Date.parse(currentIso) : NaN;
  const candMs = candidateIso ? Date.parse(candidateIso) : NaN;
  if (!Number.isFinite(candMs)) return Number.isFinite(curMs) ? String(currentIso) : '';
  if (!Number.isFinite(curMs) || candMs > curMs) return String(candidateIso);
  return String(currentIso);
}

/**
 * Detects PostgREST / Supabase JWT expiration or auth failures so sync can
 * force-refresh the short-lived HS256 token and retry once after sleep.
 */
export function isSupabaseAuthError(message: string | null | undefined): boolean {
  if (!message) return false;
  return /\b(jwt|pgrst301|pgrst302|unauthorized|invalid token|token.*expired|401)\b/i.test(
    message
  );
}

export function chunkArray<T>(items: T[], size = 200): T[][] {
  if (items.length === 0) return [];
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    chunks.push(items.slice(i, i + size));
  }
  return chunks;
}
