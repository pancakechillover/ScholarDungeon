import { useCallback, useEffect, useRef, useState } from 'react';
import type { RealtimeChannel, SupabaseClient } from '@supabase/supabase-js';
import type { AppState, Dungeon, MajorDungeon } from '../types';
import { getDeviceCode } from '../lib/utils';
import {
  clearCachedSupabaseJwt,
  createAuthedSupabaseClient,
  getCachedSupabaseJwtValue,
  getOrRefreshSupabaseJwt,
  getSupabaseEnvConfig,
} from '../lib/supabaseClient';
import {
  SUPABASE_SYNC_TABLES,
  applyTableRowsToLocalBundle,
  buildCanonicalSyncState,
  chunkArray,
  computePullSinceIso,
  diffSyncSnapshots,
  getOutboxKeyForRow,
  isSupabaseAuthError,
  mergeRemoteProfileIntoState,
  pickNewestIso,
  shouldApplyRemoteRow,
  upsertArrayItemById,
  type CanonicalSyncState,
  type RecordCollectionName,
  type SupabaseRowMutation,
  type SupabaseSyncTable,
} from '../utils/supabaseSyncMap';
import {
  clearOutbox,
  flushOutboxWithKeepalive,
  listMemoryOutboxRecords,
  listOutboxMutations,
  putOutboxMutations,
  removeOutboxKeys,
  type OutboxRecord,
} from '../utils/supabaseOutbox';
import {
  extractLiveTimerSnapshot,
  persistAndApplyLiveTimer,
  type LiveTimerSnapshot,
} from '../utils/liveTimerSync';
import { useTimerStore } from './useTimerStore';

export type RealtimeSyncMode =
  | 'disabled'
  | 'needs_migration'
  | 'connecting'
  | 'live'
  | 'offline'
  | 'error';

export interface SupabaseRealtimeStatus {
  configured: boolean;
  mode: RealtimeSyncMode;
  isActive: boolean;
  isMigrating: boolean;
  /** True once the initial connect/pull attempt finishes (or when disabled). */
  initialPullDone: boolean;
  queuedCount: number;
  lastRealtimeAt: string | null;
  lastError: string | null;
  migrateToSupabase: () => Promise<void>;
  retry: () => Promise<void>;
  flushNow: (keepalive?: boolean) => Promise<void>;
  enqueueCurrentState: () => void;
}

const LOCAL_DIFF_DEBOUNCE_MS = 180;
const MIGRATION_FLAG_PREFIX = 'sd_rt_migrated_';
const PULL_PAGE_SIZE = 1000;
const PULL_MAX_PAGES = 50;
const RECONCILE_INTERVAL_MS = 45_000;
const FOCUS_PULL_MIN_GAP_MS = 3_000;

function getLegacyCursorStorageKey(userId: string): string {
  return `sd_rt_cursor_${userId}`;
}

function getCursorStorageKey(userId: string): string {
  return `sd_rt_cursor_v2_${userId}`;
}

function readLegacyCursor(userId: string): string | null {
  try {
    return localStorage.getItem(getLegacyCursorStorageKey(userId));
  } catch {
    return null;
  }
}

function clearLegacyCursor(userId: string): void {
  try {
    localStorage.removeItem(getLegacyCursorStorageKey(userId));
  } catch {}
}

function readStoredCursor(userId: string): string | null {
  try {
    return localStorage.getItem(getCursorStorageKey(userId));
  } catch {
    return null;
  }
}

function writeStoredCursor(userId: string, iso: string): void {
  try {
    localStorage.setItem(getCursorStorageKey(userId), iso);
  } catch {}
}

function hasLocalMigrationFlag(userId: string): boolean {
  try {
    return localStorage.getItem(`${MIGRATION_FLAG_PREFIX}${userId}`) === 'true';
  } catch {
    return false;
  }
}

async function fetchAllRowsForTable(params: {
  client: SupabaseClient;
  table: SupabaseSyncTable;
  userId: string;
  sinceIso: string | null;
}): Promise<{ data: Array<Record<string, any>>; error: { message: string } | null }> {
  const { client, table, userId, sinceIso } = params;
  const allRows: Array<Record<string, any>> = [];
  for (let page = 0; page < PULL_MAX_PAGES; page++) {
    const from = page * PULL_PAGE_SIZE;
    const to = from + PULL_PAGE_SIZE - 1;
    let query = client.from(table).select('*').eq('user_id', userId);
    if (sinceIso) {
      query = query.gte('updated_at', sinceIso);
    }
    if (table === 'sd_profiles') {
      query = query.order('user_id', { ascending: true });
    } else if (table === 'sd_records') {
      query = query
        .order('updated_at', { ascending: true })
        .order('collection', { ascending: true })
        .order('id', { ascending: true });
    } else {
      query = query.order('updated_at', { ascending: true }).order('id', { ascending: true });
    }
    const { data, error } = await query.range(from, to);
    if (error) return { data: allRows, error: { message: error.message } };
    const chunk = (data as Array<Record<string, any>> | null) || [];
    allRows.push(...chunk);
    if (chunk.length < PULL_PAGE_SIZE) break;
  }
  return { data: allRows, error: null };
}

