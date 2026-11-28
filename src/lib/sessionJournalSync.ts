import { Dungeon, MajorDungeon, StudySession } from '../types';

/**
 * Session notes and the daily journal are the same text.
 *
 * Finishing a focus session lets you write a note; that note is stored on the
 * session and mirrored into the day's journal as a plain Markdown bullet:
 *
 *   - 14:35 - 25m - 单词 - 能记3组单词，第三组开始走神
 *
 * The bullet is the only place the two meet, so both directions go through
 * this module: the session writes the line, and editing the line writes the
 * session. No hidden markers — the user asked for the line to stay editable as
 * ordinary Markdown. Matching is therefore done on the numbers in the line
 * (time, minutes, dungeon name), falling back to the time alone, and a line
 * that has been rewritten beyond recognition is left untouched rather than
 * guessed at.
 */

export interface NoteLineKey {
  timeStr: string;
  durationMin: number;
  dungeonName: string;
}

/** Same clock format the app has always written into these lines. */
export function formatNoteTime(timestamp: string | number | Date): string {
  const d = new Date(timestamp);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

export function buildNotePrefix(key: NoteLineKey): string {
  return `- ${key.timeStr} - ${key.durationMin}m - ${key.dungeonName} - `;
}

export function resolveDungeonName(
  dungeonId: string | undefined,
  dungeons: Dungeon[],
  majorDungeons: MajorDungeon[] = []
): string {
  if (!dungeonId || dungeonId === 'free_study') return 'Free Study';
  return (
    dungeons.find((d) => d.id === dungeonId)?.name ||
    majorDungeons.find((m) => m.id === dungeonId)?.name ||
    'Free Study'
  );
}

export function keyForSession(
  session: Pick<StudySession, 'timestamp' | 'duration' | 'focusDuration' | 'restDuration' | 'dungeonId'>,
  dungeonNameOf: (dungeonId: string) => string
): NoteLineKey {
  return {
    timeStr: formatNoteTime(session.timestamp),
    durationMin: Number(session.duration) || 0,
    dungeonName: dungeonNameOf(session.dungeonId),
  };
}

// - 14:35 - 25m - 单词 - note text
// - 02:35 PM - 25m - 单词 - note text
// - 下午02:35 - 25m - 单词 - note text   ← zh-CN, what the app actually writes
//
// The clock is spelled by toLocaleTimeString, so the prefix can carry a day
// period before the digits and an AM/PM after them. Both are tolerated; the
// digits themselves are the only part compared.
const NOTE_LINE_RE = /^-\s*(\D{0,3}\d{1,2}:\d{2}(?:\s*[AP]M)?)\s*-\s*(\d+)m\s*-\s*(.+?)\s*-\s?(.*)$/i;

interface ParsedNoteLine {
  index: number;
  time: string;
  minutes: number;
  dungeon: string;
  text: string;
}

function parseNoteLines(reflection: string): ParsedNoteLine[] {
  const out: ParsedNoteLine[] = [];
  reflection.split('\n').forEach((line, index) => {
    const m = line.match(NOTE_LINE_RE);
    if (!m) return;
    out.push({
      index,
      time: m[1].replace(/\s+/g, ' ').trim(),
      minutes: Number(m[2]),
      dungeon: m[3].trim(),
      text: m[4],
    });
  });
  return out;
}

const norm = (s: string) => s.replace(/\s+/g, ' ').trim().toLowerCase();

/** Same clock, however the locale spelled the spaces around AM/PM. */
const sameTime = (a: string, b: string) => norm(a) === norm(b);

/**
 * Exact match on time + minutes + dungeon first, then the same time alone —
 * but only when that time is unambiguous. `used` keeps two sessions that
 * happen to share a minute from claiming the same line twice.
 */
function findParsedLine(
  parsed: ParsedNoteLine[],
  key: NoteLineKey,
  used: Set<number> = new Set()
): ParsedNoteLine | null {
  const free = parsed.filter((p) => !used.has(p.index));
  const exact = free.find(
    (p) =>
      sameTime(p.time, key.timeStr) &&
      p.minutes === key.durationMin &&
      norm(p.dungeon) === norm(key.dungeonName)
  );
  if (exact) return exact;
  const sameClock = free.filter((p) => sameTime(p.time, key.timeStr));
  return sameClock.length === 1 ? sameClock[0] : null;
}

/** The note text currently written in the journal for this session, if any. */
export function extractNoteForSession(reflection: string, key: NoteLineKey): string | null {
  const hit = findParsedLine(parseNoteLines(reflection), key);
  return hit ? hit.text : null;
}

/** Insert the line, or replace the existing one in place. */
export function upsertNoteLine(reflection: string, key: NoteLineKey, note: string): string {
  const trimmed = note.trim();
  const lines = reflection ? reflection.split('\n') : [];
  const parsed = parseNoteLines(reflection || '');
  const hit = findParsedLine(parsed, key);

  if (!trimmed) {
    return hit ? lines.filter((_, i) => i !== hit.index).join('\n') : reflection;
  }

  const newLine = `${buildNotePrefix(key)}${trimmed}`;
  if (hit) {
    const next = [...lines];
    next[hit.index] = newLine;
    return next.join('\n');
  }
  return [...lines, newLine].join('\n');
}

/** Drop the line for this session (used when its time or dungeon changes). */
export function removeNoteLine(reflection: string, key: NoteLineKey): string {
  const lines = reflection ? reflection.split('\n') : [];
  const hit = findParsedLine(parseNoteLines(reflection || ''), key);
  return hit ? lines.filter((_, i) => i !== hit.index).join('\n') : reflection;
}

/**
 * Journal → sessions. For one day, read every session's line back into its
 * note. A session whose line is gone keeps its note: deleting a line is too
 * easily done by accident to be treated as "clear this note".
 */
export function reconcileDayNotes(
  sessions: StudySession[],
  reflection: string,
  dungeonNameOf: (dungeonId: string) => string
): StudySession[] | null {
  const parsed = parseNoteLines(reflection || '');
  if (parsed.length === 0) return null;

  const used = new Set<number>();
  let changed = false;
  const next = sessions.map((session) => {
    const key = keyForSession(session, dungeonNameOf);
    const hit = findParsedLine(parsed, key, used);
    if (!hit) return session;
    used.add(hit.index);
    const nextNote = hit.text.trim();
    if (nextNote === (session.note || '').trim()) return session;
    changed = true;
    return { ...session, note: nextNote || undefined };
  });

  return changed ? next : null;
}

/**
 * Which session the timer's note box is editing.
 *
 * It is the session the box just wrote — the one at the top of Recent Sessions.
 * Two things make "the last one in the array" the wrong answer: the array is in
 * insertion order, not time order (redating a session now moves its timestamp
 * without moving its slot), and sessions also arrive from check-ins and bulk
 * entry, where nothing stamps `lastCompletedSession`. Prefer that stamp when it
 * still exists and is not older than the newest session; otherwise take the
 * newest by time.
 */
export function resolveNoteTargetSession(
  history: StudySession[],
  lastCompletedId?: string | null
): StudySession | null {
  if (!history || history.length === 0) return null;

  const time = (s: StudySession) => new Date(s.timestamp).getTime() || 0;
  let newest = history[0];
  for (const s of history) if (time(s) > time(newest)) newest = s;

  const stamped = lastCompletedId ? history.find((s) => s.id === lastCompletedId) : undefined;
  if (stamped && time(stamped) >= time(newest)) return stamped;
  return newest;
}
