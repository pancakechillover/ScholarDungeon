import test from 'node:test';
import assert from 'node:assert/strict';
import {
  extractLiveTimerSnapshot,
  normalizeLiveTimerForComparison,
  persistAndApplyLiveTimer,
} from '../src/utils/liveTimerSync';
import { getSyncFingerprint } from '../src/utils/syncFingerprint';

function createMemoryStorage(): Storage {
  const map = new Map<string, string>();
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

test('returns null normalization for completely idle timer state for legacy parity', () => {
  const idle = extractLiveTimerSnapshot({ timerMode: 'stopwatch' });
  assert.equal(normalizeLiveTimerForComparison(idle), null);
  const fpWithout = getSyncFingerprint({ state: { level: 5 }, dungeons: [], majorDungeons: [] });
  const fpWithIdle = getSyncFingerprint({ state: { level: 5 }, dungeons: [], majorDungeons: [], liveTimer: idle });
  assert.equal(fpWithIdle, fpWithout);
});

test('ignores per-second countdown timeLeft ticks while running, but detects running/stop transitions', () => {
  const tick1 = extractLiveTimerSnapshot({
    timerMode: 'countdown',
    runStartTime: 1700000000000,
    remainingMs: 1500_000,
    pausedAt: null,
    timeLeft: 1499,
  });
  const tick2 = extractLiveTimerSnapshot({
    timerMode: 'countdown',
    runStartTime: 1700000000000,
    remainingMs: 1500_000,
    pausedAt: null,
    timeLeft: 1498,
  });
  const fp1 = getSyncFingerprint({ state: { level: 5 }, dungeons: [], majorDungeons: [], liveTimer: tick1 });
  const fp2 = getSyncFingerprint({ state: { level: 5 }, dungeons: [], majorDungeons: [], liveTimer: tick2 });
  assert.equal(fp1, fp2);

  const runningSw = extractLiveTimerSnapshot({
    timerMode: 'stopwatch',
    stopwatch: { isRunning: true, isPaused: false, segmentStartMs: 1700000000000, event: 'Coding' },
  });
  const stoppedSw = extractLiveTimerSnapshot({
    timerMode: 'stopwatch',
    stopwatch: { isRunning: false, isPaused: false, segmentStartMs: null, event: '' },
  });
  const fpRun = getSyncFingerprint({ state: { level: 5 }, dungeons: [], majorDungeons: [], liveTimer: runningSw });
  const fpStop = getSyncFingerprint({ state: { level: 5 }, dungeons: [], majorDungeons: [], liveTimer: stoppedSw });
  assert.notEqual(fpRun, fpStop);
});

test('persists liveTimer keys cleanly and clears nullable timer keys', () => {
  const storage = createMemoryStorage();
  storage.setItem('timer_runStartTime', '123');
  storage.setItem('timer_pausedAt', '456');
  storage.setItem('timer_remainingMs', '789');

  let applied: any = null;
  persistAndApplyLiveTimer(
    {
      timerMode: 'stopwatch',
      stopwatch: { isRunning: true, segmentStartMs: 1700000005000, event: 'Paper' },
      runStartTime: null,
      pausedAt: null,
      remainingMs: null,
      studyNote: 'draft note',
    },
    storage,
    (snap) => {
      applied = snap;
    }
  );

  assert.equal(storage.getItem('timer_mode'), 'stopwatch');
  assert.equal(storage.getItem('timer_studyNote'), 'draft note');
  assert.equal(storage.getItem('timer_runStartTime'), null);
  assert.equal(storage.getItem('timer_pausedAt'), null);
  assert.equal(storage.getItem('timer_remainingMs'), null);
  assert.equal(JSON.parse(storage.getItem('timer_stopwatch_state') || '{}').event, 'Paper');
  assert.equal(applied?.stopwatch.isRunning, true);
});