export function useSupabaseRealtimeSync(params: {
  state: AppState;
  setState: React.Dispatch<React.SetStateAction<AppState>>;
  dungeons: Dungeon[];
  setDungeons: React.Dispatch<React.SetStateAction<Dungeon[]>>;
  majorDungeons: MajorDungeon[];
  setMajorDungeons: React.Dispatch<React.SetStateAction<MajorDungeon[]>>;
  onNotice?: (message: string) => void;
  onRemoteLiveTimerApplied?: (snapshot: LiveTimerSnapshot) => void;
}): SupabaseRealtimeStatus {
  const {
    state,
    setState,
    dungeons,
    setDungeons,
    majorDungeons,
    setMajorDungeons,
    onNotice,
    onRemoteLiveTimerApplied,
  } = params;

  const envConfig = getSupabaseEnvConfig();
  const configured = Boolean(envConfig);
  const sessionToken = state.account?.token || '';
  const userId = state.account?.userId || '';
  const deviceCode = getDeviceCode();

  const [mode, setMode] = useState<RealtimeSyncMode>('disabled');
  const [isMigrating, setIsMigrating] = useState(false);
  const [initialPullDone, setInitialPullDone] = useState(false);
  const [queuedCount, setQueuedCount] = useState(0);
  const [lastRealtimeAt, setLastRealtimeAt] = useState<string | null>(null);
  const [lastError, setLastError] = useState<string | null>(null);

  const clientRef = useRef<SupabaseClient | null>(null);
  const channelRef = useRef<RealtimeChannel | null>(null);
  const baselineRef = useRef<CanonicalSyncState | null>(null);
  const flushInFlightRef = useRef(false);
  const pullInFlightRef = useRef(false);
  const lastFocusPullAtRef = useRef(0);
  const diffTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const connectNonceRef = useRef(0);
  const hasSubscribedOnceRef = useRef(false);
  const migrateRef = useRef<(() => Promise<void>) | null>(null);
  const activeModeRef = useRef<RealtimeSyncMode>('disabled');
  activeModeRef.current = mode;

  const latestRef = useRef({
    state,
    dungeons,
    majorDungeons,
    sessionToken,
    userId,
    onNotice,
    onRemoteLiveTimerApplied,
  });
  latestRef.current = {
    state,
    dungeons,
    majorDungeons,
    sessionToken,
    userId,
    onNotice,
    onRemoteLiveTimerApplied,
  };

  const applyRemoteLiveTimer = useCallback((rawTimer: any) => {
    if (!rawTimer || typeof rawTimer !== 'object') return;
    const applied = persistAndApplyLiveTimer(rawTimer, localStorage, (snap) => {
      useTimerStore.setState({
        timerMode: snap.timerMode,
        stopwatch: snap.stopwatch,
        runStartTime: snap.runStartTime,
        pausedAt: snap.pausedAt,
        remainingMs: snap.remainingMs,
        timeLeft: snap.timeLeft,
        studyNote: snap.studyNote,
        sessionNotes: snap.sessionNotes,
        pauseReason: snap.pauseReason,
        distractions: snap.distractions,
      });
    });
    if (applied) {
      latestRef.current.onRemoteLiveTimerApplied?.(applied);
    }
  }, []);

  const refreshBaselineFromLatest = useCallback(() => {
    const cur = latestRef.current;
    baselineRef.current = buildCanonicalSyncState({
      state: cur.state,
      dungeons: cur.dungeons,
      majorDungeons: cur.majorDungeons,
      liveTimer: extractLiveTimerSnapshot(useTimerStore.getState()),
    });
  }, []);

  const updateQueuedCount = useCallback(async () => {
    const items = await listOutboxMutations();
    setQueuedCount(items.length);
    return items;
  }, []);

  const refreshSupabaseToken = useCallback(
    async (client: SupabaseClient | null) => {
      clearCachedSupabaseJwt();
      const cur = latestRef.current;
      const res = await getOrRefreshSupabaseJwt(cur.sessionToken, cur.userId, true);
      if (res.kind === 'ok' && client) {
        try {
          client.realtime.setAuth(res.token);
        } catch {}
      }
      return res;
    },
    []
  );

  const flushOutbox = useCallback(
    async (keepalive = false, allowAuthRetry = true) => {
      if (!envConfig || !userId || !sessionToken) return;
      if (keepalive) {
        const jwt = getCachedSupabaseJwtValue();
        const memItems = listMemoryOutboxRecords();
        if (jwt && memItems.length > 0) {
          flushOutboxWithKeepalive({
            url: envConfig.url,
            anonKey: envConfig.anonKey,
            jwt,
            records: memItems,
          });
        }
        return;
      }

      const items = await listOutboxMutations();
      setQueuedCount(items.length);
      if (items.length === 0) return;

      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        setMode((prev) => (prev === 'live' ? 'offline' : prev));
        return;
      }
      if (flushInFlightRef.current) return;
      const client = clientRef.current;
      if (!client) return;

      flushInFlightRef.current = true;
      let shouldRetryAfterAuth = false;
      try {
        const grouped = new Map<
          string,
          { table: SupabaseSyncTable; onConflict: string; records: OutboxRecord[] }
        >();
        for (const rec of items) {
          const gk = `${rec.table}|${rec.onConflict}`;
          let g = grouped.get(gk);
          if (!g) {
            g = { table: rec.table, onConflict: rec.onConflict, records: [] };
            grouped.set(gk, g);
          }
          g.records.push(rec);
        }

        const sentKeys: string[] = [];
        let firstError: string | null = null;
        for (const group of grouped.values()) {
          for (const batch of chunkArray(group.records, 200)) {
            const { error } = await client
              .from(group.table)
              .upsert(
                batch.map((r) => r.row),
                { onConflict: group.onConflict }
              );
            if (error) {
              firstError = error.message;
              break;
            }
            for (const rec of batch) sentKeys.push(rec.key);
          }
          if (firstError) break;
        }

        if (sentKeys.length > 0) {
          await removeOutboxKeys(sentKeys);
          const nowIso = new Date().toISOString();
          setLastRealtimeAt(nowIso);
          // Do NOT advance the remote pull cursor (`sd_rt_cursor_v2_*`) here:
          // uploading with the local client clock would skip concurrent or
          // earlier server rows written by other devices.
        }

        const remaining = await listOutboxMutations();
        setQueuedCount(remaining.length);

        if (firstError) {
          if (allowAuthRetry && isSupabaseAuthError(firstError)) {
            const refreshed = await refreshSupabaseToken(client);
            if (refreshed.kind === 'ok') {
              shouldRetryAfterAuth = true;
              return;
            }
          }
          setLastError(firstError);
          if (typeof navigator !== 'undefined' && navigator.onLine === false) {
            setMode('offline');
          }
        } else {
          setLastError(null);
          if (activeModeRef.current === 'offline') {
            setMode('live');
          }
          try {
            localStorage.setItem('scholars_dungeon_unsynced', 'false');
          } catch {}
        }
      } catch (err: any) {
        if (allowAuthRetry && isSupabaseAuthError(err?.message)) {
          const refreshed = await refreshSupabaseToken(client);
          if (refreshed.kind === 'ok') {
            shouldRetryAfterAuth = true;
            return;
          }
        }
        setLastError(err?.message || 'Supabase flush failed.');
        if (typeof navigator !== 'undefined' && navigator.onLine === false) {
          setMode('offline');
        }
      } finally {
        flushInFlightRef.current = false;
      }

      if (shouldRetryAfterAuth) {
        await flushOutbox(false, false);
      }
    },
    [envConfig, userId, sessionToken, refreshSupabaseToken]
  );

  const runTablePull = useCallback(
    async (
      client: SupabaseClient,
      targetUserId: string,
      cursorIso: string | null,
      options?: { preserveLocalMissing?: boolean; allowAuthRetry?: boolean }
    ) => {
      if (pullInFlightRef.current) return false;
      pullInFlightRef.current = true;
      const allowAuthRetry = options?.allowAuthRetry !== false;
      const pullSinceIso = computePullSinceIso(cursorIso);
      let shouldRetryAfterAuth = false;

      try {
        const results = await Promise.all(
          SUPABASE_SYNC_TABLES.map(async (table) => {
            const res = await fetchAllRowsForTable({
              client,
              table,
              userId: targetUserId,
              sinceIso: pullSinceIso,
            });
            return { table, ...res };
          })
        );

        const authErr = results.find((r) => r.error && isSupabaseAuthError(r.error.message));
        if (authErr && allowAuthRetry) {
          const refreshed = await refreshSupabaseToken(client);
          if (refreshed.kind === 'ok') {
            shouldRetryAfterAuth = true;
            return false;
          }
        }

        // Re-read the outbox AFTER the network pull finishes so any local edit
        // made while the pull was in flight is never overwritten by an older row.
        const pending = await listOutboxMutations();
        const pendingMap = new Map<string, string>();
        for (const rec of pending) {
          pendingMap.set(rec.key, rec.clientUpdatedAt);
        }

        const rowsByTable: Partial<Record<SupabaseSyncTable, Array<Record<string, any>>>> = {};
        let newestServerIso = cursorIso || '';

        for (const res of results) {
          if (res.error) throw new Error(`${res.table}: ${res.error.message}`);
          const filtered: Array<Record<string, any>> = [];
          for (const row of res.data || []) {
            newestServerIso = pickNewestIso(newestServerIso, row.updated_at);
            const key = getOutboxKeyForRow(res.table, row);
            const allow = shouldApplyRemoteRow({
              localDeviceCode: deviceCode,
              remoteDeviceCode: row.updated_by_device,
              remoteClientUpdatedAt: row.client_updated_at,
              pendingClientUpdatedAt: pendingMap.get(key),
              ignoreEcho: Boolean(pullSinceIso),
            });
            if (allow) filtered.push(row);
          }
          if (filtered.length > 0) {
            rowsByTable[res.table] = filtered;
          }
        }

        const hasAnyChanges = Object.keys(rowsByTable).length > 0;
        if (hasAnyChanges) {
          const cur = latestRef.current;
          const nextBundle = applyTableRowsToLocalBundle({
            prevState: cur.state,
            prevDungeons: cur.dungeons,
            prevMajorDungeons: cur.majorDungeons,
            rowsByTable,
            replaceMissing:
              !pullSinceIso && !options?.preserveLocalMissing && pending.length === 0,
          });

          setState(nextBundle.state);
          setDungeons(nextBundle.dungeons);
          setMajorDungeons(nextBundle.majorDungeons);

          if (nextBundle.liveTimer !== undefined) {
            applyRemoteLiveTimer(nextBundle.liveTimer);
          }

          const effectiveLiveTimer =
            nextBundle.liveTimer !== undefined
              ? nextBundle.liveTimer
              : extractLiveTimerSnapshot(useTimerStore.getState());
          baselineRef.current = buildCanonicalSyncState({
            state: nextBundle.state,
            dungeons: nextBundle.dungeons,
            majorDungeons: nextBundle.majorDungeons,
            liveTimer: effectiveLiveTimer,
          });
          const nowIso = new Date().toISOString();
          setLastRealtimeAt(nowIso);
          try {
            localStorage.setItem('scholars_dungeon_unsynced', pending.length > 0 ? 'true' : 'false');
          } catch {}
        } else if (!baselineRef.current) {
          refreshBaselineFromLatest();
        }

        if (newestServerIso) {
          writeStoredCursor(targetUserId, newestServerIso);
        }
        return hasAnyChanges;
      } finally {
        pullInFlightRef.current = false;
        if (shouldRetryAfterAuth) {
          await runTablePull(client, targetUserId, cursorIso, {
            preserveLocalMissing: options?.preserveLocalMissing,
            allowAuthRetry: false,
          });
        }
      }
    },
    [
      deviceCode,
      setState,
      setDungeons,
      setMajorDungeons,
      applyRemoteLiveTimer,
      refreshBaselineFromLatest,
      refreshSupabaseToken,
    ]
  );

  const handleRealtimeChange = useCallback(
    async (table: SupabaseSyncTable, payload: any) => {
      const row = (payload?.new && Object.keys(payload.new).length > 0 ? payload.new : payload?.old) as
        | Record<string, any>
        | undefined;
      if (!row) return;

      const isDeleteEvent = payload?.eventType === 'DELETE';
      const deleted = isDeleteEvent || Boolean(row.deleted_at);
      const key = getOutboxKeyForRow(table, row);
      const pending = await listOutboxMutations();
      const pendingRec = pending.find((p) => p.key === key);

      const allow = shouldApplyRemoteRow({
        localDeviceCode: deviceCode,
        remoteDeviceCode: row.updated_by_device,
        remoteClientUpdatedAt: row.client_updated_at,
        pendingClientUpdatedAt: pendingRec?.clientUpdatedAt,
        ignoreEcho: true,
      });
      if (!allow) return;

      const cur = latestRef.current;
      let nextState = cur.state;
      let nextDungeons = cur.dungeons;
      let nextMajorDungeons = cur.majorDungeons;
      let nextLiveTimer: any = extractLiveTimerSnapshot(useTimerStore.getState());

      if (table === 'sd_profiles') {
        if (deleted) return;
        nextState = mergeRemoteProfileIntoState(cur.state, row);
        setState(nextState);
        if (row.live_timer_state !== undefined) {
          nextLiveTimer = row.live_timer_state;
          applyRemoteLiveTimer(row.live_timer_state);
        }
      } else if (table === 'sd_ledger_entries') {
        const id = String(row.id || row.payload?.id || '');
        if (!id) return;
        nextState = {
          ...cur.state,
          ledgerEntries: upsertArrayItemById(cur.state.ledgerEntries, (row.payload || { id }) as any, deleted),
        };
        setState(nextState);
      } else if (table === 'sd_study_sessions') {
        const id = String(row.id || row.payload?.id || '');
        if (!id) return;
        nextState = {
          ...cur.state,
          history: upsertArrayItemById(cur.state.history, (row.payload || { id }) as any, deleted),
        };
        setState(nextState);
      } else if (table === 'sd_dungeons') {
        const id = String(row.id || row.payload?.id || '');
        if (!id) return;
        nextDungeons = upsertArrayItemById(cur.dungeons, (row.payload || { id }) as any, deleted);
        setDungeons(nextDungeons);
      } else if (table === 'sd_major_dungeons') {
        const id = String(row.id || row.payload?.id || '');
        if (!id) return;
        nextMajorDungeons = upsertArrayItemById(cur.majorDungeons, (row.payload || { id }) as any, deleted);
        setMajorDungeons(nextMajorDungeons);
      } else if (table === 'sd_daily_logs') {
        const dateStr = String(row.id || '');
        if (!dateStr) return;
        const nextLogs = { ...(cur.state.dailyLogs || {}) };
        if (deleted) delete nextLogs[dateStr];
        else if (row.payload) nextLogs[dateStr] = row.payload;
        nextState = { ...cur.state, dailyLogs: nextLogs };
        setState(nextState);
      } else if (table === 'sd_todos') {
        const id = String(row.id || row.payload?.id || '');
        if (!id) return;
        nextState = {
          ...cur.state,
          todayTodos: upsertArrayItemById(cur.state.todayTodos, (row.payload || { id }) as any, deleted),
        };
        setState(nextState);
      } else if (table === 'sd_records') {
        const col = row.collection as RecordCollectionName;
        const id = String(row.id || '');
        if (!id) return;
        if (col === 'rewardHistory') {
          nextState = {
            ...cur.state,
            rewardHistory: upsertArrayItemById(cur.state.rewardHistory, (row.payload || { id }) as any, deleted),
          };
          setState(nextState);
        } else if (col === 'transactionHistory') {
          nextState = {
            ...cur.state,
            transactionHistory: upsertArrayItemById(
              cur.state.transactionHistory,
              (row.payload || { id }) as any,
              deleted
            ),
          };
          setState(nextState);
        } else if (col === 'workstationLogs') {
          const nextLogs = { ...(cur.state.workstationLogs || {}) };
          if (deleted) delete nextLogs[id];
          else if (Array.isArray(row.payload)) nextLogs[id] = row.payload;
          nextState = { ...cur.state, workstationLogs: nextLogs };
          setState(nextState);
        }
      }

      baselineRef.current = buildCanonicalSyncState({
        state: nextState,
        dungeons: nextDungeons,
        majorDungeons: nextMajorDungeons,
        liveTimer: nextLiveTimer,
      });
      // Do NOT advance `sd_rt_cursor_v2_*` on a single Realtime event: a missed
      // earlier event from a drop/sleep would otherwise be skipped by future pulls.
      setLastRealtimeAt(new Date().toISOString());
    },
    [deviceCode, setState, setDungeons, setMajorDungeons, applyRemoteLiveTimer]
  );

  const teardownChannel = useCallback(() => {
    if (channelRef.current && clientRef.current) {
      clientRef.current.removeChannel(channelRef.current).catch(() => {});
    }
    channelRef.current = null;
    hasSubscribedOnceRef.current = false;
  }, []);

  const subscribeChannel = useCallback(
    (client: SupabaseClient, targetUserId: string) => {
      teardownChannel();
      const channel = client.channel(`sd-sync:${targetUserId}`);
      for (const table of SUPABASE_SYNC_TABLES) {
        channel.on(
          'postgres_changes',
          {
            event: '*',
            schema: 'public',
            table,
            filter: `user_id=eq.${targetUserId}`,
          },
          (payload) => {
            void handleRealtimeChange(table, payload);
          }
        );
      }
      channel.subscribe((status) => {
        if (status === 'SUBSCRIBED') {
          setMode('live');
          setLastError(null);
          if (hasSubscribedOnceRef.current) {
            // Reconnected after drop/sleep: replay offline queue then delta-pull missed rows.
            void flushOutbox(false).then(() =>
              runTablePull(client, targetUserId, readStoredCursor(targetUserId)).catch(() => {})
            );
          }
          hasSubscribedOnceRef.current = true;
        } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
          if (typeof navigator !== 'undefined' && navigator.onLine === false) {
            setMode('offline');
          } else {
            setMode('error');
            setLastError(`Realtime channel status: ${status}`);
          }
        }
      });
      channelRef.current = channel;
    },
    [teardownChannel, handleRealtimeChange, flushOutbox, runTablePull]
  );

  const connect = useCallback(async () => {
    const nonce = ++connectNonceRef.current;
    if (!envConfig || !sessionToken || !userId) {
      teardownChannel();
      clientRef.current = null;
      baselineRef.current = null;
      clearCachedSupabaseJwt();
      setMode('disabled');
      setLastError(null);
      setInitialPullDone(true);
      return;
    }

    setMode('connecting');
    setLastError(null);

    const tokenRes = await getOrRefreshSupabaseJwt(sessionToken, userId);
    if (nonce !== connectNonceRef.current) return;

    if (tokenRes.kind === 'disabled') {
      setMode('disabled');
      setInitialPullDone(true);
      return;
    }
    if (tokenRes.kind === 'error') {
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        setMode('offline');
      } else {
        setMode('error');
        setLastError(tokenRes.message);
      }
      setInitialPullDone(true);
      return;
    }

    const client = createAuthedSupabaseClient(envConfig, async () => {
      const cur = latestRef.current;
      const r = await getOrRefreshSupabaseJwt(cur.sessionToken, cur.userId);
      if (r.kind === 'ok') return r.token;
      return null;
    });
    clientRef.current = client;
    try {
      client.realtime.setAuth(tokenRes.token);
    } catch {}

    try {
      const { data: profileRow, error } = await client
        .from('sd_profiles')
        .select('user_id, updated_at')
        .eq('user_id', userId)
        .maybeSingle();

      if (nonce !== connectNonceRef.current) return;
      if (error) throw new Error(error.message);

      if (!profileRow) {
        try {
          localStorage.removeItem(`${MIGRATION_FLAG_PREFIX}${userId}`);
        } catch {}
        setMode('needs_migration');
        await updateQueuedCount();
        setInitialPullDone(true);
        return;
      }

      try {
        localStorage.setItem(`${MIGRATION_FLAG_PREFIX}${userId}`, 'true');
      } catch {}

      // After restoring a backup (from Cloud History or Local IndexedDB), push
      // the restored local snapshot to Supabase so other devices adopt it
      // rather than having the pull overwrite the user's deliberate restore.
      const pendingRestoreKey = `sd_rt_restore_push_${userId}`;
      let needsRestorePush = false;
      try {
        needsRestorePush = localStorage.getItem(pendingRestoreKey) === 'true';
      } catch {}
      if (needsRestorePush) {
        try {
          localStorage.removeItem(pendingRestoreKey);
        } catch {}
        if (migrateRef.current) {
          await migrateRef.current();
          return;
        }
      }

      // Flush offline edits queued on this device BEFORE adopting remote rows.
      await flushOutbox(false);
      // One-time safe full merge when upgrading from the old client-clock cursor
      // (`sd_rt_cursor_*`) to `sd_rt_cursor_v2_*` so previously skipped rows from
      // other devices (e.g. iOS Ledger entries) are immediately recovered.
      const v2Cursor = readStoredCursor(userId);
      const hadLegacyCursor = Boolean(readLegacyCursor(userId));
      await runTablePull(client, userId, v2Cursor, {
        preserveLocalMissing: !v2Cursor && hadLegacyCursor,
      });
      if (!v2Cursor && hadLegacyCursor) {
        clearLegacyCursor(userId);
      }
      if (nonce !== connectNonceRef.current) return;
      subscribeChannel(client, userId);
      await updateQueuedCount();
      setInitialPullDone(true);
    } catch (err: any) {
      if (nonce !== connectNonceRef.current) return;
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        setMode('offline');
      } else {
        setMode('error');
        setLastError(err?.message || 'Failed to connect to Supabase Realtime.');
      }
      setInitialPullDone(true);
    }
  }, [envConfig, sessionToken, userId, teardownChannel, flushOutbox, runTablePull, subscribeChannel, updateQueuedCount]);

  useEffect(() => {
    setInitialPullDone(false);
    void connect();
    return () => {
      connectNonceRef.current++;
      teardownChannel();
    };
  }, [userId, sessionToken, configured]);

  // Clear local outbox when user signs out
  useEffect(() => {
    if (!sessionToken || !userId) {
      void clearOutbox().then(() => setQueuedCount(0));
    }
  }, [sessionToken, userId]);

  const enqueueCurrentState = useCallback(() => {
    if (!userId || !sessionToken) return;
    const isKnownMigrated =
      activeModeRef.current === 'live' ||
      activeModeRef.current === 'offline' ||
      hasLocalMigrationFlag(userId);
    if (!isKnownMigrated) return;
    if (!baselineRef.current) {
      refreshBaselineFromLatest();
      return;
    }

    const cur = latestRef.current;
    const nextCanonical = buildCanonicalSyncState({
      state: cur.state,
      dungeons: cur.dungeons,
      majorDungeons: cur.majorDungeons,
      liveTimer: extractLiveTimerSnapshot(useTimerStore.getState()),
    });
    const muts = diffSyncSnapshots(baselineRef.current, nextCanonical, {
      userId: cur.userId,
      deviceCode,
      clientUpdatedAt: new Date().toISOString(),
    });
    if (muts.length === 0) return;

    baselineRef.current = nextCanonical;
    try {
      localStorage.setItem('scholars_dungeon_unsynced', 'true');
    } catch {}
    const canFlushNow =
      activeModeRef.current === 'live' || activeModeRef.current === 'offline';
    void putOutboxMutations(muts)
      .then(() => updateQueuedCount())
      .then(() => {
        if (canFlushNow) return flushOutbox(false);
      });
  }, [userId, sessionToken, deviceCode, refreshBaselineFromLatest, updateQueuedCount, flushOutbox]);

  // Watch local state/collections whenever Realtime is active or temporarily disconnected/errored
  // after initial migration, so offline/error edits queue safely in IndexedDB instead of being lost.
  useEffect(() => {
    const canTrack = mode === 'live' || mode === 'offline' || (mode === 'error' && hasLocalMigrationFlag(userId));
    if (!canTrack) return;
    if (diffTimerRef.current) clearTimeout(diffTimerRef.current);
    diffTimerRef.current = setTimeout(() => {
      diffTimerRef.current = null;
      enqueueCurrentState();
    }, LOCAL_DIFF_DEBOUNCE_MS);
    return () => {
      if (diffTimerRef.current) {
        clearTimeout(diffTimerRef.current);
        diffTimerRef.current = null;
      }
    };
  }, [state, dungeons, majorDungeons, mode, userId, enqueueCurrentState]);

  // Watch live timer changes (start/pause/resume/stop/notes) while Realtime is active
  useEffect(() => {
    if (mode !== 'live' && mode !== 'offline') return;
    const unsub = useTimerStore.subscribe(() => {
      if (diffTimerRef.current) clearTimeout(diffTimerRef.current);
      diffTimerRef.current = setTimeout(() => {
        diffTimerRef.current = null;
        enqueueCurrentState();
      }, LOCAL_DIFF_DEBOUNCE_MS);
    });
    return () => unsub();
  }, [mode, enqueueCurrentState]);

  // Flush queued rows on backgrounding / tab close (`keepalive`), catch up on resume/focus,
  // and run a gentle reconciliation pull so devices never stay out of sync after silent drops.
  useEffect(() => {
    if (!configured || !userId || !sessionToken) return;
    const triggerCatchUp = () => {
      if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
      if (activeModeRef.current === 'error') {
        void connect();
        return;
      }
      if (
        clientRef.current &&
        (activeModeRef.current === 'live' || activeModeRef.current === 'offline')
      ) {
        void flushOutbox(false).then(() =>
          runTablePull(clientRef.current!, userId, readStoredCursor(userId)).catch(() => {})
        );
      }
    };
    const onHiddenOrExit = () => {
      if (typeof window !== 'undefined' && window.__sdSuspendStorageFlush) return;
      const canQueue =
        activeModeRef.current === 'live' ||
        activeModeRef.current === 'offline' ||
        (activeModeRef.current === 'error' && hasLocalMigrationFlag(userId));
      if (!canQueue) return;
      if (diffTimerRef.current) {
        clearTimeout(diffTimerRef.current);
        diffTimerRef.current = null;
      }
      enqueueCurrentState();
      void flushOutbox(true);
    };
    const onVisibility = () => {
      if (document.hidden) {
        onHiddenOrExit();
      } else {
        triggerCatchUp();
      }
    };
    const onFocus = () => {
      const now = Date.now();
      if (now - lastFocusPullAtRef.current < FOCUS_PULL_MIN_GAP_MS) return;
      lastFocusPullAtRef.current = now;
      triggerCatchUp();
    };
    const onOnline = () => {
      if (activeModeRef.current === 'offline' || activeModeRef.current === 'error') {
        void connect();
      } else {
        triggerCatchUp();
      }
    };
    const onOffline = () => {
      if (activeModeRef.current === 'live') setMode('offline');
    };

    const reconcileTimer = window.setInterval(() => {
      if (document.hidden) return;
      triggerCatchUp();
    }, RECONCILE_INTERVAL_MS);

    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('focus', onFocus);
    window.addEventListener('pagehide', onHiddenOrExit);
    window.addEventListener('beforeunload', onHiddenOrExit);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.clearInterval(reconcileTimer);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('focus', onFocus);
      window.removeEventListener('pagehide', onHiddenOrExit);
      window.removeEventListener('beforeunload', onHiddenOrExit);
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, [configured, userId, sessionToken, enqueueCurrentState, flushOutbox, runTablePull, connect]);

  const migrateToSupabase = useCallback(async () => {
    if (!envConfig || !sessionToken || !userId) return;
    setIsMigrating(true);
    setLastError(null);
    try {
      const tokenRes = await getOrRefreshSupabaseJwt(sessionToken, userId, true);
      if (tokenRes.kind !== 'ok') {
        throw new Error(tokenRes.kind === 'disabled' ? 'Supabase JWT secret is not configured on the server.' : tokenRes.message);
      }
      const client =
        clientRef.current ||
        createAuthedSupabaseClient(envConfig, async () => {
          const r = await getOrRefreshSupabaseJwt(latestRef.current.sessionToken, latestRef.current.userId);
          return r.kind === 'ok' ? r.token : null;
        });
      clientRef.current = client;
      try {
        client.realtime.setAuth(tokenRes.token);
      } catch {}

      const cur = latestRef.current;
      const nowIso = new Date().toISOString();
      const canonical = buildCanonicalSyncState({
        state: cur.state,
        dungeons: cur.dungeons,
        majorDungeons: cur.majorDungeons,
        liveTimer: extractLiveTimerSnapshot(useTimerStore.getState()),
      });
      const allMutations = diffSyncSnapshots(null, canonical, {
        userId: cur.userId,
        deviceCode,
        clientUpdatedAt: nowIso,
      });

      const grouped = new Map<string, { table: SupabaseSyncTable; onConflict: string; rows: SupabaseRowMutation[] }>();
      for (const m of allMutations) {
        const gk = `${m.table}|${m.onConflict}`;
        let g = grouped.get(gk);
        if (!g) {
          g = { table: m.table, onConflict: m.onConflict, rows: [] };
          grouped.set(gk, g);
        }
        g.rows.push(m);
      }

      let serverCursor = '';
      for (const group of grouped.values()) {
        for (const batch of chunkArray(group.rows, 200)) {
          const query = client
            .from(group.table)
            .upsert(
              batch.map((b) => b.row),
              { onConflict: group.onConflict }
            );
          const { data: returned, error } =
            group.table === 'sd_profiles' ? await query.select('updated_at') : await query;
          if (error) throw new Error(`${group.table}: ${error.message}`);
          if (group.table === 'sd_profiles' && Array.isArray(returned) && returned[0]?.updated_at) {
            serverCursor = String(returned[0].updated_at);
          }
        }
      }

      baselineRef.current = canonical;
      await clearOutbox();
      setQueuedCount(0);
      if (serverCursor) {
        writeStoredCursor(userId, serverCursor);
      } else {
        try {
          localStorage.removeItem(getCursorStorageKey(userId));
        } catch {}
      }
      setLastRealtimeAt(new Date().toISOString());
      try {
        localStorage.setItem(`${MIGRATION_FLAG_PREFIX}${userId}`, 'true');
        localStorage.setItem('scholars_dungeon_unsynced', 'false');
      } catch {}
      subscribeChannel(client, userId);
      cur.onNotice?.('Realtime Sync enabled');
    } catch (err: any) {
      setLastError(err?.message || 'Migration failed.');
      setMode('error');
    } finally {
      setIsMigrating(false);
    }
  }, [envConfig, sessionToken, userId, deviceCode, subscribeChannel]);

  migrateRef.current = migrateToSupabase;

  return {
    configured,
    mode,
    isActive: mode === 'live' || mode === 'offline' || mode === 'connecting',
    isMigrating,
    initialPullDone,
    queuedCount,
    lastRealtimeAt,
    lastError,
    migrateToSupabase,
    retry: connect,
    flushNow: flushOutbox,
    enqueueCurrentState,
  };
}
