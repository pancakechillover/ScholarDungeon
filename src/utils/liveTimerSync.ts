import type {
  DistractionsState,
  SessionNoteDraft,
  StopwatchDraft,
  TimerMode,
} from '../hooks/useTimerStore';

export interface LiveTimerSnapshot {
  timerMode: TimerMode;
  stopwatch: StopwatchDraft;
  runStartTime: number | null;
  pausedAt: number | null;
  remainingMs: number | null;
  timeLeft: number;
  studyNote: string;
  sessionNotes: SessionNoteDraft;
  pauseReason: string;
  distractions: DistractionsState;
}

const DEFAULT_DISTRACTIONS: DistractionsState = {
  internal: 0,
  external: 0,
  unavoidable: 0,
};

const DEFAULT_NOTES: SessionNoteDraft = {
  goal: '',
  think: '',
  output: '',
};

const DEFAULT_STOPWATCH: StopwatchDraft = {
  isRunning: false,
  isPaused: false,
  segmentStartMs: null,
  pauseStartMs: null,
  pauseEvent: '',
  event: '',
  categoryId: null,
  tagId: undefined,
  tagAutoAssigned: false,
  expeditionId: null,
  accumulatedSec: 0,
  accumulatedMs: 0,
  uncommittedMs: 0,
};

export function extractLiveTimerSnapshot(store: any): LiveTimerSnapshot {
  const sw = store?.stopwatch && typeof store.stopwatch === 'object' ? store.stopwatch : {};
  const notes = store?.sessionNotes && typeof store.sessionNotes === 'object' ? store.sessionNotes : {};
  const dist = store?.distractions && typeof store.distractions === 'object' ? store.distractions : {};

  return {
    timerMode: store?.timerMode === 'countdown' ? 'countdown' : 'stopwatch',
    stopwatch: {
      ...DEFAULT_STOPWATCH,
      ...sw,
      isRunning: Boolean(sw.isRunning),
      isPaused: Boolean(sw.isPaused),
      segmentStartMs: typeof sw.segmentStartMs === 'number' && Number.isFinite(sw.segmentStartMs) ? sw.segmentStartMs : null,
      pauseStartMs: typeof sw.pauseStartMs === 'number' && Number.isFinite(sw.pauseStartMs) ? sw.pauseStartMs : null,
      pauseEvent: typeof sw.pauseEvent === 'string' ? sw.pauseEvent : '',
      event: typeof sw.event === 'string' ? sw.event : '',
      categoryId: typeof sw.categoryId === 'string' ? sw.categoryId : null,
      tagId: typeof sw.tagId === 'string' ? sw.tagId : undefined,
      tagAutoAssigned: Boolean(sw.tagAutoAssigned),
      expeditionId: typeof sw.expeditionId === 'string' ? sw.expeditionId : null,
      accumulatedSec: typeof sw.accumulatedSec === 'number' && Number.isFinite(sw.accumulatedSec) ? sw.accumulatedSec : 0,
      accumulatedMs: typeof sw.accumulatedMs === 'number' && Number.isFinite(sw.accumulatedMs) ? sw.accumulatedMs : 0,
      uncommittedMs: typeof sw.uncommittedMs === 'number' && Number.isFinite(sw.uncommittedMs) ? sw.uncommittedMs : 0,
    },
    runStartTime: typeof store?.runStartTime === 'number' && Number.isFinite(store.runStartTime) ? Math.floor(store.runStartTime) : null,
    pausedAt: typeof store?.pausedAt === 'number' && Number.isFinite(store.pausedAt) ? Math.floor(store.pausedAt) : null,
    remainingMs: typeof store?.remainingMs === 'number' && Number.isFinite(store.remainingMs) ? Math.max(0, Math.floor(store.remainingMs)) : null,
    timeLeft: typeof store?.timeLeft === 'number' && Number.isFinite(store.timeLeft) ? Math.max(0, Math.floor(store.timeLeft)) : 1500,
    studyNote: typeof store?.studyNote === 'string' ? store.studyNote : '',
    sessionNotes: {
      goal: typeof notes.goal === 'string' ? notes.goal : DEFAULT_NOTES.goal,
      think: typeof notes.think === 'string' ? notes.think : DEFAULT_NOTES.think,
      output: typeof notes.output === 'string' ? notes.output : DEFAULT_NOTES.output,
    },
    pauseReason: typeof store?.pauseReason === 'string' ? store.pauseReason : '',
    distractions: {
      internal: typeof dist.internal === 'number' ? dist.internal : DEFAULT_DISTRACTIONS.internal,
      external: typeof dist.external === 'number' ? dist.external : DEFAULT_DISTRACTIONS.external,
      unavoidable: typeof dist.unavoidable === 'number' ? dist.unavoidable : DEFAULT_DISTRACTIONS.unavoidable,
    },
  };
}

