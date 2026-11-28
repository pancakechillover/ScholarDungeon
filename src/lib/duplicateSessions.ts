import type { StudySession } from '../types';

/**
 * The audit behind Settings → Developer → Session Audit.
 *
 * A focus session is supposed to be recorded once. Twice is what "duplicate
 * records" means in practice: the same dungeon, the same focus length, seconds
 * apart, with different random coins and a different reward on each copy —
 * because the timer reported finishing twice for one run (see
 * lib/sessionDedupe.ts for why, and for the guard that stops new ones).
 *
 * This module only *finds* them. The window is wider than the live guard's five
 * seconds on purpose: a real duplicate can be tens of seconds apart when the
 * second report arrives after a remount, and the user sees the list before
 * anything is deleted. Ten minutes of slack would start catching honest
 * back-to-back sessions, thirty seconds will not.
 */
export const DUPLICATE_AUDIT_WINDOW_MS = 30_000;

export interface DuplicateGroup {
  /** Stable key for React lists; not stored in the save. */
  id: string;
  dungeonId: string;
  dungeonName: string;
  /** The study block, which is what makes two records "the same run". */
  focusMinutes: number;
  /** Oldest first. `sessions[0]` is the earliest report. */
  sessions: StudySession[];
  /** Everything after the first — the usual set to delete. */
  extras: StudySession[];
  /**
   * Which copy the audit ticks by default. The user can pick another one; this
   * is only the starting point, see pickDefaultKeep.
   */
  defaultKeepId: string;
  spanMs: number;
}

export interface DuplicateReport {
  groups: DuplicateGroup[];
  /** Flat list of every record that would be removed. */
  extraSessions: StudySession[];
  /** How many sessions were actually looked at. */
  scanned: number;
}

const timeOf = (session: StudySession): number => {
  const t = new Date(session?.timestamp).getTime();
  return Number.isFinite(t) ? t : NaN;
};

const focusOf = (session: StudySession): number =>
  Number(session.focusDuration ?? session.duration) || 0;

const dungeonOf = (session: StudySession): string => session.dungeonId || 'free_study';

/**
 * Which copy of a group to keep if the user does not say.
 *
 * A study note wins. It is the only part of a session the user typed themselves
 * and the only part that cannot be regenerated — a copy with a note is worth
 * more than a copy that happened two seconds earlier. Everything else (no notes
 * at all, or several notes) falls back to the oldest, which is the report that
 * actually happened rather than the timer repeating itself.
 */
export function pickDefaultKeep(sessions: StudySession[]): StudySession | undefined {
  if (!sessions || sessions.length === 0) return undefined;
  const withNote = sessions.find((session) => (session.note || '').trim().length > 0);
  return withNote || sessions[0];
}

export function findDuplicateSessionGroups(
  history: StudySession[],
  dungeonNameOf: (dungeonId: string) => string,
  windowMs: number = DUPLICATE_AUDIT_WINDOW_MS
): DuplicateReport {
  const dated = (history || [])
    .filter((session) => session && Number.isFinite(timeOf(session)))
    .sort((a, b) => timeOf(a) - timeOf(b));

  // Anchored on the first member of each bucket, not on the previous one: a
  // chain of sessions a few seconds apart must not stretch one group across a
  // whole afternoon just because each step is small.
  const buckets: StudySession[][] = [];
  for (const session of dated) {
    const current = buckets[buckets.length - 1];
    const anchor = current?.[0];
    const sameRun =
      anchor !== undefined &&
      dungeonOf(anchor) === dungeonOf(session) &&
      focusOf(anchor) === focusOf(session) &&
      timeOf(session) - timeOf(anchor) <= windowMs;

    if (sameRun) current.push(session);
    else buckets.push([session]);
  }

  const groups: DuplicateGroup[] = buckets
    .filter((bucket) => bucket.length > 1)
    .map((bucket) => {
      const dungeonId = dungeonOf(bucket[0]);
      return {
        id: `${dungeonId}@${bucket[0].timestamp}`,
        dungeonId,
        dungeonName: dungeonNameOf(dungeonId),
        focusMinutes: focusOf(bucket[0]),
        sessions: bucket,
        extras: bucket.slice(1),
        defaultKeepId: (pickDefaultKeep(bucket) as StudySession).id,
        spanMs: timeOf(bucket[bucket.length - 1]) - timeOf(bucket[0]),
      };
    });

  return {
    groups,
    extraSessions: groups.flatMap((group) => group.extras),
    scanned: dated.length,
  };
}
