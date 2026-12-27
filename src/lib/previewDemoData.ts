import { format, subDays, addDays, differenceInCalendarDays, parseISO } from 'date-fns';
import {
  AppState,
  Dungeon,
  MajorDungeon,
  StudySession,
  Tag,
  DailyLog,
  WorkstationInterval,
  RewardHistoryItem,
  Transaction,
  TodayTodo,
  LedgerEntry,
  LedgerCategory,
  LedgerFavorite,
} from '../types';
import { INITIAL_REWARD_POOL, DEFAULT_SAGE_PROMPTS } from '../constants';
import { CURRENT_SCHEMA_VERSION } from './migrations';
import {
  LEDGER_CAT_IDS,
  buildInitialLedgerDefaults,
  sortLedgerEntries,
} from './ledgerUtils';
import { downloadJsonBackup } from '../utils/saveBackup';

export const PRE_DEMO_BACKUP_KEY = 'scholars_dungeon_pre_demo_backup';
export const DEMO_SEEDED_FLAG_KEY = 'scholars_dungeon_preview_seeded_v3';
export const DEMO_LAST_DATE_KEY = 'scholars_dungeon_demo_last_date';
export const DEMO_USER_UNIQUE_ID = 'ID-ARIA7';

export interface PreviewDemoBundle {
  state: AppState;
  dungeons: Dungeon[];
  majorDungeons: MajorDungeon[];
}

export interface DemoDayBundle {
  sessions: StudySession[];
  ledgerEntries: LedgerEntry[];
  workstationIntervals: WorkstationInterval[];
  dailyLog: DailyLog;
  focusMinutes: number;
}