/**
 * Normalizes a live timer snapshot for dirty-checking and sync fingerprinting.
 * Omits volatile per-second `timeLeft` ticks while a countdown is actively
 * running (the target end time is derived from `runStartTime` + `remainingMs`),
 * and returns `null` when the timer is completely idle with empty drafts so
 * legacy saves without `liveTimer` stay hash-compatible.
 */
export function normalizeLiveTimerForComparison(raw: any): Record<string, any> | null {
  if (!raw || typeof raw !== 'object') return null;
  const snap = extractLiveTimerSnapshot(raw);
  const sw = snap.stopwatch;
  const isIdle =
    !sw.isRunning &&
    !sw.isPaused &&
    !sw.event &&
    !sw.pauseEvent &&
    !sw.categoryId &&
    !sw.tagId &&
    !sw.expeditionId &&
    sw.accumulatedMs === 0 &&
    !snap.runStartTime &&
    !snap.pausedAt &&
    !snap.studyNote &&
    !snap.pauseReason &&
    !snap.sessionNotes.goal &&
    !snap.sessionNotes.think &&
    !snap.sessionNotes.output &&
    snap.distractions.internal === 0 &&
    snap.distractions.external === 0 &&
    snap.distractions.unavoidable === 0;

  if (isIdle) return null;

  const isCountdownActivelyTicking = Boolean(snap.runStartTime && !snap.pausedAt);
  return {
    timerMode: snap.timerMode,
    stopwatch: snap.stopwatch,
    runStartTime: snap.runStartTime,
    pausedAt: snap.pausedAt,
    remainingMs: snap.remainingMs,
    ...(isCountdownActivelyTicking ? {} : { timeLeft: snap.timeLeft }),
    studyNote: snap.studyNote,
    sessionNotes: snap.sessionNotes,
    pauseReason: snap.pauseReason,
    distractions: snap.distractions,
  };
}

/**
 * Persists a remote `liveTimer` snapshot to `localStorage` and optionally
 * hydrates the live Zustand store so both PC and tablet tick from the same
 * authoritative timestamps immediately after a pull.
 */
export function persistAndApplyLiveTimer(
  raw: any,
  storage: Storage | null = typeof localStorage !== 'undefined' ? localStorage : null,
  applyToStore?: (snapshot: LiveTimerSnapshot) => void
): LiveTimerSnapshot | null {
  if (!raw || typeof raw !== 'object') return null;
  const snap = extractLiveTimerSnapshot(raw);

  if (storage) {
    try {
      storage.setItem('timer_mode', snap.timerMode);
      storage.setItem('timer_stopwatch_state', JSON.stringify(snap.stopwatch));
      storage.setItem('timer_distractions', JSON.stringify(snap.distractions));
      storage.setItem('timer_studyNote', snap.studyNote);
      storage.setItem('timer_sessionNotes', JSON.stringify(snap.sessionNotes));
      storage.setItem('timer_pauseReason', snap.pauseReason);
      storage.setItem('timer_timeLeft', snap.timeLeft.toString());

      if (snap.runStartTime !== null) {
        storage.setItem('timer_runStartTime', snap.runStartTime.toString());
      } else {
        storage.removeItem('timer_runStartTime');
      }
      if (snap.pausedAt !== null) {
        storage.setItem('timer_pausedAt', snap.pausedAt.toString());
      } else {
        storage.removeItem('timer_pausedAt');
      }
      if (snap.remainingMs !== null) {
        storage.setItem('timer_remainingMs', snap.remainingMs.toString());
      } else {
        storage.removeItem('timer_remainingMs');
      }
    } catch {
      // Ignore quota errors; live store update still runs.
    }
  }

  applyToStore?.(snap);
  return snap;
}
