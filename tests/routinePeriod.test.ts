/**
 * Guards the period arithmetic behind "a routine's counter only counts its own
 * period".
 *
 * Redating a session used to leave the routine reading as done on the new day's
 * period as well, because the counter is a number with no date on it. Deciding
 * whether a session belongs to the period the counter is counting means asking
 * the same question the reset sweep asks, with the same boundary hour — these
 * tests pin that: the hour used, the "a reset before the boundary belongs to the
 * day that is ending" shift, and the weekly/monthly anchors.
 */
import test from 'node:test';
import assert from 'node:assert';

import { getRoutinePeriodStart, isInCurrentRoutinePeriod } from '../src/lib/utils';

const at = (y: number, m: number, d: number, h = 0, min = 0) => new Date(y, m - 1, d, h, min);
const reset = (date: Date) => date.toISOString();

const daily = (lastReset: Date) => ({
  isRoutine: true,
  routineType: 'daily' as const,
  lastRoutineReset: reset(lastReset),
});

test('a daily period starts at the boundary of the day the last reset fell in', () => {
  const schedule = daily(at(2026, 11, 28, 4, 10)); // reset just after the 04:00 boundary
  assert.strictEqual(getRoutinePeriodStart(schedule, 4), at(2026, 11, 28, 4).getTime());

  assert.strictEqual(isInCurrentRoutinePeriod(schedule, at(2026, 11, 28, 10), 4), true);
  assert.strictEqual(isInCurrentRoutinePeriod(schedule, at(2026, 11, 27, 22), 4), false);
});

test('a reset recorded before the boundary counts for the day that is ending', () => {
  // 02:00 is still yesterday when the day turns over at 04:00.
  const schedule = daily(at(2026, 11, 28, 2, 0));
  assert.strictEqual(getRoutinePeriodStart(schedule, 4), at(2026, 11, 27, 4).getTime());

  assert.strictEqual(isInCurrentRoutinePeriod(schedule, at(2026, 11, 27, 20), 4), true);
  assert.strictEqual(isInCurrentRoutinePeriod(schedule, at(2026, 11, 27, 2), 4), false);
});

test('a weekly period keeps the weekday of its reset', () => {
  const schedule = {
    isRoutine: true,
    routineType: 'weekly' as const,
    lastRoutineReset: reset(at(2026, 11, 28, 10)), // Saturday
  };
  assert.strictEqual(getRoutinePeriodStart(schedule, 4), at(2026, 11, 28, 4).getTime());

  assert.strictEqual(isInCurrentRoutinePeriod(schedule, at(2026, 11, 28, 5), 4), true);
  assert.strictEqual(isInCurrentRoutinePeriod(schedule, at(2026, 11, 24, 12), 4), false);
});

test('a monthly period starts on the first of the month, not on the reset date', () => {
  const schedule = {
    isRoutine: true,
    routineType: 'monthly' as const,
    lastRoutineReset: reset(at(2026, 11, 3, 10)),
  };
  assert.strictEqual(getRoutinePeriodStart(schedule, 4), at(2026, 11, 1, 4).getTime());

  assert.strictEqual(isInCurrentRoutinePeriod(schedule, at(2026, 11, 2, 9), 4), true);
  assert.strictEqual(isInCurrentRoutinePeriod(schedule, at(2026, 10, 31, 22), 4), false);
});

test('the boundary hour is honoured, not assumed to be midnight', () => {
  const schedule = daily(at(2026, 11, 28, 4, 10));
  // 02:00 on the 28th is still the 27th when the day opens at 04:00.
  assert.strictEqual(isInCurrentRoutinePeriod(schedule, at(2026, 11, 28, 2), 4), false);
  // With a midnight boundary the same moment belongs to the 28th.
  assert.strictEqual(isInCurrentRoutinePeriod(schedule, at(2026, 11, 28, 2), 0), true);
});

test('a lifetime task has no period at all', () => {
  const task = { isRoutine: false, lastRoutineReset: reset(at(2026, 11, 28, 4)) };
  assert.strictEqual(getRoutinePeriodStart(task, 4), null);
  assert.strictEqual(isInCurrentRoutinePeriod(task, at(2020, 1, 1), 4), true);
});

test('a routine without a reset stamp is treated as unbounded', () => {
  const schedule = { isRoutine: true, routineType: 'daily' as const };
  assert.strictEqual(getRoutinePeriodStart(schedule, 4), null);
  assert.strictEqual(isInCurrentRoutinePeriod(schedule, at(2020, 1, 1), 4), true);
});

test('redating today to yesterday takes the session out of the counted period', () => {
  const schedule = daily(at(2026, 11, 28, 4, 10));
  assert.strictEqual(isInCurrentRoutinePeriod(schedule, at(2026, 11, 28, 10), 4), true);
  assert.strictEqual(isInCurrentRoutinePeriod(schedule, at(2026, 11, 27, 10), 4), false);

  // ... and moving an older session onto today puts it back in.
  assert.strictEqual(isInCurrentRoutinePeriod(schedule, at(2026, 11, 28, 9), 4), true);
});