/** Deterministic PRNG (mulberry32) so each date yields stable yet varied data. */
export function createSeededRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function hashStringToSeed(input: string): number {
  let hash = 2166136261;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function pick<T>(rng: () => number, list: readonly T[]): T {
  return list[Math.floor(rng() * list.length) % list.length];
}

export function isDemoStateActive(state: { userUniqueId?: string; account?: { token?: string } | null } | null | undefined): boolean {
  return Boolean(state && state.userUniqueId === DEMO_USER_UNIQUE_ID && !state.account?.token);
}

const DEMO_TAGS: Tag[] = [
  { id: 'tag-research', name: 'Work', color: 'indigo', categoryId: LEDGER_CAT_IDS.work },
  { id: 'tag-coding', name: 'Code', color: 'sky', categoryId: LEDGER_CAT_IDS.study },
  { id: 'tag-fitness', name: 'Run', color: 'teal', categoryId: LEDGER_CAT_IDS.life },
  { id: 'tag-reading', name: 'Read', color: 'violet', categoryId: LEDGER_CAT_IDS.study },
  { id: 'tag-writing', name: 'Write', color: 'amber', categoryId: LEDGER_CAT_IDS.work },
  { id: 'tag-art', name: 'Art', color: 'rose', categoryId: LEDGER_CAT_IDS.leisure },
  { id: 'tag-lang', name: 'Lang', color: 'cyan', categoryId: LEDGER_CAT_IDS.study },
  { id: 'tag-archived', name: 'Old', color: 'fuchsia', categoryId: LEDGER_CAT_IDS.study, archived: true },
];

const DEMO_DUNGEON_POOL = [
  {
    id: 'd-routine-run',
    event: 'Run',
    categoryId: LEDGER_CAT_IDS.life,
    tagId: 'tag-fitness',
    tags: ['tag-fitness'],
    notes: ['Easy pace', 'Light jog', 'Good run', 'Short loop'],
    goals: ['5 km run', 'Morning jog'],
    outputs: ['Done 5 km', 'Ran 3 km'],
  },
  {
    id: 'd-routine-paper',
    event: 'Read',
    categoryId: LEDGER_CAT_IDS.study,
    tagId: 'tag-reading',
    tags: ['tag-reading', 'tag-research'],
    notes: ['Key notes', 'Good chapter', 'Quick read', 'Clear ideas'],
    goals: ['Read paper', 'Finish chapter'],
    outputs: ['One summary', 'Three notes'],
  },
  {
    id: 'd-thesis-p2-1',
    event: 'Lab',
    categoryId: LEDGER_CAT_IDS.work,
    tagId: 'tag-research',
    tags: ['tag-research'],
    notes: ['Clean run', 'Good batch', 'Checked data', 'Lab work'],
    goals: ['Run test', 'Check plates'],
    outputs: ['Batch saved', 'Data logged'],
  },
  {
    id: 'd-rust-2',
    event: 'Code',
    categoryId: LEDGER_CAT_IDS.study,
    tagId: 'tag-coding',
    tags: ['tag-coding'],
    notes: ['Fixed bug', 'Clean patch', 'Tests pass', 'Fast refactor'],
    goals: ['Fix export', 'Write tests'],
    outputs: ['PR ready', 'Bug fixed'],
  },
  {
    id: 'd-thesis-p3',
    event: 'Write',
    categoryId: LEDGER_CAT_IDS.work,
    tagId: 'tag-writing',
    tags: ['tag-writing'],
    notes: ['Short draft', 'Good flow', 'Edited intro', 'Trimmed text'],
    goals: ['Write draft', 'Edit section'],
    outputs: ['Two pages', 'Draft saved'],
  },
  {
    id: 'd-routine-art',
    event: 'Sketch',
    categoryId: LEDGER_CAT_IDS.leisure,
    tagId: 'tag-art',
    tags: ['tag-art'],
    notes: ['Quick sketch', 'Fun draw', 'Hand study', 'Light art'],
    goals: ['Draw hands', 'Color test'],
    outputs: ['One page', 'Two sketches'],
  },
  {
    id: 'd-routine-lang',
    event: 'Vocab',
    categoryId: LEDGER_CAT_IDS.study,
    tagId: 'tag-lang',
    tags: ['tag-lang'],
    notes: ['Card drill', 'Audio clip', 'Word review', 'Easy set'],
    goals: ['30 cards', 'Short listen'],
    outputs: ['Set done', 'All reviewed'],
  },
] as const;

const DEMO_REWARD_CARDS = [
  { name: 'Study Gem', icon: 'Gem' },
  { name: 'Small Scroll', icon: 'Scroll' },
  { name: 'Coin Pouch', icon: 'Coins' },
  { name: 'Mini Wallet', icon: 'Wallet' },
  { name: 'Coffee Bean', icon: 'Coffee' },
  { name: 'Lucky Coin', icon: 'Coins' },
] as const;

const DEMO_LOCATIONS = ['Lab', 'Library', 'Home'] as const;
const DEMO_MOODS = ['focused', 'productive', 'great', 'inspired', 'good'] as const;
const DEMO_DAY_TITLES = [
  'Good day',
  'Focused morning',
  'Steady pace',
  'Calm day',
  'Solid progress',
  'Light day',
  'Easy flow',
] as const;
const DEMO_DAY_NOTES = [
  'Kept steady pace.',
  'Good focus today.',
  'Finished key tasks.',
  'Light energy, steady.',
  'Nice calm evening.',
] as const;

const DEMO_LEISURE_EVENTS = [
  { event: 'Walk', note: 'Fresh air' },
  { event: 'Music', note: 'Relaxed' },
  { event: 'Game', note: 'Short match' },
  { event: 'Tea', note: 'Warm cup' },
] as const;

/**
 * Generates simple, non-overlapping Focus Sessions, Ledger entries,
 * Workstation check-ins, and a DailyLog for a single date. Every text field is
 * strictly <= 5 words. When generating for "today", timestamps never exceed `now`.
 */
export function generateDemoDayBundle(
  dayDate: Date,
  options: {
    now?: Date;
    seedOffset?: number;
    dayIndex?: number;
    idPrefix?: string;
    sleepCategoryId?: string;
    lifeCategoryId?: string;
    leisureCategoryId?: string;
  } = {}
): DemoDayBundle {
  const {
    now = new Date(),
    seedOffset = 0,
    dayIndex = 0,
    idPrefix = 'demo',
    sleepCategoryId = LEDGER_CAT_IDS.sleep,
    lifeCategoryId = LEDGER_CAT_IDS.life,
    leisureCategoryId = LEDGER_CAT_IDS.leisure,
  } = options;

  const dateStr = format(dayDate, 'yyyy-MM-dd');
  const isToday = dateStr === format(now, 'yyyy-MM-dd');
  const rng = createSeededRng(hashStringToSeed(`${dateStr}:${seedOffset}:${dayIndex}`));

  const year = dayDate.getFullYear();
  const month = dayDate.getMonth();
  const day = dayDate.getDate();
  const atMin = (minutesFromMidnight: number) => new Date(year, month, day, 0, minutesFromMidnight, 0, 0);
  const nowMinutes = isToday ? now.getHours() * 60 + now.getMinutes() : 24 * 60;

  const sessions: StudySession[] = [];
  const ledgerEntries: LedgerEntry[] = [];
  const workstationIntervals: WorkstationInterval[] = [];

  const sleepMin = 420 + Math.floor(rng() * 60); // 7h00m - 8h00m
  const sleepH = 23;
  const sleepM = Math.floor(rng() * 45);
  const wakeTotalMin = Math.min(480, Math.max(410, (sleepH * 60 + sleepM + sleepMin) % (24 * 60)));
  const wakeH = Math.floor(wakeTotalMin / 60);
  const wakeM = wakeTotalMin % 60;
  const sleepTime = `${String(sleepH).padStart(2, '0')}:${String(sleepM).padStart(2, '0')}`;
  const wakeTime = `${String(wakeH).padStart(2, '0')}:${String(wakeM).padStart(2, '0')}`;

  const addLedger = (entry: Omit<LedgerEntry, 'settlementDate'>) => {
    const startMs = new Date(entry.startedAt).getTime();
    const endMs = entry.endedAt ? new Date(entry.endedAt).getTime() : startMs;
    if (entry.endedAt && endMs <= startMs) return;
    if (isToday && endMs > now.getTime()) return;
    ledgerEntries.push({ ...entry, settlementDate: dateStr });
  };

  let focusMinutes = 0;

  // Early-morning "today" branch (e.g. 00:00 - 09:00): guarantee data without future timestamps.
  if (isToday && nowMinutes < 540) {
    const sleepEndMin = Math.max(30, nowMinutes - 45);
    if (sleepEndMin > 0) {
      addLedger({
        id: `${idPrefix}-led-${dateStr}-sleep`,
        startedAt: atMin(0).toISOString(),
        endedAt: atMin(sleepEndMin).toISOString(),
        event: 'Sleep',
        categoryId: sleepCategoryId,
        note: 'Rest',
        source: 'point',
      });
    }

    const focusEndMin = Math.max(sleepEndMin + 25, nowMinutes - 5);
    if (focusEndMin <= nowMinutes && focusEndMin - sleepEndMin >= 15) {
      const focusDuration = Math.min(25, focusEndMin - sleepEndMin);
      const focusStartMin = focusEndMin - focusDuration;
      const dInfo = pick(rng, DEMO_DUNGEON_POOL);
      const rewardPick = pick(rng, DEMO_REWARD_CARDS);
      const sessionId = `${idPrefix}-sess-${dateStr}-0`;
      const startIso = atMin(focusStartMin).toISOString();
      const endIso = atMin(focusEndMin).toISOString();
      const note = pick(rng, dInfo.notes);
      const coinsEarned = focusDuration;
      const xpEarned = Math.round(focusDuration * 1.6);

      sessions.push({
        id: sessionId,
        dungeonId: dInfo.id,
        duration: focusDuration,
        focusDuration,
        restDuration: 0,
        distractions: { internal: 0, external: 0, unavoidable: 0 },
        timestamp: endIso,
        startTime: startIso,
        endTime: endIso,
        coinsEarned,
        xpEarned,
        rewardName: rewardPick.name,
        rewardIcon: rewardPick.icon,
        note,
        period: 'morning',
        assignedDateStr: dateStr,
        tags: [...dInfo.tags],
      });

      addLedger({
        id: `${idPrefix}-led-${dateStr}-f0`,
        startedAt: startIso,
        endedAt: endIso,
        event: dInfo.event,
        categoryId: dInfo.categoryId,
        tagId: dInfo.tagId,
        dungeonId: dInfo.id,
        goal: pick(rng, dInfo.goals),
        output: pick(rng, dInfo.outputs),
        note,
        location: pick(rng, DEMO_LOCATIONS),
        source: 'countdown',
        linkedSessionId: sessionId,
        settledDungeonId: dInfo.id,
        settledMinutes: focusDuration,
        settledCoins: coinsEarned,
        settledXp: xpEarned,
      });

      workstationIntervals.push({
        id: `${idPrefix}-ws-${dateStr}-0`,
        date: dateStr,
        startTime: startIso,
        endTime: endIso,
        durationMinutes: focusDuration,
        location: pick(rng, DEMO_LOCATIONS),
        note: 'Early desk',
      });

      focusMinutes += focusDuration;
    } else if (nowMinutes >= 15) {
      // Fallback for 00:00 - 00:40: record a quick 15m session ending now
      const focusDuration = Math.min(15, nowMinutes);
      const startIso = atMin(nowMinutes - focusDuration).toISOString();
      const endIso = atMin(nowMinutes).toISOString();
      const dInfo = pick(rng, DEMO_DUNGEON_POOL);
      const rewardPick = pick(rng, DEMO_REWARD_CARDS);
      const sessionId = `${idPrefix}-sess-${dateStr}-0`;
      const note = pick(rng, dInfo.notes);
      sessions.push({
        id: sessionId,
        dungeonId: dInfo.id,
        duration: focusDuration,
        focusDuration,
        restDuration: 0,
        distractions: { internal: 0, external: 0, unavoidable: 0 },
        timestamp: endIso,
        startTime: startIso,
        endTime: endIso,
        coinsEarned: focusDuration,
        xpEarned: focusDuration,
        rewardName: rewardPick.name,
        rewardIcon: rewardPick.icon,
        note,
        period: 'morning',
        assignedDateStr: dateStr,
        tags: [...dInfo.tags],
      });
      ledgerEntries.push({
        id: `${idPrefix}-led-${dateStr}-f0`,
        settlementDate: dateStr,
        startedAt: startIso,
        endedAt: endIso,
        event: dInfo.event,
        categoryId: dInfo.categoryId,
        tagId: dInfo.tagId,
        dungeonId: dInfo.id,
        note,
        location: pick(rng, DEMO_LOCATIONS),
        source: 'countdown',
        linkedSessionId: sessionId,
        settledDungeonId: dInfo.id,
        settledMinutes: focusDuration,
        settledCoins: focusDuration,
        settledXp: focusDuration,
      });
      focusMinutes += focusDuration;
    }
  } else {
    // Full-day structured timeline (strictly non-overlapping)
    const wakeMin = Math.min(480, Math.max(410, wakeTotalMin));
    addLedger({
      id: `${idPrefix}-led-${dateStr}-sleep`,
      startedAt: atMin(0).toISOString(),
      endedAt: atMin(wakeMin).toISOString(),
      event: 'Sleep',
      categoryId: sleepCategoryId,
      note: 'Good rest',
      source: 'point',
    });

    // Morning prep
    addLedger({
      id: `${idPrefix}-led-${dateStr}-bfast`,
      startedAt: atMin(wakeMin).toISOString(),
      endedAt: atMin(wakeMin + 35).toISOString(),
      event: 'Breakfast',
      categoryId: lifeCategoryId,
      note: 'Coffee and toast',
      source: 'point',
    });

    const locAm = pick(rng, DEMO_LOCATIONS);
    const locPm = pick(rng, DEMO_LOCATIONS);

    // 4-5 clean focus slots + breaks across the day
    const blocks: Array<{ start: number; dur: number; rest: number; loc: string }> = [
      { start: 540, dur: rng() > 0.5 ? 50 : 25, rest: 10, loc: locAm },
      { start: 630, dur: 50, rest: 10, loc: locAm },
      { start: 840, dur: rng() > 0.4 ? 50 : 25, rest: 10, loc: locPm },
      { start: 930, dur: 25, rest: 5, loc: locPm },
      { start: 1140, dur: rng() > 0.5 ? 50 : 25, rest: 5, loc: locPm },
    ];

    // Lunch
    addLedger({
      id: `${idPrefix}-led-${dateStr}-lunch`,
      startedAt: atMin(730).toISOString(),
      endedAt: atMin(790).toISOString(),
      event: 'Lunch',
      categoryId: lifeCategoryId,
      note: 'Quick meal',
      source: 'point',
    });

    // Ensure non-repeating dungeons within the same day where possible
    const offset = Math.floor(rng() * DEMO_DUNGEON_POOL.length);
    blocks.forEach((slot, idx) => {
      const endMin = slot.start + slot.dur;
      if (isToday && endMin > nowMinutes) return;

      const dInfo = DEMO_DUNGEON_POOL[(offset + idx + dayIndex) % DEMO_DUNGEON_POOL.length];
      const rewardPick = DEMO_REWARD_CARDS[(idx + dayIndex + Math.floor(rng() * 6)) % DEMO_REWARD_CARDS.length];
      const startIso = atMin(slot.start).toISOString();
      const endIso = atMin(endMin).toISOString();
      const sessionId = `${idPrefix}-sess-${dateStr}-${idx}`;
      const note = pick(rng, dInfo.notes);
      const coinsEarned = slot.dur;
      const xpEarned = slot.dur === 50 ? 90 : 45;
      const period = slot.start < 720 ? 'morning' : slot.start < 1080 ? 'afternoon' : 'night';

      sessions.push({
        id: sessionId,
        dungeonId: dInfo.id,
        duration: slot.dur + slot.rest,
        focusDuration: slot.dur,
        restDuration: slot.rest,
        distractions: {
          internal: rng() < 0.25 ? 1 : 0,
          external: rng() < 0.15 ? 1 : 0,
          unavoidable: 0,
        },
        timestamp: endIso,
        startTime: startIso,
        endTime: endIso,
        coinsEarned,
        xpEarned,
        rewardName: rewardPick.name,
        rewardIcon: rewardPick.icon,
        note,
        period,
        assignedDateStr: dateStr,
        tags: [...dInfo.tags],
      });

      addLedger({
        id: `${idPrefix}-led-${dateStr}-f${idx}`,
        startedAt: startIso,
        endedAt: endIso,
        event: dInfo.event,
        categoryId: dInfo.categoryId,
        tagId: dInfo.tagId,
        dungeonId: dInfo.id,
        goal: pick(rng, dInfo.goals),
        output: pick(rng, dInfo.outputs),
        note,
        location: slot.loc,
        source: 'countdown',
        linkedSessionId: sessionId,
        settledDungeonId: dInfo.id,
        settledMinutes: slot.dur,
        settledCoins: coinsEarned,
        settledXp: xpEarned,
      });

      focusMinutes += slot.dur;
    });

    // Dinner + evening leisure
    addLedger({
      id: `${idPrefix}-led-${dateStr}-dinner`,
      startedAt: atMin(1080).toISOString(),
      endedAt: atMin(1125).toISOString(),
      event: 'Dinner',
      categoryId: lifeCategoryId,
      note: 'Warm meal',
      source: 'point',
    });

    const leisure = pick(rng, DEMO_LEISURE_EVENTS);
    addLedger({
      id: `${idPrefix}-led-${dateStr}-leisure`,
      startedAt: atMin(1230).toISOString(),
      endedAt: atMin(1290).toISOString(),
      event: leisure.event,
      categoryId: leisureCategoryId,
      note: leisure.note,
      source: 'point',
    });

    // Workstation check-ins
    if (!isToday || nowMinutes >= 720) {
      workstationIntervals.push({
        id: `${idPrefix}-ws-${dateStr}-am`,
        date: dateStr,
        startTime: atMin(530).toISOString(),
        endTime: atMin(Math.min(720, nowMinutes)).toISOString(),
        durationMinutes: Math.max(0, Math.min(720, nowMinutes) - 530),
        location: locAm,
        note: 'Morning desk',
      });
    }
    if (!isToday || nowMinutes >= 850) {
      workstationIntervals.push({
        id: `${idPrefix}-ws-${dateStr}-pm`,
        date: dateStr,
        startTime: atMin(830).toISOString(),
        endTime: atMin(Math.min(1070, nowMinutes)).toISOString(),
        durationMinutes: Math.max(0, Math.min(1070, nowMinutes) - 830),
        location: locPm,
        note: 'Afternoon desk',
      });
    }

    // Guarantee at least 1 focus session even right around 09:00-09:50
    if (isToday && sessions.length === 0 && nowMinutes >= 540) {
      const dur = Math.min(25, Math.max(15, nowMinutes - 515));
      const endMin = Math.max(dur, nowMinutes - 2);
      const startIso = atMin(endMin - dur).toISOString();
      const endIso = atMin(endMin).toISOString();
      const dInfo = pick(rng, DEMO_DUNGEON_POOL);
      const rewardPick = pick(rng, DEMO_REWARD_CARDS);
      const sessionId = `${idPrefix}-sess-${dateStr}-0`;
      const note = pick(rng, dInfo.notes);
      sessions.push({
        id: sessionId,
        dungeonId: dInfo.id,
        duration: dur,
        focusDuration: dur,
        restDuration: 0,
        distractions: { internal: 0, external: 0, unavoidable: 0 },
        timestamp: endIso,
        startTime: startIso,
        endTime: endIso,
        coinsEarned: dur,
        xpEarned: dur,
        rewardName: rewardPick.name,
        rewardIcon: rewardPick.icon,
        note,
        period: 'morning',
        assignedDateStr: dateStr,
        tags: [...dInfo.tags],
      });
      ledgerEntries.push({
        id: `${idPrefix}-led-${dateStr}-f0`,
        settlementDate: dateStr,
        startedAt: startIso,
        endedAt: endIso,
        event: dInfo.event,
        categoryId: dInfo.categoryId,
        tagId: dInfo.tagId,
        dungeonId: dInfo.id,
        note,
        location: locAm,
        source: 'countdown',
        linkedSessionId: sessionId,
        settledDungeonId: dInfo.id,
        settledMinutes: dur,
        settledCoins: dur,
        settledXp: dur,
      });
      focusMinutes += dur;
    }
  }

  const ratingPct = 78 + Math.floor(rng() * 19);
  const dailyLog: DailyLog = {
    title: pick(rng, DEMO_DAY_TITLES),
    rating: Math.round(ratingPct / 2) / 10,
    mood: pick(rng, DEMO_MOODS),
    moodScore: ratingPct >= 88 ? 5 : 4,
    sleepTime,
    wakeTime,
    sleepDurationMin: sleepMin,
    reflection: pick(rng, DEMO_DAY_NOTES),
  };

  return { sessions, ledgerEntries, workstationIntervals, dailyLog, focusMinutes };
}

function buildDemoTodos(todayStr: string): TodayTodo[] {
  return [
    {
      id: 'todo-1',
      title: 'Run',
      dungeonId: 'd-routine-run',
      completed: true,
      durationMinutes: 25,
      date: todayStr,
      source: 'routine',
      tags: ['tag-fitness'],
    },
    {
      id: 'todo-2',
      title: 'Read',
      dungeonId: 'd-routine-paper',
      completed: true,
      durationMinutes: 50,
      date: todayStr,
      source: 'routine',
      tags: ['tag-reading'],
    },
    {
      id: 'todo-3',
      title: 'Lab',
      dungeonId: 'd-thesis-p2-1',
      completed: false,
      durationMinutes: 50,
      date: todayStr,
      source: 'expedition',
      tags: ['tag-research'],
    },
    {
      id: 'todo-4',
      title: 'Code',
      dungeonId: 'd-rust-2',
      completed: false,
      durationMinutes: 25,
      date: todayStr,
      source: 'ddl',
      tags: ['tag-coding'],
    },
    {
      id: 'todo-5',
      title: 'Draft',
      dungeonId: 'd-thesis-p3',
      completed: false,
      durationMinutes: 25,
      date: todayStr,
      source: 'manual',
      tags: ['tag-writing'],
    },
  ];
}

/**
 * Simple showcase dataset for preview & testing.
 * Every label, remark, reward, and note is intentionally <= 5 words,
 * every single day in the 30-day window has Focus + Ledger + DailyLog data,
 * and new days are auto-generated when the calendar advances.
 */
export function buildPreviewDemoData(
  baseDate: Date = new Date(),
  seedOffset: number = 0
): PreviewDemoBundle {
  const now = baseDate;
  const todayStr = format(now, 'yyyy-MM-dd');
  const currentWeekStr = format(now, 'yyyy-' + Math.ceil(now.getDate() / 7));
  const currentMonthStr = format(now, 'yyyy-MM');

  const ledgerInit = buildInitialLedgerDefaults(DEMO_TAGS);
  const tags: Tag[] = ledgerInit.tags;
  const ledgerCategories: LedgerCategory[] = ledgerInit.ledgerCategories;
  const ledgerFavorites: LedgerFavorite[] = [
    { id: 'fav-run', event: 'Run', categoryId: LEDGER_CAT_IDS.life, tagId: 'tag-fitness', dungeonId: 'd-routine-run' },
    { id: 'fav-read', event: 'Read', categoryId: LEDGER_CAT_IDS.study, tagId: 'tag-reading', dungeonId: 'd-routine-paper' },
    { id: 'fav-lab', event: 'Lab', categoryId: LEDGER_CAT_IDS.work, tagId: 'tag-research', dungeonId: 'd-thesis-p2-1' },
    { id: 'fav-code', event: 'Code', categoryId: LEDGER_CAT_IDS.study, tagId: 'tag-coding', dungeonId: 'd-rust-2' },
    { id: 'fav-write', event: 'Write', categoryId: LEDGER_CAT_IDS.work, tagId: 'tag-writing', dungeonId: 'd-thesis-p3' },
  ];

  // Major goals (all <= 5 words)
  const majorDungeons: MajorDungeon[] = [
    {
      id: 'm-thesis',
      name: 'Thesis',
      description: 'Lab and draft',
      status: 'active',
      isFinalized: true,
      deadline: format(addDays(now, 14), 'yyyy-MM-dd'),
      tags: ['tag-research', 'tag-writing'],
      rewards: [
        { type: 'coins', amount: 500 },
        { type: 'xp', amount: 800 },
      ],
    },
    {
      id: 'm-routine',
      name: 'Daily',
      description: 'Simple daily habits',
      status: 'active',
      isRoutine: true,
      routineType: 'daily',
      lastRoutineReset: todayStr,
      rewards: [
        { type: 'coins', amount: 120 },
        { type: 'xp', amount: 150 },
      ],
    },
    {
      id: 'm-rust',
      name: 'App',
      description: 'Side project API',
      status: 'active',
      isFinalized: false,
      deadline: format(addDays(now, 21), 'yyyy-MM-dd'),
      tags: ['tag-coding'],
      rewards: [
        { type: 'coins', amount: 400 },
        { type: 'xp', amount: 600 },
      ],
    },
    {
      id: 'm-stat-completed',
      name: 'Midterm',
      description: 'Past exam review',
      status: 'completed',
      isFinalized: true,
      completedAt: subDays(now, 5).toISOString(),
      tags: ['tag-research', 'tag-reading'],
      rewards: [{ type: 'coins', amount: 300 }],
    },
    {
      id: 'm-seminar-archived',
      name: 'Archive',
      description: 'Old term notes',
      status: 'archived',
      isFinalized: true,
      completedAt: subDays(now, 24).toISOString(),
      tags: ['tag-archived'],
      rewards: [{ type: 'coins', amount: 100 }],
    },
  ];

  // Sub-dungeons (all <= 5 words)
  const dungeons: Dungeon[] = [
    {
      id: 'd-thesis-p1',
      name: 'Prep',
      description: 'Setup lab steps',
      targetMinutes: 350,
      totalFocusTime: 250,
      rewardCoins: 0,
      rewardXP: 0,
      rewardText: '',
      rewards: [{ type: 'coins', amount: 100 }],
      isLongTerm: true,
      status: 'active',
      parentId: 'm-thesis',
      tags: ['tag-reading'],
    },
    {
      id: 'd-thesis-p1-1',
      name: 'Papers',
      description: 'Short paper notes',
      targetMinutes: 150,
      totalFocusTime: 150,
      completedAt: subDays(now, 4).toISOString(),
      rewardCoins: 0,
      rewardXP: 0,
      rewardText: '',
      rewards: [{ type: 'coins', amount: 100 }],
      isLongTerm: true,
      status: 'completed',
      parentId: 'd-thesis-p1',
      tags: ['tag-reading'],
    },
    {
      id: 'd-thesis-p1-2',
      name: 'Pilot',
      description: 'First test run',
      targetMinutes: 200,
      totalFocusTime: 100,
      deadline: format(addDays(now, 3), 'yyyy-MM-dd'),
      rewardCoins: 0,
      rewardXP: 0,
      rewardText: '',
      rewards: [{ type: 'coins', amount: 100 }],
      isLongTerm: true,
      status: 'active',
      parentId: 'd-thesis-p1',
      tags: ['tag-research'],
    },
    {
      id: 'd-thesis-p2',
      name: 'Lab',
      description: 'Three clean runs',
      targetMinutes: 400,
      totalFocusTime: 150,
      rewardCoins: 0,
      rewardXP: 0,
      rewardText: '',
      rewards: [{ type: 'coins', amount: 150 }],
      isLongTerm: true,
      status: 'active',
      parentId: 'm-thesis',
      tags: ['tag-research'],
    },
    {
      id: 'd-thesis-p2-1',
      name: 'Batch',
      description: 'Cell batch check',
      targetMinutes: 250,
      totalFocusTime: 100,
      deadline: format(addDays(now, 6), 'yyyy-MM-dd'),
      rewardCoins: 0,
      rewardXP: 0,
      rewardText: '',
      rewards: [{ type: 'coins', amount: 120 }],
      isLongTerm: true,
      status: 'active',
      parentId: 'd-thesis-p2',
      tags: ['tag-research'],
    },
    {
      id: 'd-thesis-p2-2',
      name: 'Plots',
      description: 'Export chart ratios',
      targetMinutes: 150,
      totalFocusTime: 50,
      rewardCoins: 0,
      rewardXP: 0,
      rewardText: '',
      rewards: [{ type: 'coins', amount: 80 }],
      isLongTerm: true,
      status: 'active',
      parentId: 'd-thesis-p2',
      tags: ['tag-research'],
    },
    {
      id: 'd-thesis-p3',
      name: 'Draft',
      description: 'Write methods text',
      targetMinutes: 200,
      totalFocusTime: 75,
      deadline: format(addDays(now, 9), 'yyyy-MM-dd'),
      rewardCoins: 0,
      rewardXP: 0,
      rewardText: '',
      rewards: [{ type: 'coins', amount: 120 }],
      isLongTerm: true,
      status: 'active',
      parentId: 'm-thesis',
      tags: ['tag-writing'],
    },
    {
      id: 'd-routine-run',
      name: 'Run',
      description: '5 km easy run',
      targetMinutes: 25,
      totalFocusTime: 25,
      completedAt: now.toISOString(),
      rewardCoins: 0,
      rewardXP: 0,
      rewardText: '',
      rewards: [{ type: 'coins', amount: 30 }],
      isLongTerm: true,
      status: 'completed',
      parentId: 'm-routine',
      isRoutine: true,
      routineType: 'daily',
      lastRoutineReset: todayStr,
      tags: ['tag-fitness'],
    },
    {
      id: 'd-routine-paper',
      name: 'Read',
      description: 'One short paper',
      targetMinutes: 50,
      totalFocusTime: 50,
      completedAt: now.toISOString(),
      rewardCoins: 0,
      rewardXP: 0,
      rewardText: '',
      rewards: [{ type: 'coins', amount: 40 }],
      isLongTerm: true,
      status: 'completed',
      parentId: 'm-routine',
      isRoutine: true,
      routineType: 'daily',
      lastRoutineReset: todayStr,
      tags: ['tag-reading'],
    },
    {
      id: 'd-routine-lang',
      name: 'Vocab',
      description: '25 min cards',
      targetMinutes: 50,
      totalFocusTime: 25,
      rewardCoins: 0,
      rewardXP: 0,
      rewardText: '',
      rewards: [{ type: 'coins', amount: 30 }],
      isLongTerm: true,
      status: 'active',
      parentId: 'm-routine',
      isRoutine: true,
      routineType: 'daily',
      lastRoutineReset: todayStr,
      tags: ['tag-lang'],
    },
    {
      id: 'd-routine-art',
      name: 'Sketch',
      description: 'Weekly draw practice',
      targetMinutes: 125,
      totalFocusTime: 75,
      rewardCoins: 0,
      rewardXP: 0,
      rewardText: '',
      rewards: [{ type: 'text', amount: 1, rewardText: 'Art break' }],
      isLongTerm: true,
      status: 'active',
      parentId: 'm-routine',
      isRoutine: true,
      routineType: 'weekly',
      lastRoutineReset: currentWeekStr,
      tags: ['tag-art'],
    },
    {
      id: 'd-rust-1',
      name: 'API',
      description: 'Core routes done',
      targetMinutes: 100,
      totalFocusTime: 100,
      completedAt: subDays(now, 2).toISOString(),
      rewardCoins: 0,
      rewardXP: 0,
      rewardText: '',
      rewards: [{ type: 'coins', amount: 80 }],
      isLongTerm: true,
      status: 'completed',
      parentId: 'm-rust',
      tags: ['tag-coding'],
    },
    {
      id: 'd-rust-2',
      name: 'Export',
      description: 'Fix CSV export',
      targetMinutes: 150,
      totalFocusTime: 75,
      deadline: format(addDays(now, 5), 'yyyy-MM-dd'),
      rewardCoins: 0,
      rewardXP: 0,
      rewardText: '',
      rewards: [{ type: 'coins', amount: 100 }],
      isLongTerm: true,
      status: 'active',
      parentId: 'm-rust',
      tags: ['tag-coding'],
    },
    {
      id: 'd-rust-3',
      name: 'Speed',
      description: 'Tune slow views',
      isOpenEnded: true,
      totalFocusTime: 160,
      rewardCoins: 0,
      rewardXP: 0,
      rewardText: '',
      rewards: [{ type: 'coins', amount: 60 }],
      isLongTerm: true,
      status: 'active',
      parentId: 'm-rust',
      tags: ['tag-coding'],
    },
    {
      id: 'd-stat-1',
      name: 'Sets',
      description: 'Problem sets done',
      targetMinutes: 150,
      totalFocusTime: 150,
      completedAt: subDays(now, 8).toISOString(),
      rewardCoins: 0,
      rewardXP: 0,
      rewardText: '',
      rewards: [{ type: 'coins', amount: 80 }],
      isLongTerm: true,
      status: 'completed',
      parentId: 'm-stat-completed',
      tags: ['tag-research'],
    },
    {
      id: 'd-stat-2',
      name: 'Map',
      description: 'Key topic map',
      targetMinutes: 150,
      totalFocusTime: 150,
      completedAt: subDays(now, 5).toISOString(),
      rewardCoins: 0,
      rewardXP: 0,
      rewardText: '',
      rewards: [{ type: 'coins', amount: 90 }],
      isLongTerm: true,
      status: 'completed',
      parentId: 'm-stat-completed',
      tags: ['tag-reading'],
    },
    {
      id: 'd-arch-1',
      name: 'Slides',
      description: 'Old slide deck',
      targetMinutes: 100,
      totalFocusTime: 100,
      completedAt: subDays(now, 24).toISOString(),
      rewardCoins: 0,
      rewardXP: 0,
      rewardText: '',
      rewards: [{ type: 'coins', amount: 50 }],
      isLongTerm: true,
      status: 'archived',
      parentId: 'm-seminar-archived',
      tags: ['tag-archived'],
    },
    {
      id: 'd-standalone-review',
      name: 'Review',
      description: 'Sort weekly notes',
      targetMinutes: 50,
      totalFocusTime: 25,
      rewardCoins: 0,
      rewardXP: 0,
      rewardText: '',
      rewards: [{ type: 'coins', amount: 40 }],
      isLongTerm: true,
      status: 'active',
      isRoutine: true,
      routineType: 'weekly',
      lastRoutineReset: currentWeekStr,
      tags: ['tag-writing'],
    },
  ];

  // Generate 30 consecutive days (no skipped days!)
  const history: StudySession[] = [];
  const ledgerEntries: LedgerEntry[] = [];
  const workstationLogs: Record<string, WorkstationInterval[]> = {};
  const dailyLogs: Record<string, DailyLog> = {};
  let todayFocusMinutes = 0;

  for (let daysAgo = 29; daysAgo >= 0; daysAgo--) {
    const dayDate = subDays(now, daysAgo);
    const dateStr = format(dayDate, 'yyyy-MM-dd');
    const dayData = generateDemoDayBundle(dayDate, {
      now,
      seedOffset,
      dayIndex: 29 - daysAgo,
      idPrefix: 'demo',
    });

    history.push(...dayData.sessions);
    ledgerEntries.push(...dayData.ledgerEntries);
    if (dayData.workstationIntervals.length > 0) {
      workstationLogs[dateStr] = dayData.workstationIntervals;
    }
    dailyLogs[dateStr] = dayData.dailyLog;
    if (daysAgo === 0) todayFocusMinutes = dayData.focusMinutes;
  }

  history.sort(
    (a, b) => new Date(b.endTime || b.timestamp).getTime() - new Date(a.endTime || a.timestamp).getTime()
  );
  const sortedLedger = sortLedgerEntries(ledgerEntries);

  const journalBookmarks = [
    todayStr,
    format(subDays(now, 2), 'yyyy-MM-dd'),
    format(subDays(now, 5), 'yyyy-MM-dd'),
  ];

  const todayTodos = buildDemoTodos(todayStr);

  // Simple reward history (all <= 5 words)
  const rewardHistory: RewardHistoryItem[] = [
    {
      id: 'rh-1',
      name: 'Break Scroll',
      rarity: 'epic',
      source: 'Explore',
      timestamp: new Date(now.getTime() - 3600 * 1000).toISOString(),
      type: 'text',
      rewardText: '5 min break',
      redeemed: false,
      note: 'Lab',
      sessionGoal: 50,
      sessionDuration: 50,
    },
    {
      id: 'rh-2',
      name: 'Snack Pass',
      rarity: 'SR',
      color: 'purple',
      source: 'Gacha',
      timestamp: subDays(now, 1).toISOString(),
      type: 'text',
      rewardText: 'Favorite snack',
      redeemed: false,
    },
    {
      id: 'rh-3',
      name: 'Song Break',
      rarity: 'common',
      source: 'Explore',
      timestamp: subDays(now, 1).toISOString(),
      type: 'text',
      rewardText: 'One song',
      redeemed: false,
      note: 'Read',
      sessionGoal: 25,
      sessionDuration: 25,
    },
    {
      id: 'rh-4',
      name: 'Coffee',
      rarity: 'rare',
      source: 'Shop',
      timestamp: subDays(now, 2).toISOString(),
      type: 'text',
      rewardText: 'Hot coffee',
      redeemed: false,
    },
    {
      id: 'rh-5',
      name: 'Desk Mat',
      rarity: 'B Prize',
      color: 'purple',
      source: 'Gacha',
      timestamp: subDays(now, 3).toISOString(),
      type: 'text',
      rewardText: 'New desk mat',
      redeemed: true,
    },
    {
      id: 'rh-6',
      name: 'Movie Night',
      rarity: 'common',
      source: 'Shop',
      timestamp: subDays(now, 5).toISOString(),
      type: 'text',
      rewardText: 'Watch one movie',
      redeemed: true,
    },
  ];

  // Simple transactions (all <= 5 words)
  const transactionHistory: Transaction[] = [
    {
      id: 'tx-1',
      timestamp: new Date(now.getTime() - 45 * 60 * 1000).toISOString(),
      type: 'coins',
      amount: 50,
      reason: 'Focus done',
    },
    {
      id: 'tx-2',
      timestamp: new Date(now.getTime() - 45 * 60 * 1000).toISOString(),
      type: 'xp',
      amount: 90,
      reason: 'Focus done',
    },
    {
      id: 'tx-3',
      timestamp: subDays(now, 1).toISOString(),
      type: 'coins',
      amount: -100,
      reason: 'Gacha pull',
    },
    {
      id: 'tx-4',
      timestamp: subDays(now, 2).toISOString(),
      type: 'coins',
      amount: -180,
      reason: 'Bought coffee',
    },
  ];

  const pendingRewardChest =
    history.length > 0
      ? [
          {
            session: history[0],
            choices: [
              INITIAL_REWARD_POOL[7],
              INITIAL_REWARD_POOL[9],
              INITIAL_REWARD_POOL[12],
              INITIAL_REWARD_POOL[11],
            ],
          },
        ]
      : [];

  const lastTeamData = {
    team: {
      id: 'GUILD-ASTRAL-01',
      name: 'Study Club',
      description: 'Daily focus group',
      createdAt: subDays(now, 30).getTime(),
      myUserId: 'demo-scholar-aria',
      config: {
        permission: 'captain_only',
        targetType: 'weekly_time',
        targetValue: 3600,
        rewardType: 'text',
        rewardContent: 'Team dinner',
        joinRule: 'direct',
        resetTime: '04:00',
      },
      members: [
        {
          userId: 'demo-scholar-aria',
          uniqueId: DEMO_USER_UNIQUE_ID,
          name: 'Aria',
          avatar: 'wizard',
          title: 'Scholar',
          bio: 'Thesis and run.',
          level: 42,
          joinedAt: subDays(now, 30).getTime(),
          totalFocusTime: 4280,
          cycleFocusTime: 1120,
          cycleKey: currentWeekStr,
          isCaptain: true,
          lastActive: now.getTime() - 10 * 60 * 1000,
        },
        {
          userId: 'demo-scholar-kaelen',
          uniqueId: 'ID-KAEL2',
          name: 'Kaelen',
          avatar: 'knight',
          title: 'Builder',
          bio: 'Code and games.',
          level: 38,
          joinedAt: subDays(now, 28).getTime(),
          totalFocusTime: 3890,
          cycleFocusTime: 960,
          cycleKey: currentWeekStr,
          isCaptain: false,
          lastActive: now.getTime() - 35 * 60 * 1000,
        },
        {
          userId: 'demo-scholar-lyra',
          uniqueId: 'ID-LYRA9',
          name: 'Lyra',
          avatar: 'sage',
          title: 'Reader',
          bio: 'Papers and art.',
          level: 35,
          joinedAt: subDays(now, 25).getTime(),
          totalFocusTime: 3420,
          cycleFocusTime: 850,
          cycleKey: currentWeekStr,
          isCaptain: false,
          lastActive: now.getTime() - 2 * 3600 * 1000,
        },
      ],
    },
    messages: [
      {
        id: 'tm-1',
        userId: 'demo-scholar-kaelen',
        name: 'Kaelen',
        avatar: 'knight',
        content: 'Three blocks done.',
        timestamp: now.getTime() - 2 * 3600 * 1000,
      },
      {
        id: 'tm-2',
        userId: 'demo-scholar-aria',
        name: 'Aria',
        avatar: 'wizard',
        content: 'Good work today.',
        timestamp: now.getTime() - 95 * 60 * 1000,
      },
    ],
    events: [
      {
        id: 'te-1',
        type: 'focus',
        content: 'Aria finished 50m',
        timestamp: now.getTime() - 45 * 60 * 1000,
      },
      {
        id: 'te-2',
        type: 'focus',
        content: 'Kaelen finished 25m',
        timestamp: now.getTime() - 110 * 60 * 1000,
      },
    ],
  };

  const sageConversations = [
    {
      id: 'sage-conv-1',
      title: 'Plan',
      updatedAt: now.getTime() - 3 * 3600 * 1000,
      messages: [
        {
          role: 'user' as const,
          content: 'Split lab and writing.',
          timestamp: now.getTime() - 3.2 * 3600 * 1000,
        },
        {
          role: 'assistant' as const,
          content: 'Lab mornings, write afternoons.',
          timestamp: now.getTime() - 3.1 * 3600 * 1000,
        },
      ],
    },
  ];

  const state: AppState = {
    level: 42,
    xp: 840,
    coins: 4850,
    talentPoints: 5,
    deathDefyingMedals: 3,
    doubleXpCards: 2,
    doubleXpActive: true,
    currentDungeonId: 'd-thesis-p2-1',
    history,
    rewardHistory,
    transactionHistory,
    lastStudyDate: todayStr,
    streak: 30,
    dailyFocusMinutes: todayFocusMinutes,
    lastDailyReset: todayStr,
    lastWeeklyReset: currentWeekStr,
    lastMonthlyReset: currentMonthStr,
    patchedDays: [],
    dailyRerollUsed: false,
    inventory: ['coffee_bean', 'bookmark'],
    userName: 'Aria',
    userUniqueId: DEMO_USER_UNIQUE_ID,
    userTitle: 'Scholar',
    userBio: 'Simple demo profile',
    userAvatar: 'wizard',
    todayTodos,
    devModeEnabled: false,
    xpPerMinuteMode: 'fixed',
    xpPerMinute: 1,
    coinPerMinuteMode: 'fixed',
    coinsPerFocusMinute: 1,
    rewardChestIntervalMinutes: 25,
    theme: 'daylight',
    autoTheme: false,
    dayTheme: 'daylight',
    nightTheme: 'night',
    autoThemeDayStart: '08:00',
    autoThemeNightStart: '20:00',
    heatmapScaleMax: 8,
    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    gachaAnimation: 'card',
    ichibanAnimation: 'scratch',
    gachaAllowOverlap: false,
    defaultMarkdownEnabled: true,
    efficiencyRatingConfig: {
      autoCalculateOnOpen: true,
      maxDistractionsPerHour: 10,
      completionRateWeight: 70,
      focusQualityWeight: 30,
      ratingDisplayPreference: 'efficiency',
      targetTimeMode: 'daily_goal',
      capMetrics: true,
    },
    requireFocusConfirmation: false,
    timerBannerCompactMode: false,
    timerSkipVictoryMode: 'none',
    timerBannerShortcuts: ['pomodoro', 'short_break', 'long_break'],
    dailyLogs,
    journalBookmarks,
    reflectionTemplates: [
      {
        id: 'preset-1',
        name: 'Daily',
        content: '### Done\n- \n\n### Next\n- ',
      },
      {
        id: 'preset-2',
        name: 'Simple',
        content: '### Good\n- \n\n### Fix\n- ',
      },
    ],
    autoLoadTemplateId: 'preset-1',
    autoLoadTemplateMode: 'empty',
    rewardPoolMode: 'fixed',
    rewardPool: INITIAL_REWARD_POOL,
    pendingRewardChest,
    shopItems: [
      { id: 'shop-1', name: 'Coffee', price: 180, description: 'Hot drink' },
      { id: 'shop-2', name: 'Movie Night', price: 500, description: 'One film' },
      { id: 'shop-3', name: 'Book', price: 1200, description: 'New book' },
      { id: 'shop-4', name: 'Desk Gear', price: 2500, description: 'Tidy upgrade' },
      { id: 'shop-5', name: 'Day Trip', price: 8000, description: 'Weekend off' },
    ],
    gachaPools: [
      {
        id: 'standard_gacha',
        name: 'Standard',
        type: 'gacha',
        cost: 100,
        rarities: [
          { id: 'SSR', name: 'SSR', color: 'amber', weight: 5, rarityValue: 5 },
          { id: 'SR', name: 'SR', color: 'purple', weight: 15, rarityValue: 4 },
          { id: 'R', name: 'R', color: 'blue', weight: 80, rarityValue: 3 },
        ],
        items: [
          { rarity: 'SSR', name: 'Weekend Trip', rarityValue: 5 },
          { rarity: 'SR', name: 'Nice Dinner', rarityValue: 4 },
          { rarity: 'R', name: 'Short Nap', rarityValue: 3 },
        ],
      },
      {
        id: 'ichiban_1',
        name: 'Prize Draw',
        type: 'ichiban',
        cost: 50,
        items: [
          { rarity: 'A Prize', name: 'Artbook', count: 1, initialCount: 1, color: 'amber', rarityValue: 5 },
          { rarity: 'B Prize', name: 'Desk Mat', count: 1, initialCount: 2, color: 'purple', rarityValue: 4 },
          { rarity: 'C Prize', name: 'Tea Tin', count: 4, initialCount: 5, color: 'blue', rarityValue: 3 },
          { rarity: 'D Prize', name: 'Game Pass', count: 9, initialCount: 12, color: 'emerald', rarityValue: 2 },
          { rarity: 'LastOne', name: 'Headphones', count: 1, initialCount: 1, color: 'rose', rarityValue: 6 },
        ],
      },
    ],
    activeGachaPoolId: 'standard_gacha',
    activeIchibanPoolId: 'ichiban_1',
    sagePrompts: DEFAULT_SAGE_PROMPTS,
    sageConversations,
    activeSageConversationId: 'sage-conv-1',
    workstationLocations: [...DEMO_LOCATIONS],
    workstationLogs,
    dailyProgressGoal: 200,
    useSameDailyProgressGoalEveryDay: true,
    statsViewOpts: {
      showDailyBar: true,
      showWeeklyBar: true,
      showRoutineTracker: true,
      showWorkstationTracker: true,
      showSleepTracker: true,
      showTagTracker: true,
      showHeatmap: true,
      averageCalculationBase: 'active_days',
      yAxisMaxMode: 'dynamic',
    },
    tags,
    ledgerCategories,
    ledgerEntries: sortedLedger,
    ledgerFavorites,
    ledgerDefaultsSeeded: true,
    lastTeamData,
    account: null,
    schemaVersion: CURRENT_SCHEMA_VERSION,
  };

  return { state, dungeons, majorDungeons };
}

/**
 * If the active local save is the preview demo dataset and the calendar has
 * moved to a newer day since the last generation, automatically appends fresh
 * simple data (Focus + Ledger + Workstation + DailyLog) for each missing day.
 */
export function ensureDemoDataUpToDate(
  now: Date = new Date(),
  storage: Storage | null = typeof window !== 'undefined' ? window.localStorage : null
): boolean {
  if (!storage) return false;
  const raw = storage.getItem('scholars_dungeon_state');
  if (!raw) return false;

  try {
    const parsed = JSON.parse(raw) as AppState;
    if (!isDemoStateActive(parsed)) return false;

    const todayStr = format(now, 'yyyy-MM-dd');
    const lastDateStr = storage.getItem(DEMO_LAST_DATE_KEY) || parsed.lastStudyDate || '';
    if (lastDateStr === todayStr) return false;

    let startGap = 1;
    if (lastDateStr && /^\d{4}-\d{2}-\d{2}$/.test(lastDateStr)) {
      const diff = differenceInCalendarDays(now, parseISO(lastDateStr));
      if (diff <= 0) return false;
      startGap = Math.min(diff, 30);
    } else {
      startGap = 1;
    }

    const existingHistory = Array.isArray(parsed.history) ? parsed.history : [];
    const existingLedger = Array.isArray(parsed.ledgerEntries) ? parsed.ledgerEntries : [];
    const existingWs = parsed.workstationLogs ? { ...parsed.workstationLogs } : {};
    const existingDaily = parsed.dailyLogs ? { ...parsed.dailyLogs } : {};

    const newSessions: StudySession[] = [];
    const newLedger: LedgerEntry[] = [];
    const generatedDates = new Set<string>();
    let todayFocus = parsed.dailyFocusMinutes || 0;

    for (let daysAgo = startGap - 1; daysAgo >= 0; daysAgo--) {
      const dayDate = subDays(now, daysAgo);
      const dateStr = format(dayDate, 'yyyy-MM-dd');
      const hasSessions = existingHistory.some((s) => s.assignedDateStr === dateStr);
      const hasLedger = existingLedger.some((e) => e.settlementDate === dateStr);
      if (hasSessions && hasLedger) continue;

      const dayBundle = generateDemoDayBundle(dayDate, {
        now,
        seedOffset: now.getTime() % 1000,
        dayIndex: startGap - daysAgo,
        idPrefix: 'demo-auto',
      });
      generatedDates.add(dateStr);
      if (!hasSessions) newSessions.push(...dayBundle.sessions);
      if (!hasLedger) newLedger.push(...dayBundle.ledgerEntries);
      if (!existingWs[dateStr] && dayBundle.workstationIntervals.length > 0) {
        existingWs[dateStr] = dayBundle.workstationIntervals;
      }
      if (!existingDaily[dateStr]) {
        existingDaily[dateStr] = dayBundle.dailyLog;
      }
      if (daysAgo === 0) todayFocus = dayBundle.focusMinutes;
    }

    if (newSessions.length === 0 && newLedger.length === 0) {
      storage.setItem(DEMO_LAST_DATE_KEY, todayStr);
      return false;
    }

    const mergedHistory = [...newSessions, ...existingHistory].sort(
      (a, b) => new Date(b.endTime || b.timestamp).getTime() - new Date(a.endTime || a.timestamp).getTime()
    );
    const mergedLedger = sortLedgerEntries([...existingLedger, ...newLedger]);
    const extraCoins = newSessions.reduce((sum, s) => sum + (s.coinsEarned || 0), 0);
    const extraXp = newSessions.reduce((sum, s) => sum + (s.xpEarned || 0), 0);

    const updatedState: AppState = {
      ...parsed,
      history: mergedHistory,
      ledgerEntries: mergedLedger,
      workstationLogs: existingWs,
      dailyLogs: existingDaily,
      coins: (parsed.coins || 0) + extraCoins,
      xp: (parsed.xp || 0) + extraXp,
      lastStudyDate: todayStr,
      lastDailyReset: todayStr,
      dailyFocusMinutes: todayFocus,
      streak: (parsed.streak || 0) + Math.min(generatedDates.size, startGap),
      todayTodos: buildDemoTodos(todayStr),
      schemaVersion: CURRENT_SCHEMA_VERSION,
    };

    storage.setItem('scholars_dungeon_state', JSON.stringify(updatedState));
    storage.setItem(DEMO_LAST_DATE_KEY, todayStr);
    return true;
  } catch {
    return false;
  }
}

/**
 * Replaces today's generated demo records with a freshly randomized day bundle
 * (useful from the Developer Panel).
 */
export function regenerateTodayDemoData(now: Date = new Date()): boolean {
  const raw = localStorage.getItem('scholars_dungeon_state');
  if (!raw) return false;
  try {
    const parsed = JSON.parse(raw) as AppState;
    if (!isDemoStateActive(parsed)) return false;

    const todayStr = format(now, 'yyyy-MM-dd');
    const seedOffset = Math.floor(Math.random() * 1_000_000);
    const dayBundle = generateDemoDayBundle(now, {
      now,
      seedOffset,
      dayIndex: now.getDate(),
      idPrefix: `demo-r${seedOffset % 9999}`,
    });

    const filteredHistory = (parsed.history || []).filter((s) => s.assignedDateStr !== todayStr);
    const filteredLedger = (parsed.ledgerEntries || []).filter((e) => e.settlementDate !== todayStr);
    const nextWs = { ...(parsed.workstationLogs || {}) };
    if (dayBundle.workstationIntervals.length > 0) {
      nextWs[todayStr] = dayBundle.workstationIntervals;
    } else {
      delete nextWs[todayStr];
    }
    const nextDaily = { ...(parsed.dailyLogs || {}), [todayStr]: dayBundle.dailyLog };

    const updatedState: AppState = {
      ...parsed,
      history: [...dayBundle.sessions, ...filteredHistory].sort(
        (a, b) => new Date(b.endTime || b.timestamp).getTime() - new Date(a.endTime || a.timestamp).getTime()
      ),
      ledgerEntries: sortLedgerEntries([...filteredLedger, ...dayBundle.ledgerEntries]),
      workstationLogs: nextWs,
      dailyLogs: nextDaily,
      lastStudyDate: todayStr,
      lastDailyReset: todayStr,
      dailyFocusMinutes: dayBundle.focusMinutes,
      todayTodos: buildDemoTodos(todayStr),
      schemaVersion: CURRENT_SCHEMA_VERSION,
    };

    localStorage.setItem('scholars_dungeon_state', JSON.stringify(updatedState));
    localStorage.setItem(DEMO_LAST_DATE_KEY, todayStr);
    return true;
  } catch {
    return false;
  }
}

export function loadPreviewDemoDataIntoStorage(seedOffset: number = 0): void {
  const existingMain = localStorage.getItem('scholars_dungeon_state');
  const existingDungeons = localStorage.getItem('scholars_dungeon_state_dungeons');
  const existingMajors = localStorage.getItem('scholars_dungeon_state_major_dungeons');

  // Preserve non-demo backup if not already backed up
  if (existingMain && !localStorage.getItem(PRE_DEMO_BACKUP_KEY)) {
    try {
      const parsed = JSON.parse(existingMain);
      if (parsed?.userUniqueId !== DEMO_USER_UNIQUE_ID) {
        localStorage.setItem(
          PRE_DEMO_BACKUP_KEY,
          JSON.stringify({
            state: existingMain,
            dungeons: existingDungeons || '[]',
            majorDungeons: existingMajors || '[]',
          })
        );
      }
    } catch {
      // ignore parse errors
    }
  }

  const now = new Date();
  const todayStr = format(now, 'yyyy-MM-dd');
  const demo = buildPreviewDemoData(now, seedOffset);
  localStorage.setItem('scholars_dungeon_state', JSON.stringify(demo.state));
  localStorage.setItem('scholars_dungeon_state_dungeons', JSON.stringify(demo.dungeons));
  localStorage.setItem('scholars_dungeon_state_major_dungeons', JSON.stringify(demo.majorDungeons));
  localStorage.removeItem('timer_stopwatch_state');
  localStorage.setItem(DEMO_SEEDED_FLAG_KEY, 'true');
  localStorage.setItem(DEMO_LAST_DATE_KEY, todayStr);
}

export function restorePreDemoBackupFromStorage(): boolean {
  const raw = localStorage.getItem(PRE_DEMO_BACKUP_KEY);
  if (!raw) return false;
  try {
    const backup = JSON.parse(raw);
    if (backup.state) {
      localStorage.setItem('scholars_dungeon_state', backup.state);
      localStorage.setItem('scholars_dungeon_state_dungeons', backup.dungeons || '[]');
      localStorage.setItem('scholars_dungeon_state_major_dungeons', backup.majorDungeons || '[]');
      localStorage.removeItem(PRE_DEMO_BACKUP_KEY);
      localStorage.removeItem(DEMO_LAST_DATE_KEY);
      return true;
    }
  } catch {
    // ignore
  }
  return false;
}

export function downloadPreviewDemoJsonFile(): void {
  const demo = buildPreviewDemoData(new Date());
  const exportPayload = {
    ...demo.state,
    dungeons: demo.dungeons,
    majorDungeons: demo.majorDungeons,
    exportDate: new Date().toISOString(),
  };
  downloadJsonBackup(exportPayload, 'scholars_dungeon_preview_demo.json');
}
