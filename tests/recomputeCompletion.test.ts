/**
 * Guards the completion re-derivation behind "I need more time".
 *
 * A dungeon's `status` used to be a frozen snapshot: once it hit its target it
 * stayed "completed" even after the target was raised, leaving a green check and
 * a green bar that no longer matched reality. `recomputeDungeonCompletion`
 * re-derives the verdict from the current target and progress without touching
 * the progress numbers themselves.
 */
import test from 'node:test';
import assert from 'node:assert';

import { recomputeDungeonCompletion } from '../src/lib/utils';
import type { Dungeon } from '../src/types';

type Input = Pick<Dungeon, 'isOpenEnded' | 'totalSessions' | 'completedSessions' | 'status' | 'completedAt'>;

const base = (over: Partial<Input> = {}): Input => ({
  isOpenEnded: false,
  totalSessions: 10,
  completedSessions: 10,
  status: 'completed',
  completedAt: '2026-11-28T10:00:00.000Z',
  ...over,
});

test('raising the target above current progress un-completes the task', () => {
  const v = recomputeDungeonCompletion(base({ totalSessions: 20 }));
  assert.equal(v.status, 'active');
  assert.equal(v.completedAt, undefined);
});

test('lowering the target below current progress keeps it completed', () => {
  const v = recomputeDungeonCompletion(base({ totalSessions: 5, completedSessions: 10 }));
  assert.equal(v.status, 'completed');
  assert.ok(v.completedAt);
});

test('a completed task that is still at its target stays completed', () => {
  const v = recomputeDungeonCompletion(base({ totalSessions: 10, completedSessions: 10 }));
  assert.equal(v.status, 'completed');
  assert.ok(v.completedAt);
});

test('an active task raised to exactly its progress completes', () => {
  const v = recomputeDungeonCompletion(
    base({ status: 'active', completedAt: undefined, totalSessions: 10, completedSessions: 10 })
  );
  assert.equal(v.status, 'completed');
  assert.ok(v.completedAt);
});

test('switching to open-ended clears completion and the timestamp', () => {
  const v = recomputeDungeonCompletion(base({ isOpenEnded: true }));
  assert.equal(v.status, 'active');
  assert.equal(v.completedAt, undefined);
});

test('switching off open-ended re-derives from progress', () => {
  // Was open-ended with 8 sessions recorded, now a 10-session target.
  const v = recomputeDungeonCompletion(
    base({ isOpenEnded: false, status: 'active', completedAt: undefined, totalSessions: 10, completedSessions: 8 })
  );
  assert.equal(v.status, 'active');

  const done = recomputeDungeonCompletion(
    base({ isOpenEnded: false, status: 'active', completedAt: undefined, totalSessions: 8, completedSessions: 8 })
  );
  assert.equal(done.status, 'completed');
});

test('a zero target never reads as completed', () => {
  const v = recomputeDungeonCompletion(base({ totalSessions: 0, completedSessions: 0 }));
  assert.equal(v.status, 'active');
});

test('the existing completedAt is preserved when it is already set', () => {
  const stamp = '2026-11-27T09:00:00.000Z';
  const v = recomputeDungeonCompletion(base({ completedAt: stamp, totalSessions: 5, completedSessions: 10 }));
  assert.equal(v.completedAt, stamp);
});
