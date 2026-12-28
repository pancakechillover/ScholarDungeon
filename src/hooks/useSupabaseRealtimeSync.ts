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
  diffSyncSnapshots,
  getOutboxKeyForRow,
  mergeRemoteProfileIntoState,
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

function getCursorStorageKey(userId: string): string {
  return `sd_rt_cursor_${userId}`;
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
  const [queuedCount, setQueuedCount] = useState(0);
  const [lastRealtimeAt, setLastRealtimeAt] = useState<string | null>(null);
  const [lastError, setLastError] = useState<string | null>(null);

  const clientRef = useRef<SupabaseClient | null>(null);
  const channelRef = useRef<RealtimeChannel | null>(null);
  const baselineRef = useRef<CanonicalSyncState | null>(null);
  const flushInFlightRef = useRef(false);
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

  const flushOutbox = useCallback(
    async (keepalive = false) => {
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
          writeStoredCursor(userId, nowIso);
        }

        const remaining = await listOutboxMutations();
        setQueuedCount(remaining.length);

        if (firstError) {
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
        setLastError(err?.message || 'Supabase flush failed.');
        if (typeof navigator !== 'undefined' && navigator.onLine === false) {
          setMode('offline');
        }
      } finally {
        flushInFlightRef.current = false;
      }
    },
    [envConfig, userId, sessionToken]
  );

  const runTablePull = useCallback(
    async (client: SupabaseClient, targetUserId: string, sinceIso: string | null) => {
      const pending = await listOutboxMutations();
      const pendingMap = new Map<string, string>();
      for (const rec of pending) {
        pendingMap.set(rec.key, rec.clientUpdatedAt);
      }

      const rowsByTable: Partial<Record<SupabaseSyncTable, Array<Record<string, any>>>> = {};
      let newestServerIso = sinceIso || '';

      const results = await Promise.all(
        SUPABASE_SYNC_TABLES.map(async (table) => {
          let query = client.from(table).select('*').eq('user_id', targetUserId);
          if (sinceIso) {
            query = query.gt('updated_at', sinceIso);
          }
          const { data, error } = await query;
          migrateRef.current = migrateToSupabase;

  return { table, data: data as Array<Record<string, any>> | null, error };
        })
      );

      for (const res of results) {
        if (res.error) throw new Error(`${res.table}: ${res.error.message}`);
        const filtered: Array<Record<string, any>> = [];
        for (const row of res.data || []) {
          const updatedIso = String(row.updated_at || '');
          if (updatedIso && (!newestServerIso || updatedIso > newestServerIso)) {
            newestServerIso = updatedIso;
          }
          const key = getOutboxKeyForRow(res.table, row);
          const allow = shouldApplyRemoteRow({
            localDeviceCode: deviceCode,
            remoteDeviceCode: row.updated_by_device,
            remoteClientUpdatedAt: row.client_updated_at,
            pendingClientUpdatedAt: pendingMap.get(key),
            ignoreEcho: Boolean(sinceIso),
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
          replaceMissing: !sinceIso && pending.length === 0,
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
    },
    [deviceCode, setState, setDungeons, setMajorDungeons, applyRemoteLiveTimer, refreshBaselineFromLatest]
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
      const updatedIso = String(row.updated_at || new Date().toISOString());
      writeStoredCursor(latestRef.current.userId, updatedIso);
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
      return;
    }

    setMode('connecting');
    setLastError(null);

    const tokenRes = await getOrRefreshSupabaseJwt(sessionToken, userId);
    if (nonce !== connectNonceRef.current) return;

    if (tokenRes.kind === 'disabled') {
      setMode('disabled');
      return;
    }
    if (tokenRes.kind === 'error') {
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        setMode('offline');
      } else {
        setMode('error');
        setLastError(tokenRes.message);
      }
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
      await runTablePull(client, userId, readStoredCursor(userId));
      if (nonce !== connectNonceRef.current) return;
      subscribeChannel(client, userId);
      await updateQueuedCount();
    } catch (err: any) {
      if (nonce !== connectNonceRef.current) return;
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        setMode('offline');
      } else {
        setMode('error');
        setLastError(err?.message || 'Failed to connect to Supabase Realtime.');
      }
    }
  }, [envConfig, sessionToken, userId, teardownChannel, flushOutbox, runTablePull, subscribeChannel, updateQueuedCount]);

  useEffect(() => {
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
    if (activeModeRef.current !== 'live' && activeModeRef.current !== 'offline') return;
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
    void putOutboxMutations(muts)
      .then(() => updateQueuedCount())
      .then(() => flushOutbox(false));
  }, [userId, sessionToken, deviceCode, refreshBaselineFromLatest, updateQueuedCount, flushOutbox]);

  // Watch local state/collections when Realtime is active
  useEffect(() => {
    if (mode !== 'live' && mode !== 'offline') return;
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
  }, [state, dungeons, majorDungeons, mode, enqueueCurrentState]);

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

  // Flush queued rows on backgrounding / tab close (`keepalive`) and catch up on resume
  useEffect(() => {
    if (!configured || !userId || !sessionToken) return;
    const onHiddenOrExit = () => {
      if (activeModeRef.current !== 'live' && activeModeRef.current !== 'offline') return;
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
      } else if (clientRef.current && (activeModeRef.current === 'live' || activeModeRef.current === 'offline')) {
        void flushOutbox(false).then(() =>
          runTablePull(clientRef.current!, userId, readStoredCursor(userId)).catch(() => {})
        );
      }
    };
    const onOnline = () => {
      if (activeModeRef.current === 'offline' || activeModeRef.current === 'error') {
        void connect();
      } else if (clientRef.current) {
        void flushOutbox(false).then(() =>
          runTablePull(clientRef.current!, userId, readStoredCursor(userId)).catch(() => {})
        );
      }
    };
    const onOffline = () => {
      if (activeModeRef.current === 'live') setMode('offline');
    };

    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', onHiddenOrExit);
    window.addEventListener('beforeunload', onHiddenOrExit);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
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
    queuedCount,
    lastRealtimeAt,
    lastError,
    migrateToSupabase,
    retry: connect,
    flushNow: flushOutbox,
    enqueueCurrentState,
  };
}
