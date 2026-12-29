import type {
  AppState,
  DailyLog,
  Dungeon,
  LedgerCategory,
  LedgerEntry,
  LedgerEntrySource,
  LedgerFavorite,
  MajorDungeon,
  SleepStatus,
  StudySession,
  Tag,
  TimeSettings,
} from '../types';
import { getEffectiveDungeonTagIds, getSessionEffectiveTagIds } from './tags';
import {
  getDayStartHour,
  getSessionEffectiveMinutes,
  getSessionEndTime,
  getSessionSettlementDate,
  getSessionStartTime,
  getSettlementDay,
} from './utils';

export const LEDGER_CAT_IDS = {
  work: 'cat_work',
  study: 'cat_study',
  life: 'cat_life',
  leisure: 'cat_leisure',
  social: 'cat_social',
  sleep: 'cat_sleep',
  drift: 'cat_drift',
} as const;

export const DEFAULT_CATEGORY_KEYWORDS: Record<string, string[]> = {
  [LEDGER_CAT_IDS.life]: [
    '洗澡', '洗漱', '刷牙', '洗脸', '吹头', '收拾', '洗衣', '晒衣', '快递', '买',
    '上厕所', '卫生间', '医院', '抢号', '休息', '醒来', '起床', '下床',
  ],
  [LEDGER_CAT_IDS.leisure]: ['术力口', '视频', '电影', '番剧', '听歌', 'video', 'music'],
  [LEDGER_CAT_IDS.sleep]: ['睡着', '入睡', '午睡', '睡觉', 'やすみ', 'sleep', 'nap'],
  [LEDGER_CAT_IDS.drift]: [
    '刷手机', '玩手机', '耍手机', '小红书', '刷视频', '睡不着', '不记得', '发呆', '无意识', 'scroll', 'drift',
  ],
};

export function getEffectiveCategoryKeywords(category: Pick<LedgerCategory, 'id' | 'keywords'>): string[] {
  if (Array.isArray(category.keywords)) {
    return category.keywords;
  }
  return DEFAULT_CATEGORY_KEYWORDS[category.id] || [];
}

export const DEFAULT_LEDGER_CATEGORIES: LedgerCategory[] = [
  {
    id: LEDGER_CAT_IDS.work,
    name: 'Work',
    color: 'indigo',
    countsAsProductive: true,
    order: 0,
  },
  {
    id: LEDGER_CAT_IDS.study,
    name: 'Study',
    color: 'sky',
    countsAsProductive: true,
    order: 1,
  },
  {
    id: LEDGER_CAT_IDS.life,
    name: 'Life',
    color: 'teal',
    keywords: [...DEFAULT_CATEGORY_KEYWORDS[LEDGER_CAT_IDS.life]],
    order: 2,
  },
  {
    id: LEDGER_CAT_IDS.leisure,
    name: 'Leisure',
    color: 'violet',
    keywords: [...DEFAULT_CATEGORY_KEYWORDS[LEDGER_CAT_IDS.leisure]],
    order: 3,
  },
  {
    id: LEDGER_CAT_IDS.social,
    name: 'Social',
    color: 'rose',
    order: 4,
  },
  {
    id: LEDGER_CAT_IDS.sleep,
    name: 'Sleep',
    color: 'cyan',
    isSleep: true,
    keywords: [...DEFAULT_CATEGORY_KEYWORDS[LEDGER_CAT_IDS.sleep]],
    order: 5,
  },
  {
    id: LEDGER_CAT_IDS.drift,
    name: 'Drift',
    color: 'amber',
    keywords: [...DEFAULT_CATEGORY_KEYWORDS[LEDGER_CAT_IDS.drift]],
    order: 6,
  },
];

export const DEFAULT_LEDGER_TAGS: Tag[] = [
  {
    id: 'tag_thesis',
    name: 'Thesis',
    color: 'indigo',
    categoryId: LEDGER_CAT_IDS.work,
    keywords: ['论文', '文献', 'wgcna', 'cytoscape', '基因', '汇报', '导师', '老师讨论', 'thesis', 'paper'],
  },
  {
    id: 'tag_coursework',
    name: 'Coursework',
    color: 'indigo',
    categoryId: LEDGER_CAT_IDS.work,
    keywords: ['课业', '作业', '形势与政策', '填表', '开会', 'coursework', 'homework', 'class'],
  },
  {
    id: 'tag_reading',
    name: 'Reading',
    color: 'sky',
    categoryId: LEDGER_CAT_IDS.study,
    keywords: ['阅读', '看书', '奇特的一生', '寂寞的游戏', '单词', '复盘', '日记', 'reading', 'book', 'review'],
  },
  {
    id: 'tag_coding',
    name: 'Coding',
    color: 'sky',
    categoryId: LEDGER_CAT_IDS.study,
    keywords: ['代码', 'vibecoding', 'vibe coding', 'bug', 'sd', 'coding', 'dev', '记账', '账单'],
  },
  {
    id: 'tag_meal',
    name: 'Meal',
    color: 'teal',
    categoryId: LEDGER_CAT_IDS.life,
    keywords: ['吃饭', '早餐', '午餐', '晚餐', '宵夜', '外卖', '烤鸡', '麦当劳', '老乡鸡', '馄饨', '肠粉', '海苔', '吃东西', 'meal', 'eat', 'dinner', 'lunch'],
  },
  {
    id: 'tag_commute',
    name: 'Commute',
    color: 'teal',
    categoryId: LEDGER_CAT_IDS.life,
    keywords: ['通勤', '回寝', '出门', '下楼', '骑车', '骑自行车', '打车', '前往', '抵达', '去自习室', '回学校', 'commute', 'walk'],
  },
  {
    id: 'tag_workout',
    name: 'Workout',
    color: 'teal',
    categoryId: LEDGER_CAT_IDS.life,
    keywords: ['运动', '健身', '跑步', '跑步机', '深蹲', '拉伸', '散步', 'workout', 'gym', 'run'],
  },
  {
    id: 'tag_gaming',
    name: 'Gaming',
    color: 'violet',
    categoryId: LEDGER_CAT_IDS.leisure,
    keywords: ['游戏', '卫戍协议', '卫', '明日方舟', 'game', 'gaming'],
  },
  {
    id: 'tag_chat',
    name: 'Chat',
    color: 'rose',
    categoryId: LEDGER_CAT_IDS.social,
    keywords: ['聊天', '电话', '找安宁', '陪', '朋友', 'chat', 'call', 'friend'],
  },
];

export const DEFAULT_LEDGER_FAVORITES: LedgerFavorite[] = [
  { id: 'fav_thesis', event: 'Thesis', categoryId: LEDGER_CAT_IDS.work, tagId: 'tag_thesis' },
  { id: 'fav_reading', event: 'Review / Reading', categoryId: LEDGER_CAT_IDS.study, tagId: 'tag_reading' },
  { id: 'fav_meal', event: 'Meal', categoryId: LEDGER_CAT_IDS.life, tagId: 'tag_meal' },
  { id: 'fav_gaming', event: 'Gaming', categoryId: LEDGER_CAT_IDS.leisure, tagId: 'tag_gaming' },
  { id: 'fav_drift', event: 'Phone Scrolling', categoryId: LEDGER_CAT_IDS.drift },
  { id: 'fav_sleep', event: 'Sleep', categoryId: LEDGER_CAT_IDS.sleep },
];

export const generateLedgerId = (prefix = 'led') =>
  `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;

export function getActiveLedgerCategories(state: Pick<AppState, 'ledgerCategories'>): LedgerCategory[] {
  const list = Array.isArray(state.ledgerCategories) && state.ledgerCategories.length > 0
    ? state.ledgerCategories
    : DEFAULT_LEDGER_CATEGORIES;
  return [...list].sort((a, b) => a.order - b.order);
}

/**
 * Resolves the category that should receive sleep blocks. The built-in id is
 * only a fallback: users can rename/restyle the Sleep category, and a custom
 * category flagged as Sleep must win over the legacy id.
 */
export function getSleepCategoryId(categories?: LedgerCategory[]): string {
  const list = Array.isArray(categories) ? categories : [];
  return (
    list.find((c) => c && c.isSleep && !c.archived)?.id ||
    list.find((c) => c && c.isSleep)?.id ||
    LEDGER_CAT_IDS.sleep
  );
}

export function isSleepCategoryId(
  categoryId: string | null | undefined,
  categories?: LedgerCategory[]
): boolean {
  if (!categoryId) return false;
  if (Array.isArray(categories) && categories.length > 0) {
    return categories.some((c) => c && c.id === categoryId && Boolean(c.isSleep));
  }
  return categoryId === LEDGER_CAT_IDS.sleep;
}

export function getLeisureCategoryId(categories?: LedgerCategory[]): string {
  const list = Array.isArray(categories) ? categories : [];
  const builtin = list.find((c) => c && c.id === LEDGER_CAT_IDS.leisure);
  if (builtin && !builtin.archived) return builtin.id;
  const fallback =
    list.find((c) => c && !c.archived && !c.isSleep)?.id ||
    list.find((c) => c && !c.isSleep)?.id;
  return fallback || builtin?.id || LEDGER_CAT_IDS.leisure;
}

export function getSettlementDayEndMs(dateStr: string, timeSettings?: TimeSettings): number | null {
  if (!dateStr || !/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return null;
  const [y, m, d] = dateStr.split('-').map(Number);
  if (!y || !m || !d) return null;
  const start = new Date(y, m - 1, d, getDayStartHour(timeSettings), 0, 0, 0).getTime();
  return Number.isFinite(start) ? start + 24 * 60 * 60_000 : null;
}

export function getOpenLedgerEntryCutoffMs(
  entry: Pick<LedgerEntry, 'settlementDate'>,
  nowMs: number,
  timeSettings?: TimeSettings
): number {
  if (!entry.settlementDate) return nowMs;
  const today = getSettlementDay(new Date(nowMs), timeSettings);
  if (entry.settlementDate < today) {
    const dayEnd = getSettlementDayEndMs(entry.settlementDate, timeSettings);
    if (dayEnd !== null) return Math.min(nowMs, dayEnd);
  }
  return nowMs;
}

export function isOpenLedgerEntryLive(
  entry: Pick<LedgerEntry, 'endedAt' | 'settlementDate'>,
  nowMs = Date.now(),
  timeSettings?: TimeSettings
): boolean {
  if (entry.endedAt) return false;
  if (!entry.settlementDate) return true;
  return entry.settlementDate >= getSettlementDay(new Date(nowMs), timeSettings);
}

/**
 * Seeds the initial 7 Ledger categories and starter linked tags once without
 * clobbering any user-created tags or future edits/deletions.
 */
export function buildInitialLedgerDefaults(existingTags: Tag[] = []): {
  ledgerCategories: LedgerCategory[];
  tags: Tag[];
  ledgerFavorites: LedgerFavorite[];
  ledgerDefaultsSeeded: boolean;
} {
  const mergedTags = [...existingTags];
  const existingByLower = new Map<string, number>();
  mergedTags.forEach((t, idx) => existingByLower.set(t.name.trim().toLowerCase(), idx));

  for (const starter of DEFAULT_LEDGER_TAGS) {
    const key = starter.name.trim().toLowerCase();
    const existingIdx = existingByLower.get(key);
    if (existingIdx !== undefined) {
      const cur = mergedTags[existingIdx];
      if (!cur.categoryId) {
        mergedTags[existingIdx] = {
          ...cur,
          categoryId: starter.categoryId,
          keywords: cur.keywords?.length ? cur.keywords : starter.keywords,
        };
      }
    } else {
      mergedTags.push({ ...starter });
    }
  }

  return {
    ledgerCategories: DEFAULT_LEDGER_CATEGORIES.map((c) => ({ ...c })),
    tags: mergedTags,
    ledgerFavorites: DEFAULT_LEDGER_FAVORITES.map((f) => ({ ...f })),
    ledgerDefaultsSeeded: true,
  };
}

/**
 * Maps common Chinese/English category names (including v9 Excel categories) to
 * the best matching LedgerCategory ID.
 */
const CATEGORY_ALIASES: Record<string, string[]> = {
  [LEDGER_CAT_IDS.work]: ['work', '工作', '论文', '任务', 'focus'],
  [LEDGER_CAT_IDS.study]: ['study', '学习', '阅读', '复盘'],
  [LEDGER_CAT_IDS.life]: ['life', '生活', '生活照料', '日常', '休息'],
  [LEDGER_CAT_IDS.leisure]: ['leisure', 'entertainment', '娱乐', 'play', '游戏'],
  [LEDGER_CAT_IDS.social]: ['social', '社交', '聊天'],
  [LEDGER_CAT_IDS.sleep]: ['sleep', '睡觉', '睡眠', '午睡', '入睡', '睡着'],
  [LEDGER_CAT_IDS.drift]: ['drift', 'unconscious', '无意识度过', '无意识', '刷手机', '荒废'],
};

export function matchCategoryByLabel(
  rawLabel: string | null | undefined,
  categories: LedgerCategory[]
): string | null {
  const norm = (rawLabel || '').trim().toLowerCase();
  if (!norm) return null;

  // Exact match on current category name
  const exact = categories.find((c) => !c.archived && c.name.trim().toLowerCase() === norm);
  if (exact) return exact.id;

  // Alias match
  for (const [canonicalId, aliases] of Object.entries(CATEGORY_ALIASES)) {
    if (aliases.some((a) => norm === a || norm.includes(a))) {
      const byId = categories.find((c) => !c.archived && c.id === canonicalId);
      if (byId) return byId.id;
    }
  }

  // Substring fallback on category name
  const partial = categories.find((c) => !c.archived && norm.includes(c.name.trim().toLowerCase()));
  return partial ? partial.id : null;
}

/**
 * Resolves an explicit Tag / secondary-category label from an import column.
 * Uses exact case-insensitive name matching and prefers a tag linked to
 * `preferredCategoryId` when names collide.
 */
export function matchTagByLabel(
  rawLabel: string | null | undefined,
  tags: Tag[],
  preferredCategoryId?: string | null
): Tag | null {
  const norm = (rawLabel || '').trim().toLowerCase();
  if (!norm) return null;

  const active = tags.filter((t) => !t.archived && t.name.trim().toLowerCase() === norm);
  if (active.length === 0) return null;
  if (preferredCategoryId) {
    const preferred = active.find((t) => t.categoryId === preferredCategoryId);
    if (preferred) return preferred;
  }
  return active[0];
}

/**
 * Infers a suggested { categoryId, tagId } from free-text event descriptions
 * using user tag keywords + built-in Lyubishev heuristics.
 */
export function inferCategoryAndTagFromEvent(
  eventText: string,
  categories: LedgerCategory[],
  tags: Tag[]
): { categoryId: string | null; tagId?: string } {
  // 1. Check user tags (name + keywords). Exact hits beat partial hits, and
  // longer matches win so short keywords like "sd" do not shadow specific ones.
  const text = (eventText || '').trim().toLowerCase();
  if (!text) return { categoryId: null };

  let bestTag: Tag | null = null;
  let bestScore = 0;
  for (const tag of tags) {
    if (tag.archived) continue;
    const needles: Array<{ value: string; isName: boolean }> = [];
    const nameKey = (tag.name || '').trim().toLowerCase();
    if (nameKey) needles.push({ value: nameKey, isName: true });
    for (const rawKeyword of tag.keywords || []) {
      const keyword = (rawKeyword || '').trim().toLowerCase();
      if (keyword) needles.push({ value: keyword, isName: false });
    }
    for (const { value, isName } of needles) {
      let score = 0;
      if (text === value) {
        score = 4000 + value.length * 10 + (isName ? 5 : 0);
      } else if (text.includes(value)) {
        score = value.length * 10;
      }
      if (score > bestScore) {
        bestScore = score;
        bestTag = tag;
      }
    }
  }

  if (bestTag) {
    const matchedTag = bestTag;
    const catId = matchedTag.categoryId && categories.some((c) => c.id === matchedTag.categoryId && !c.archived)
      ? matchedTag.categoryId
      : null;
    return { categoryId: catId, tagId: matchedTag.id };
  }

  // 2. Level-1 category keywords (user-editable, seeded with built-in defaults).
  // Exact hits beat partial hits, and longer keyword matches win.
  let bestCategory: LedgerCategory | null = null;
  let bestCatScore = 0;
  for (const cat of categories) {
    if (!cat || cat.archived) continue;
    const keywords = getEffectiveCategoryKeywords(cat);
    for (const rawKeyword of keywords) {
      const value = (rawKeyword || '').trim().toLowerCase();
      if (!value) continue;
      let score = 0;
      if (text === value) {
        score = 4000 + value.length * 10;
      } else if (text.includes(value)) {
        score = value.length * 10;
      }
      if (score > bestCatScore) {
        bestCatScore = score;
        bestCategory = cat;
      }
    }
  }

  if (bestCategory) {
    return { categoryId: bestCategory.id };
  }

  return { categoryId: null };
}

export type RematchUnclassifiedScope = '7d' | '30d' | 'all';

export interface RematchUnclassifiedMatch {
  entryId: string;
  event: string;
  settlementDate: string;
  startedAt: string;
  nextCategoryId: string | null;
  nextTagId?: string;
}

export interface RematchUnclassifiedPreview {
  scope: RematchUnclassifiedScope;
  totalUnclassifiedInScope: number;
  matches: RematchUnclassifiedMatch[];
}

function subtractDaysFromDateStr(dateStr: string, days: number): string {
  const parts = dateStr.split('-').map(Number);
  if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n))) return dateStr;
  const d = new Date(parts[0], parts[1] - 1, parts[2], 12, 0, 0, 0);
  d.setDate(d.getDate() - days);
  return toLocalCalendarDateStr(d);
}

/**
 * Previews which unclassified (no categoryId and no tagId, non-pause) Ledger
 * entries within the requested date scope can now be auto-classified using the
 * latest Level-1 category & Level-2 tag keywords.
 */
export function previewRematchUnclassifiedLedgerEntries(
  entries: LedgerEntry[],
  categories: LedgerCategory[],
  tags: Tag[],
  scope: RematchUnclassifiedScope = '30d',
  nowMs = Date.now(),
  timeSettings?: TimeSettings
): RematchUnclassifiedPreview {
  const activeCategories = categories.filter((c) => !c.archived);
  const activeTags = tags.filter((t) => !t.archived);

  let cutoffDate: string | null = null;
  if (scope === '7d' || scope === '30d') {
    const todayStr = getSettlementDay(new Date(nowMs), timeSettings);
    cutoffDate = subtractDaysFromDateStr(todayStr, scope === '7d' ? 6 : 29);
  }

  let totalUnclassifiedInScope = 0;
  const matches: RematchUnclassifiedMatch[] = [];

  for (const entry of entries) {
    if (!entry || entry.isPause) continue;
    if (entry.categoryId || entry.tagId) continue;
    const trimmedEvent = (entry.event || '').trim();
    if (!trimmedEvent) continue;

    const entryDay =
      entry.settlementDate ||
      (entry.startedAt ? getSettlementDay(new Date(entry.startedAt), timeSettings) : '');
    if (cutoffDate && entryDay && entryDay < cutoffDate) continue;

    totalUnclassifiedInScope += 1;

    const inferred = inferCategoryAndTagFromEvent(trimmedEvent, activeCategories, activeTags);
    if (inferred.categoryId || inferred.tagId) {
      matches.push({
        entryId: entry.id,
        event: entry.event,
        settlementDate: entryDay,
        startedAt: entry.startedAt,
        nextCategoryId: inferred.categoryId,
        nextTagId: inferred.tagId,
      });
    }
  }

  matches.sort((a, b) => {
    const tDiff = new Date(b.startedAt).getTime() - new Date(a.startedAt).getTime();
    if (Number.isFinite(tDiff) && tDiff !== 0) return tDiff;
    return b.settlementDate.localeCompare(a.settlementDate);
  });

  return {
    scope,
    totalUnclassifiedInScope,
    matches,
  };
}

/**
 * Applies a batch of unclassified-entry re-matches to Ledger entries, keeping
 * Sleep settlementDate rules intact when an entry is reclassified as Sleep.
 */
export function applyRematchUnclassifiedLedgerEntries(
  entries: LedgerEntry[],
  matches: RematchUnclassifiedMatch[],
  categories?: LedgerCategory[],
  timeSettings?: TimeSettings
): LedgerEntry[] {
  if (!matches.length) return entries;
  const matchMap = new Map<string, RematchUnclassifiedMatch>();
  for (const m of matches) {
    matchMap.set(m.entryId, m);
  }

  let changed = false;
  const next = entries.map((entry) => {
    const patch = matchMap.get(entry.id);
    if (!patch) return entry;
    if (entry.categoryId === patch.nextCategoryId && entry.tagId === patch.nextTagId) {
      return entry;
    }
    changed = true;
    const updated: LedgerEntry = {
      ...entry,
      categoryId: patch.nextCategoryId,
      tagId: patch.nextTagId,
    };
    if (isSleepCategoryId(updated.categoryId, categories)) {
      updated.settlementDate = getLedgerEntrySettlementDate(updated, categories, timeSettings);
    }
    return updated;
  });

  return changed ? sortLedgerEntries(next) : entries;
}

export interface FreeActivityAutoTagPatch {
  categoryId: string | null;
  tagId?: string;
  tagAutoAssigned: boolean;
}

/**
 * Computes the Category & Tag patch for a free-task name change. Empty or
 * auto-assigned selections follow keyword inference, while a non-empty manual
 * pick is locked and yields null so it is never overwritten.
 */
export function getFreeActivityAutoTagPatch(
  eventText: string,
  categories: LedgerCategory[],
  tags: Tag[],
  current: { categoryId: string | null; tagId?: string; tagAutoAssigned?: boolean }
): FreeActivityAutoTagPatch | null {
  const currentCategoryId = current.categoryId ?? null;
  const hasSelection = Boolean(currentCategoryId || current.tagId);
  if (!current.tagAutoAssigned && hasSelection) return null;

  const inferred = inferCategoryAndTagFromEvent(eventText, categories, tags);
  const categoryId = inferred.categoryId ?? null;
  const tagId = inferred.tagId;
  const tagAutoAssigned = Boolean(categoryId || tagId);
  if (
    categoryId === currentCategoryId &&
    tagId === current.tagId &&
    tagAutoAssigned === Boolean(current.tagAutoAssigned)
  ) {
    return null;
  }
  return { categoryId, tagId, tagAutoAssigned };
}

/**
 * Resolves two-way Category <-> Tag linkage when picking a Tag.
 */
export function resolveCategoryFromTag(
  tagId: string | undefined,
  tags: Tag[],
  fallbackCategoryId: string | null = null
): string | null {
  if (!tagId) return fallbackCategoryId;
  const tag = tags.find((t) => t.id === tagId);
  return tag?.categoryId ?? fallbackCategoryId;
}

/**
 * Resolves Tag & Category inherited from an Expedition (Dungeon / MajorDungeon).
 */
export function resolveTagAndCategoryFromDungeon(
  dungeonId: string | null | undefined,
  dungeons: Dungeon[],
  majorDungeons: MajorDungeon[],
  tags: Tag[],
  categories: LedgerCategory[]
): { tagId?: string; categoryId: string | null } {
  const safeCategories = Array.isArray(categories) ? categories : [];
  const tagIds = getEffectiveDungeonTagIds(dungeonId, dungeons, majorDungeons);
  const firstTagId = tagIds[0];
  if (firstTagId) {
    // Explicit references keep resolving even when a category or tag was
    // archived, otherwise historical sessions/ledger entries silently fall
    // back to Work.
    const levelOneCat = safeCategories.find((c) => c.id === firstTagId);
    if (levelOneCat) {
      return { categoryId: levelOneCat.id };
    }
    const tag = tags.find((t) => t.id === firstTagId);
    if (tag) {
      const cat = tag.categoryId
        ? safeCategories.find((c) => c.id === tag.categoryId)?.id ?? null
        : null;
      const fallbackCat =
        safeCategories.find((c) => c.id === LEDGER_CAT_IDS.work && !c.archived) ||
        safeCategories.find((c) => !c.archived) ||
        safeCategories.find((c) => c.id === LEDGER_CAT_IDS.work) ||
        safeCategories[0];
      return { tagId: tag.id, categoryId: cat || fallbackCat?.id || null };
    }
  }
  const workCat =
    safeCategories.find((c) => c.id === LEDGER_CAT_IDS.work && !c.archived) ||
    safeCategories.find((c) => !c.archived) ||
    safeCategories.find((c) => c.id === LEDGER_CAT_IDS.work) ||
    safeCategories[0];
  return { categoryId: workCat ? workCat.id : null };
}

/**
 * Parses flexible clock input ("1018", "9:5", "14:37", "0:24") into normalized "HH:mm".
 */
export function parseClockInput(raw: string): string | null {
  const s = (raw || '').trim().replace('：', ':');
  let h = -1;
  let m = -1;
  if (/^\d{1,2}:\d{1,2}$/.test(s)) {
    const [hs, ms] = s.split(':').map(Number);
    h = hs;
    m = ms;
  } else if (/^\d{3,4}$/.test(s)) {
    const padded = s.padStart(4, '0');
    h = Number(padded.slice(0, 2));
    m = Number(padded.slice(2, 4));
  } else {
    return null;
  }
  if (!Number.isFinite(h) || !Number.isFinite(m) || h < 0 || h > 23 || m < 0 || m > 59) {
    return null;
  }
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

export function formatIsoToHHMM(iso: string | undefined): string {
  if (!iso) return '--:--';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '--:--';
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

export function formatMinutesCompact(mins: number): string {
  const total = Math.max(0, Math.round(mins));
  const h = Math.floor(total / 60);
  const m = total % 60;
  if (h === 0) return `${m}m`;
  if (m === 0) return `${h}h`;
  return `${h}h ${m}m`;
}

/**
 * Builds a local ISO timestamp for `settlementDate` + `HH:mm`.
 * Automatically handles post-midnight timestamps (e.g. 00:24 after 23:45 on the
 * same settlement day, or clocks earlier than `dayStartHour` when belonging to
 * the previous night).
 */
export function buildPointIso(
  settlementDate: string,
  hhmm: string,
  prevIso?: string,
  dayStartHour = 4
): string {
  const [y, mo, da] = settlementDate.split('-').map(Number);
  const [h, m] = hhmm.split(':').map(Number);
  const base = new Date(y, mo - 1, da, h, m, 0, 0);

  if (prevIso) {
    const prevMs = new Date(prevIso).getTime();
    if (Number.isFinite(prevMs) && base.getTime() < prevMs) {
      // Advance by +1 day when crossing midnight (e.g. 23:45 -> 00:24)
      const nextDay = new Date(base.getTime() + 86400_000);
      if (nextDay.getTime() - prevMs <= 16 * 3600_000) {
        return nextDay.toISOString();
      }
    }
  } else if (h < dayStartHour && dayStartHour > 0) {
    // Standalone early-morning point on a settlement day that starts at dayStartHour
    // Keep on calendar date if user explicitly entered early-morning wake/sleep, unless prevIso pushes it.
  }

  return base.toISOString();
}

function toLocalCalendarDateStr(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(
    date.getDate()
  ).padStart(2, '0')}`;
}

/**
 * Resolves the canonical settlement date for any Ledger entry.
 *
 * Non-sleep entries follow `getSettlementDay(startedAt, timeSettings)`.
 * Closed sleep entries belong to the day they wake up on (so e.g. sleeping
 * 03:38–09:17 or 23:30–07:30 under a 04:00 night-owl boundary always belongs to
 * the wake-up settlement day instead of leaking onto the previous day).
 */
export function getLedgerEntrySettlementDate(
  entry: Pick<LedgerEntry, 'id' | 'startedAt' | 'endedAt' | 'categoryId' | 'settlementDate'>,
  categories?: LedgerCategory[],
  timeSettings?: TimeSettings
): string {
  const startDate = new Date(entry.startedAt);
  if (Number.isNaN(startDate.getTime())) {
    return entry.settlementDate || '';
  }

  if (isSleepCategoryId(entry.categoryId, categories)) {
    if (entry.endedAt) {
      const endDate = new Date(entry.endedAt);
      if (!Number.isNaN(endDate.getTime()) && endDate.getTime() > startDate.getTime()) {
        const startCal = toLocalCalendarDateStr(startDate);
        const endCal = toLocalCalendarDateStr(endDate);
        if (endCal > startCal) return endCal;
        if (entry.id?.startsWith('slp_') && entry.settlementDate === endCal) {
          return endCal;
        }
        return getSettlementDay(endDate, timeSettings);
      }
    }
    return entry.settlementDate || getSettlementDay(startDate, timeSettings);
  }

  return getSettlementDay(startDate, timeSettings);
}

/**
 * Normalizes `settlementDate` on all closed sleep entries so overnight/early-morning
 * sleep blocks always live on their wake-up settlement day. Returns the original
 * array reference when no entries needed adjustment.
 */
export function normalizeSleepEntrySettlementDates(
  entries: LedgerEntry[],
  categories?: LedgerCategory[],
  timeSettings?: TimeSettings
): LedgerEntry[] {
  let changed = false;
  const next = entries.map((entry) => {
    if (!entry.endedAt || !isSleepCategoryId(entry.categoryId, categories)) {
      return entry;
    }
    const canonical = getLedgerEntrySettlementDate(entry, categories, timeSettings);
    if (!canonical || canonical === entry.settlementDate) return entry;
    changed = true;
    return { ...entry, settlementDate: canonical };
  });
  return changed ? sortLedgerEntries(next) : entries;
}

/**
 * Resolves a sleep entry's edited start clock (`HH:mm`) against its end time so
 * editing an overnight sleep start time (e.g. `03:38` -> `03:15` or `23:30`)
 * stays strictly before `endedAt` (within 24h) instead of jumping to +1 day.
 */
export function resolveSleepStartIsoBeforeEnd(
  hhmm: string,
  endedAtIso: string
): string | null {
  const endDate = new Date(endedAtIso);
  if (Number.isNaN(endDate.getTime())) return null;
  const [h, m] = hhmm.split(':').map(Number);
  if (!Number.isFinite(h) || !Number.isFinite(m)) return null;
  const sameDay = new Date(
    endDate.getFullYear(),
    endDate.getMonth(),
    endDate.getDate(),
    h,
    m,
    0,
    0
  );
  if (sameDay.getTime() < endDate.getTime()) {
    return sameDay.toISOString();
  }
  const prevDay = new Date(
    endDate.getFullYear(),
    endDate.getMonth(),
    endDate.getDate() - 1,
    h,
    m,
    0,
    0
  );
  return prevDay.toISOString();
}

/**
 * Resolves an interactive clock input (`HH:mm`) inside a Ledger List day view.
 * Unlike sequential paste (`buildPointIso`), backfilling an earlier clock time
 * (e.g. entering `09:00` when the last entry is `16:00`) ALWAYS stays on
 * `settlementDate` so it sorts chronologically before later entries.
 * Only genuine post-midnight night-owl inputs (when `night.start > night.end`,
 * `h < night.end`, and the day already has late-night entries) advance to `+1d`.
 */
export function buildListPointIso(
  settlementDate: string,
  hhmm: string,
  options?: {
    timeSettings?: TimeSettings;
    existingDayEntries?: LedgerEntry[];
    referenceStartedAtIso?: string;
    allowPostMidnight?: boolean;
  }
): string {
  const [y, mo, da] = settlementDate.split('-').map(Number);
  const [h, m] = hhmm.split(':').map(Number);
  const sameDay = new Date(y, mo - 1, da, h, m, 0, 0);

  if (options?.allowPostMidnight !== false) {
    const ts = options?.timeSettings;
    const isNightOwl = Boolean(ts && ts.night.start > ts.night.end);
    const nightCutoffHour = isNightOwl ? ts!.night.end : 0;
    if (isNightOwl && h < nightCutoffHour) {
      const refCal = options?.referenceStartedAtIso
        ? toLocalCalendarDateStr(new Date(options.referenceStartedAtIso))
        : null;
      const refAlreadyPostMidnight = Boolean(refCal && refCal > settlementDate);
      const refExplicitlySameOrEarlierDay = Boolean(refCal && refCal <= settlementDate);
      // For a night-owl settlement day (e.g. 04:00 -> next day 03:59), any brand-new
      // entry with clock hour < nightCutoffHour belongs to +1d even if the day has
      // no late-night entries yet. Only edits anchored to an explicit same/earlier
      // reference timestamp stay on `settlementDate`.
      if (refAlreadyPostMidnight || !refExplicitlySameOrEarlierDay) {
        return new Date(y, mo - 1, da + 1, h, m, 0, 0).toISOString();
      }
    }
  }

  return sameDay.toISOString();
}

export interface TrailingEndAnchor {
  sourceEntryId: string;
  endedAtIso: string;
  isPostMidnight: boolean;
}

/**
 * Returns the trailing end-time anchor for a Ledger List day when the last
 * entry is closed and its end time does not cross into the next day.
 */
export function getTrailingEndAnchor(
  dayEntries: LedgerEntry[],
  selectedDate: string,
  options?: {
    timeSettings?: TimeSettings;
    categories?: LedgerCategory[];
    nextDayFirstStartMs?: number | null;
  }
): TrailingEndAnchor | null {
  if (dayEntries.length === 0) return null;
  const lastEntry = dayEntries[dayEntries.length - 1];
  if (!lastEntry.endedAt) return null;

  const startMs = new Date(lastEntry.startedAt).getTime();
  const endMs = new Date(lastEntry.endedAt).getTime();
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) {
    return null;
  }
  if (endMs - startMs >= 24 * 60 * 60_000) return null;

  const endDate = new Date(endMs);
  const ts = options?.timeSettings;
  const endCalDate = toLocalCalendarDateStr(endDate);
  const isPostMidnight = endCalDate > selectedDate;

  if (isPostMidnight) {
    const isNightOwl = Boolean(ts && ts.night.start > ts.night.end);
    const isSleep = Boolean(
      lastEntry.categoryId &&
        options?.categories?.some((c) => c.id === lastEntry.categoryId && c.isSleep)
    );
    if (!isNightOwl || isSleep) return null;

    const [y, mo, da] = selectedDate.split('-').map(Number);
    const nightBoundaryMs = new Date(y, mo - 1, da + 1, ts!.night.end, 0, 0, 0).getTime();
    if (!Number.isFinite(nightBoundaryMs) || endMs >= nightBoundaryMs) return null;

    if (
      options?.nextDayFirstStartMs !== undefined &&
      options.nextDayFirstStartMs !== null &&
      endMs >= options.nextDayFirstStartMs
    ) {
      return null;
    }
  }

  return {
    sourceEntryId: lastEntry.id,
    endedAtIso: lastEntry.endedAt,
    isPostMidnight,
  };
}

export interface LedgerChainAnomaly {
  kind: 'gap' | 'overlap';
  afterEntryId: string;
  beforeEntryId: string;
  gapStartIso: string;
  gapEndIso: string;
  diffMinutes: number;
  recordedDurationMin: number;
  spanToNextMin: number;
}

/**
 * Checks every consecutive pair in a chronologically sorted day list to detect
 * missing gaps (duration < next.startedAt - cur.startedAt) or overlaps
 * (duration > next.startedAt - cur.startedAt).
 */
export function detectLedgerDayAnomalies(
  dayEntries: LedgerEntry[],
  nowMs = Date.now(),
  timeSettings?: TimeSettings
): Map<string, LedgerChainAnomaly> {
  const result = new Map<string, LedgerChainAnomaly>();
  if (dayEntries.length < 2) return result;

  for (let i = 0; i < dayEntries.length - 1; i++) {
    const cur = dayEntries[i];
    const next = dayEntries[i + 1];
    const curStartMs = new Date(cur.startedAt).getTime();
    const nextStartMs = new Date(next.startedAt).getTime();
    const curEndMs = cur.endedAt
      ? new Date(cur.endedAt).getTime()
      : getOpenLedgerEntryCutoffMs(cur, nowMs, timeSettings);
    if (!Number.isFinite(curStartMs) || !Number.isFinite(nextStartMs) || !Number.isFinite(curEndMs)) {
      continue;
    }

    const curEndIso = cur.endedAt || new Date(curEndMs).toISOString();
    const recordedDurationMin = getEntryDurationMinutes(cur, nowMs, timeSettings);
    const spanToNextMin = Math.round((nextStartMs - curStartMs) / 60_000);
    const rawGapMs = nextStartMs - curEndMs;
    const diffMin = spanToNextMin - recordedDurationMin;

    if (
      rawGapMs >= 60_000 ||
      (rawGapMs > 0 && diffMin >= 1 && formatIsoToHHMM(curEndIso) !== formatIsoToHHMM(next.startedAt))
    ) {
      const diffMinutes = Math.max(1, diffMin > 0 ? diffMin : Math.round(rawGapMs / 60_000));
      result.set(cur.id, {
        kind: 'gap',
        afterEntryId: cur.id,
        beforeEntryId: next.id,
        gapStartIso: curEndIso,
        gapEndIso: next.startedAt,
        diffMinutes,
        recordedDurationMin,
        spanToNextMin,
      });
    } else if (rawGapMs <= -60_000 && recordedDurationMin > spanToNextMin) {
      const diffMinutes = Math.max(1, recordedDurationMin - spanToNextMin);
      result.set(cur.id, {
        kind: 'overlap',
        afterEntryId: cur.id,
        beforeEntryId: next.id,
        gapStartIso: next.startedAt,
        gapEndIso: curEndIso,
        diffMinutes,
        recordedDurationMin,
        spanToNextMin,
      });
    }
  }

  return result;
}

export type LedgerListRowRole = 'normal' | 'sleep-start' | 'sleep-end';

export interface LedgerListRowItem {
  rowKey: string;
  entry: LedgerEntry;
  role: LedgerListRowRole;
  /** Chronological anchor ISO for ordering and time-column display. */
  anchorIso: string;
  /** Opposite sleep boundary ISO (`endedAt` for sleep-start, `startedAt` for sleep-end). */
  counterpartIso?: string;
  /** True when a closed sleep-start anchor belongs to sleep counted on a later settlement day. */
  countsOnNextDay?: boolean;
}

/**
 * Builds the chronological row projection for a single settlement day in the
 * Ledger List view. Non-sleep items and short daytime naps render once as
 * normal rows; overnight/primary sleep renders a `sleep-start` (Fell asleep)
 * anchor at bedtime on its start day and a `sleep-end` (Wake up) anchor at
 * wake time on its wake-up day, so a fully recorded day begins with Wake up
 * and ends with Fell asleep without duplicating records or double-counting stats.
 */
export function buildLedgerListRowsForDay(
  allEntries: LedgerEntry[],
  selectedDate: string,
  categories?: LedgerCategory[],
  timeSettings?: TimeSettings
): LedgerListRowItem[] {
  const rows: LedgerListRowItem[] = [];

  for (const entry of allEntries) {
    if (!entry.startedAt) continue;
    const isSleep = isSleepCategoryId(entry.categoryId, categories);

    if (!isSleep) {
      const effectiveDay =
        entry.settlementDate ||
        getSettlementDay(new Date(entry.startedAt), timeSettings);
      if (effectiveDay === selectedDate) {
        rows.push({
          rowKey: entry.id,
          entry,
          role: 'normal',
          anchorIso: entry.startedAt,
        });
      }
      continue;
    }

    const startDate = new Date(entry.startedAt);
    if (Number.isNaN(startDate.getTime())) continue;
    const startDay = getSettlementDay(startDate, timeSettings);

    if (!entry.endedAt) {
      const openDay = startDay || entry.settlementDate;
      if (openDay === selectedDate) {
        rows.push({
          rowKey: entry.id,
          entry,
          role: 'sleep-start',
          anchorIso: entry.startedAt,
        });
      }
      continue;
    }

    const endDay = getLedgerEntrySettlementDate(entry, categories, timeSettings);
    const shouldSplit = startDay !== endDay || isPrimarySleepCandidate(entry, endDay);
    if (!shouldSplit) {
      if (endDay === selectedDate) {
        rows.push({
          rowKey: entry.id,
          entry,
          role: 'normal',
          anchorIso: entry.startedAt,
        });
      }
      continue;
    }

    if (startDay === selectedDate) {
      rows.push({
        rowKey: `${entry.id}__start`,
        entry,
        role: 'sleep-start',
        anchorIso: entry.startedAt,
        counterpartIso: entry.endedAt,
        countsOnNextDay: startDay !== endDay,
      });
    }
    if (endDay === selectedDate) {
      rows.push({
        rowKey: `${entry.id}__end`,
        entry,
        role: 'sleep-end',
        anchorIso: entry.endedAt,
        counterpartIso: entry.startedAt,
      });
    }
  }

  const roleRank = (role: LedgerListRowRole): number => {
    if (role === 'sleep-end') return 0; // Wake up stays above same-minute morning tasks
    if (role === 'sleep-start') return 2; // Fell asleep stays below same-minute evening tasks
    return 1;
  };

  return rows.sort((a, b) => {
    const diff = new Date(a.anchorIso).getTime() - new Date(b.anchorIso).getTime();
    if (diff !== 0) return diff;
    const rankDiff = roleRank(a.role) - roleRank(b.role);
    if (rankDiff !== 0) return rankDiff;
    return a.rowKey.localeCompare(b.rowKey);
  });
}

/**
 * Checks consecutive rows in a List day projection (including `sleep-end` /
 * `sleep-start` bookends) for unlogged gaps or overlaps, keyed by `rowKey`.
 * Skips pairs after `sleep-start` because sleep continues until wake-up.
 */
export function detectLedgerListRowAnomalies(
  rows: LedgerListRowItem[],
  nowMs = Date.now(),
  timeSettings?: TimeSettings
): Map<string, LedgerChainAnomaly> {
  const result = new Map<string, LedgerChainAnomaly>();
  if (rows.length < 2) return result;

  for (let i = 0; i < rows.length - 1; i++) {
    const curRow = rows[i];
    const nextRow = rows[i + 1];
    if (curRow.role === 'sleep-start') continue;

    const curEndIso =
      curRow.role === 'sleep-end'
        ? curRow.anchorIso
        : curRow.entry.endedAt ||
          new Date(getOpenLedgerEntryCutoffMs(curRow.entry, nowMs, timeSettings)).toISOString();
    const curStartMs =
      curRow.role === 'sleep-end'
        ? new Date(curRow.anchorIso).getTime()
        : new Date(curRow.entry.startedAt).getTime();
    const curEndMs = new Date(curEndIso).getTime();
    const nextStartIso = nextRow.anchorIso;
    const nextStartMs = new Date(nextStartIso).getTime();
    if (!Number.isFinite(curStartMs) || !Number.isFinite(curEndMs) || !Number.isFinite(nextStartMs)) {
      continue;
    }

    const recordedDurationMin =
      curRow.role === 'sleep-end'
        ? 0
        : getEntryDurationMinutes(curRow.entry, nowMs, timeSettings);
    const spanToNextMin = Math.round((nextStartMs - curStartMs) / 60_000);
    const rawGapMs = nextStartMs - curEndMs;
    const diffMin = curRow.role === 'sleep-end' ? Math.round(rawGapMs / 60_000) : spanToNextMin - recordedDurationMin;

    if (
      rawGapMs >= 60_000 ||
      (rawGapMs > 0 && diffMin >= 1 && formatIsoToHHMM(curEndIso) !== formatIsoToHHMM(nextStartIso))
    ) {
      const diffMinutes = Math.max(1, diffMin > 0 ? diffMin : Math.round(rawGapMs / 60_000));
      result.set(curRow.rowKey, {
        kind: 'gap',
        afterEntryId: curRow.entry.id,
        beforeEntryId: nextRow.entry.id,
        gapStartIso: curEndIso,
        gapEndIso: nextStartIso,
        diffMinutes,
        recordedDurationMin,
        spanToNextMin,
      });
    } else if (curRow.role !== 'sleep-end' && rawGapMs <= -60_000 && recordedDurationMin > spanToNextMin) {
      const diffMinutes = Math.max(1, recordedDurationMin - spanToNextMin);
      result.set(curRow.rowKey, {
        kind: 'overlap',
        afterEntryId: curRow.entry.id,
        beforeEntryId: nextRow.entry.id,
        gapStartIso: nextStartIso,
        gapEndIso: curEndIso,
        diffMinutes,
        recordedDurationMin,
        spanToNextMin,
      });
    }
  }

  return result;
}

export interface LedgerNavigationTarget {
  dateStr: string;
  subView?: 'calendar' | 'entries' | 'analytics';
  highlightEntryId?: string | null;
  openFillGapForEntryId?: string | null;
}

export interface LedgerNavigationRequest extends LedgerNavigationTarget {
  nonce: number;
}

export interface LedgerDayAuditSummary {
  dayEntries: LedgerEntry[];
  anomalies: LedgerChainAnomaly[];
  gaps: LedgerChainAnomaly[];
  overlaps: LedgerChainAnomaly[];
  gapCount: number;
  totalGapMinutes: number;
  overlapCount: number;
  totalOverlapMinutes: number;
  unclassifiedEntries: LedgerEntry[];
  trailingUnloggedMinutes: number;
  lastClosedEndIso: string | null;
  hasOpenSleepEntry: boolean;
  needsAttention: boolean;
}

/**
 * Summarizes a settlement day's Ledger timeline health for End of the Day
 * settlement: unlogged gaps, overlaps, unclassified items, open sleep status,
 * and trailing unlogged time since the last closed entry.
 */
export function summarizeLedgerDayAudit(
  entries: LedgerEntry[],
  categories: LedgerCategory[],
  dateStr: string,
  nowMs = Date.now(),
  timeSettings?: TimeSettings
): LedgerDayAuditSummary {
  const dayEntries = sortLedgerEntries(
    entries.filter((e) => {
      const effectiveDay =
        e.settlementDate ||
        (e.startedAt ? getSettlementDay(new Date(e.startedAt), timeSettings) : '');
      return effectiveDay === dateStr;
    })
  );

  const anomalyMap = detectLedgerDayAnomalies(dayEntries, nowMs, timeSettings);
  const anomalies = Array.from(anomalyMap.values());
  const gaps: LedgerChainAnomaly[] = [];
  const overlaps: LedgerChainAnomaly[] = [];
  let totalGapMinutes = 0;
  let totalOverlapMinutes = 0;

  for (const anomaly of anomalies) {
    if (anomaly.kind === 'gap') {
      gaps.push(anomaly);
      totalGapMinutes += anomaly.diffMinutes;
    } else {
      overlaps.push(anomaly);
      totalOverlapMinutes += anomaly.diffMinutes;
    }
  }

  const unclassifiedEntries = dayEntries.filter((e) => !e.categoryId && !e.isPause);
  const lastEntry = dayEntries.length > 0 ? dayEntries[dayEntries.length - 1] : null;
  const hasOpenSleepEntry = Boolean(
    lastEntry && !lastEntry.endedAt && isSleepCategoryId(lastEntry.categoryId, categories)
  );

  let trailingUnloggedMinutes = 0;
  let lastClosedEndIso: string | null = null;
  if (
    lastEntry &&
    lastEntry.endedAt &&
    !isSleepCategoryId(lastEntry.categoryId, categories) &&
    getSettlementDay(new Date(nowMs), timeSettings) === dateStr
  ) {
    const lastEndMs = new Date(lastEntry.endedAt).getTime();
    if (Number.isFinite(lastEndMs) && nowMs > lastEndMs) {
      const diffMin = Math.floor((nowMs - lastEndMs) / 60_000);
      if (diffMin >= 5) {
        trailingUnloggedMinutes = diffMin;
        lastClosedEndIso = lastEntry.endedAt;
      }
    }
  }

  return {
    dayEntries,
    anomalies,
    gaps,
    overlaps,
    gapCount: gaps.length,
    totalGapMinutes,
    overlapCount: overlaps.length,
    totalOverlapMinutes,
    unclassifiedEntries,
    trailingUnloggedMinutes,
    lastClosedEndIso,
    hasOpenSleepEntry,
    needsAttention:
      gaps.length > 0 || overlaps.length > 0 || unclassifiedEntries.length > 0,
  };
}

/**
 * Updates an entry's end timestamp directly (e.g. from the trailing end-time
 * anchor row in Ledger List) when the new end time is strictly after start.
 * When closing/adjusting a Sleep entry, keeps its settlementDate synced to its
 * wake-up day.
 */
export function updateEntryEndTime(
  entries: LedgerEntry[],
  entryId: string,
  newEndedAtIso: string,
  options?: { categories?: LedgerCategory[]; timeSettings?: TimeSettings }
): LedgerEntry[] {
  const target = entries.find((e) => e.id === entryId);
  if (!target) return entries;
  const startMs = new Date(target.startedAt).getTime();
  const endMs = new Date(newEndedAtIso).getTime();
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) {
    return entries;
  }
  const updatedTarget: LedgerEntry = { ...target, endedAt: newEndedAtIso };
  if (isSleepCategoryId(updatedTarget.categoryId, options?.categories)) {
    updatedTarget.settlementDate = getLedgerEntrySettlementDate(
      updatedTarget,
      options?.categories,
      options?.timeSettings
    );
  }
  return sortLedgerEntries(entries.map((e) => (e.id === entryId ? updatedTarget : e)));
}

export function getEntryDurationMinutes(
  entry: LedgerEntry,
  nowMs = Date.now(),
  timeSettings?: TimeSettings
): number {
  const s = new Date(entry.startedAt).getTime();
  const e = entry.endedAt
    ? new Date(entry.endedAt).getTime()
    : getOpenLedgerEntryCutoffMs(entry, nowMs, timeSettings);
  if (!Number.isFinite(s) || !Number.isFinite(e) || e <= s) return 0;
  return Math.max(0, Math.round((e - s) / 60_000));
}

export function sortLedgerEntries(entries: LedgerEntry[]): LedgerEntry[] {
  return [...entries].sort((a, b) => {
    const diff = new Date(a.startedAt).getTime() - new Date(b.startedAt).getTime();
    if (diff !== 0) return diff;
    return a.id.localeCompare(b.id);
  });
}

/**
 * Returns true when a closed Sleep entry qualifies as the primary/overnight sleep
 * block for `dateStr` (as opposed to a short daytime nap).
 */
export function isPrimarySleepCandidate(
  entry: LedgerEntry,
  dateStr: string
): boolean {
  if (!entry.endedAt || entry.isPause) return false;
  const startDate = new Date(entry.startedAt);
  const endDate = new Date(entry.endedAt);
  if (Number.isNaN(startDate.getTime()) || Number.isNaN(endDate.getTime())) return false;
  const durationMin = Math.round((endDate.getTime() - startDate.getTime()) / 60_000);
  if (durationMin <= 0) return false;
  if (entry.id.startsWith('slp_')) return true;
  const startCal = toLocalCalendarDateStr(startDate);
  if (startCal < dateStr) return true;
  if (startCal === dateStr && startDate.getHours() < 12) return true;
  if (durationMin >= 240) return true;
  return false;
}

/**
 * Selects the primary/overnight Sleep entry belonging to `dateStr` (ignoring
 * short afternoon naps so Start of Day / Sleep Tracker edits never clobber naps).
 */
export function selectPrimarySleepEntryForDay(
  entries: LedgerEntry[],
  dateStr: string,
  categories?: LedgerCategory[],
  timeSettings?: TimeSettings
): LedgerEntry | null {
  const candidates = entries.filter((entry) => {
    if (!entry.endedAt || entry.isPause) return false;
    if (!isSleepCategoryId(entry.categoryId, categories)) return false;
    const sleepDay = getLedgerEntrySettlementDate(entry, categories, timeSettings);
    if (sleepDay !== dateStr) return false;
    return isPrimarySleepCandidate(entry, dateStr);
  });
  if (candidates.length === 0) return null;

  const sorted = [...candidates].sort((a, b) => {
    const aIsSlp = a.id.startsWith('slp_') ? 1 : 0;
    const bIsSlp = b.id.startsWith('slp_') ? 1 : 0;
    if (aIsSlp !== bIsSlp) return bIsSlp - aIsSlp;
    const durDiff = getEntryDurationMinutes(b) - getEntryDurationMinutes(a);
    if (durDiff !== 0) return durDiff;
    return new Date(a.startedAt).getTime() - new Date(b.startedAt).getTime();
  });
  return sorted[0];
}

export interface DayLedgerSleepSummary {
  primaryEntry: LedgerEntry | null;
  primaryDurationMin: number;
  napDurationMin: number;
  totalSleepMin: number;
  sleepEntryCount: number;
  sleepTime?: string;
  wakeTime?: string;
}

/**
 * Aggregates all closed Sleep entries belonging to `dateStr` into primary
 * overnight sleep + daytime nap duration + total sleep minutes.
 */
export function getDaySleepSummaryFromLedger(
  entries: LedgerEntry[],
  dateStr: string,
  categories?: LedgerCategory[],
  timeSettings?: TimeSettings
): DayLedgerSleepSummary {
  const daySleep = entries.filter((entry) => {
    if (!entry.endedAt || entry.isPause) return false;
    if (!isSleepCategoryId(entry.categoryId, categories)) return false;
    return getLedgerEntrySettlementDate(entry, categories, timeSettings) === dateStr;
  });

  if (daySleep.length === 0) {
    return {
      primaryEntry: null,
      primaryDurationMin: 0,
      napDurationMin: 0,
      totalSleepMin: 0,
      sleepEntryCount: 0,
    };
  }

  const primaryEntry = selectPrimarySleepEntryForDay(daySleep, dateStr, categories, timeSettings);
  let totalSleepMin = 0;
  let primaryDurationMin = 0;
  for (const e of daySleep) {
    const mins = getEntryDurationMinutes(e);
    totalSleepMin += mins;
    if (primaryEntry && e.id === primaryEntry.id) {
      primaryDurationMin = mins;
    }
  }
  const napDurationMin = Math.max(0, totalSleepMin - primaryDurationMin);

  return {
    primaryEntry,
    primaryDurationMin,
    napDurationMin,
    totalSleepMin,
    sleepEntryCount: daySleep.length,
    sleepTime: primaryEntry ? formatIsoToHHMM(primaryEntry.startedAt) : undefined,
    wakeTime: primaryEntry?.endedAt ? formatIsoToHHMM(primaryEntry.endedAt) : undefined,
  };
}

/**
 * Start of Day & Sleep Tracker sleep reconciliation:
 * - removes the primary overnight Sleep block when marked All-nighter / Insomnia
 *   (leaving daytime naps untouched);
 * - closes an open sleep block at the recorded wake time and moves it to `dateStr`;
 * - updates an existing primary Sleep block for `dateStr` in place (avoiding
 *   duplicates or stale autosaved timestamps);
 * - otherwise inserts a Sleep block for `dateStr` (even when non-sleep entries or
 *   daytime naps already exist).
 */
export function applyStartOfDaySleepEntry(
  entries: LedgerEntry[],
  params: {
    dateStr: string;
    wakeTime?: string;
    sleepTime?: string;
    sleepDurationMin: number;
    sleepStatus?: SleepStatus;
    dayStartHour: number;
    sleepCategoryId: string;
    categories?: LedgerCategory[];
    timeSettings?: TimeSettings;
  }
): LedgerEntry[] {
  const {
    dateStr,
    wakeTime,
    sleepTime,
    sleepDurationMin,
    sleepStatus,
    dayStartHour,
    sleepCategoryId,
    categories,
    timeSettings,
  } = params;

  const effectiveCategories =
    categories && categories.length > 0
      ? categories
      : [{ id: sleepCategoryId, name: 'Sleep', color: 'cyan' as const, isSleep: true, order: 0 }];

  const isNoSleep = sleepStatus === 'allnighter' || sleepStatus === 'insomnia';
  if (isNoSleep) {
    const existingPrimary = selectPrimarySleepEntryForDay(
      entries,
      dateStr,
      effectiveCategories,
      timeSettings
    );
    if (!existingPrimary) return entries;
    return entries.filter((e) => e.id !== existingPrimary.id);
  }

  if (!wakeTime) return entries;

  const wakeIso = buildPointIso(dateStr, wakeTime, undefined, dayStartHour);
  const wakeMs = new Date(wakeIso).getTime();
  if (!Number.isFinite(wakeMs)) return entries;

  const openSleepIdx = entries.findIndex((e) => {
    if (e.endedAt || e.isPause) return false;
    if (e.categoryId !== sleepCategoryId && !isSleepCategoryId(e.categoryId, effectiveCategories)) {
      return false;
    }
    const sMs = new Date(e.startedAt).getTime();
    return Number.isFinite(sMs) && sMs < wakeMs && wakeMs - sMs <= 24 * 60 * 60_000;
  });
  if (openSleepIdx >= 0) {
    return sortLedgerEntries(
      entries.map((e, idx) =>
        idx === openSleepIdx ? { ...e, settlementDate: dateStr, endedAt: wakeIso } : e
      )
    );
  }

  if (!sleepTime || sleepDurationMin <= 0) return entries;

  const sleepStartIso = new Date(wakeMs - sleepDurationMin * 60_000).toISOString();
  const existingPrimary = selectPrimarySleepEntryForDay(
    entries,
    dateStr,
    effectiveCategories,
    timeSettings
  );
  if (existingPrimary) {
    if (
      existingPrimary.startedAt === sleepStartIso &&
      existingPrimary.endedAt === wakeIso &&
      existingPrimary.settlementDate === dateStr
    ) {
      return entries;
    }
    return sortLedgerEntries(
      entries.map((e) =>
        e.id === existingPrimary.id
          ? {
              ...e,
              settlementDate: dateStr,
              startedAt: sleepStartIso,
              endedAt: wakeIso,
            }
          : e
      )
    );
  }

  return sortLedgerEntries([
    ...entries,
    {
      id: generateLedgerId('slp'),
      settlementDate: dateStr,
      startedAt: sleepStartIso,
      endedAt: wakeIso,
      event: 'Sleep',
      categoryId: sleepCategoryId,
      source: 'point',
    },
  ]);
}

/**
 * Mirrors sleep-related Ledger edits (add, resize, move, edit times, delete,
 * re-categorize to/from Sleep, undo) back into `dailyLogs` so Sleep Tracker,
 * Start of the Day, and Ledger sleep duration statistics stay synchronized.
 */
export function syncDailyLogsFromLedgerSleepChange(
  prevEntries: LedgerEntry[],
  nextEntries: LedgerEntry[],
  dailyLogs: Record<string, DailyLog> | undefined,
  categories: LedgerCategory[],
  timeSettings?: TimeSettings
): Record<string, DailyLog> | undefined {
  const prevById = new Map(prevEntries.map((e) => [e.id, e]));
  const nextById = new Map(nextEntries.map((e) => [e.id, e]));
  const affectedDates = new Set<string>();

  const recordDateFor = (entry: LedgerEntry) => {
    if (!isSleepCategoryId(entry.categoryId, categories)) return;
    const canonical = getLedgerEntrySettlementDate(entry, categories, timeSettings);
    if (canonical) affectedDates.add(canonical);
    if (entry.settlementDate) affectedDates.add(entry.settlementDate);
  };

  for (const prev of prevEntries) {
    const next = nextById.get(prev.id);
    if (!next) {
      recordDateFor(prev);
      continue;
    }
    if (
      prev.startedAt !== next.startedAt ||
      prev.endedAt !== next.endedAt ||
      prev.categoryId !== next.categoryId ||
      prev.settlementDate !== next.settlementDate ||
      Boolean(prev.isPause) !== Boolean(next.isPause)
    ) {
      recordDateFor(prev);
      recordDateFor(next);
    }
  }

  for (const next of nextEntries) {
    if (!prevById.has(next.id)) {
      recordDateFor(next);
    }
  }

  if (affectedDates.size === 0) return dailyLogs;

  const baseLogs = dailyLogs || {};
  let changed = false;
  const updatedLogs: Record<string, DailyLog> = { ...baseLogs };

  for (const dateStr of affectedDates) {
    const prevSummary = getDaySleepSummaryFromLedger(prevEntries, dateStr, categories, timeSettings);
    const nextSummary = getDaySleepSummaryFromLedger(nextEntries, dateStr, categories, timeSettings);
    const existing = baseLogs[dateStr];

    if (nextSummary.primaryEntry && nextSummary.sleepTime && nextSummary.wakeTime) {
      const nextLog: DailyLog = {
        rating: 0,
        reflection: '',
        ...(existing || {}),
        sleepTime: nextSummary.sleepTime,
        wakeTime: nextSummary.wakeTime,
        sleepDurationMin: nextSummary.totalSleepMin,
        sleepStatus: 'slept',
      };
      if (
        !existing ||
        existing.sleepTime !== nextLog.sleepTime ||
        existing.wakeTime !== nextLog.wakeTime ||
        existing.sleepDurationMin !== nextLog.sleepDurationMin ||
        existing.sleepStatus !== nextLog.sleepStatus
      ) {
        updatedLogs[dateStr] = nextLog;
        changed = true;
      }
      continue;
    }

    if (nextSummary.totalSleepMin > 0) {
      // Only daytime naps remain on this day.
      const primaryWasRemoved = Boolean(prevSummary.primaryEntry);
      if (primaryWasRemoved) {
        const nextStatus: SleepStatus =
          existing?.sleepStatus === 'allnighter' || existing?.sleepStatus === 'insomnia'
            ? existing.sleepStatus
            : 'slept';
        const nextLog: DailyLog = {
          rating: 0,
          reflection: '',
          ...(existing || {}),
          sleepTime: undefined,
          wakeTime: undefined,
          sleepDurationMin: nextSummary.totalSleepMin,
          sleepStatus: nextStatus,
        };
        if (
          !existing ||
          existing.sleepTime !== undefined ||
          existing.wakeTime !== undefined ||
          existing.sleepDurationMin !== nextLog.sleepDurationMin ||
          existing.sleepStatus !== nextLog.sleepStatus
        ) {
          updatedLogs[dateStr] = nextLog;
          changed = true;
        }
      } else if (existing?.sleepTime && existing?.wakeTime && existing.sleepStatus !== 'allnighter' && existing.sleepStatus !== 'insomnia') {
        // Day already had a manual/pre-Ledger overnight record without a Ledger primary entry:
        // preserve sleepTime/wakeTime and fold nap minutes into sleepDurationMin.
        const [sH, sM] = existing.sleepTime.split(':').map(Number);
        const [wH, wM] = existing.wakeTime.split(':').map(Number);
        let overnightMin = 0;
        if (Number.isFinite(sH) && Number.isFinite(sM) && Number.isFinite(wH) && Number.isFinite(wM)) {
          let s = sH * 60 + sM;
          let w = wH * 60 + wM;
          if (s <= w) {
            if (s <= 12 * 60) {
              s += 1440;
              w += 1440;
            }
          } else {
            w += 1440;
          }
          overnightMin = Math.max(0, w - s);
        }
        const totalMin = overnightMin + nextSummary.totalSleepMin;
        if (existing.sleepDurationMin !== totalMin) {
          updatedLogs[dateStr] = { ...existing, sleepDurationMin: totalMin };
          changed = true;
        }
      } else {
        const nextStatus: SleepStatus =
          existing?.sleepStatus === 'allnighter' || existing?.sleepStatus === 'insomnia'
            ? existing.sleepStatus
            : 'slept';
        const nextLog: DailyLog = {
          rating: 0,
          reflection: '',
          ...(existing || {}),
          sleepTime: undefined,
          wakeTime: undefined,
          sleepDurationMin: nextSummary.totalSleepMin,
          sleepStatus: nextStatus,
        };
        if (
          !existing ||
          existing.sleepDurationMin !== nextLog.sleepDurationMin ||
          existing.sleepStatus !== nextLog.sleepStatus
        ) {
          updatedLogs[dateStr] = nextLog;
          changed = true;
        }
      }
      continue;
    }

    // No closed sleep entries remain on `dateStr`.
    if (prevSummary.sleepEntryCount > 0 && existing) {
      const isExplicitNoSleep =
        existing.sleepStatus === 'allnighter' || existing.sleepStatus === 'insomnia';
      if (isExplicitNoSleep) {
        if (existing.sleepDurationMin !== 0 || existing.sleepTime || existing.wakeTime) {
          updatedLogs[dateStr] = {
            ...existing,
            sleepTime: undefined,
            wakeTime: undefined,
            sleepDurationMin: 0,
          };
          changed = true;
        }
      } else if (existing.sleepTime || existing.wakeTime || existing.sleepDurationMin) {
        updatedLogs[dateStr] = {
          ...existing,
          sleepTime: undefined,
          wakeTime: undefined,
          sleepDurationMin: undefined,
          sleepStatus: undefined,
        };
        changed = true;
      }
    }
  }

  return changed ? updatedLogs : dailyLogs;
}

/**
 * Atomically applies a Start of Day or Sleep Tracker sleep save to both
 * `ledgerEntries` and `dailyLogs[dateStr]`, keeping total sleep duration
 * (overnight sleep + any daytime naps logged in Ledger) in sync.
 */
export function applySleepRecordToLedgerAndLogs(
  state: Pick<AppState, 'ledgerEntries' | 'dailyLogs' | 'ledgerCategories' | 'timeSettings'>,
  params: {
    dateStr: string;
    sleepTime?: string;
    wakeTime?: string;
    sleepDurationMin: number;
    sleepStatus?: SleepStatus;
    closeOpenBeforeWake?: boolean;
    extraDailyLogPatch?: Partial<DailyLog>;
  }
): {
  ledgerEntries: LedgerEntry[];
  dailyLogs: Record<string, DailyLog>;
} {
  const categories = getActiveLedgerCategories(state);
  const sleepCategoryId = getSleepCategoryId(categories);
  const dayStartHour = getSettlementDayStartHour(state.timeSettings);
  const isNoSleep = params.sleepStatus === 'allnighter' || params.sleepStatus === 'insomnia';
  const effectiveSleepMin = isNoSleep ? 0 : params.sleepDurationMin;

  let nextLedger = normalizeSleepEntrySettlementDates(
    state.ledgerEntries || [],
    categories,
    state.timeSettings
  );

  if (params.closeOpenBeforeWake && params.wakeTime) {
    nextLedger = closeOpenEntriesBeforeWake(nextLedger, {
      dateStr: params.dateStr,
      wakeTime: params.wakeTime,
      sleepTime: isNoSleep ? undefined : params.sleepTime,
      sleepDurationMin: effectiveSleepMin,
      dayStartHour,
      sleepCategoryId,
    });
  }

  nextLedger = applyStartOfDaySleepEntry(nextLedger, {
    dateStr: params.dateStr,
    wakeTime: isNoSleep ? undefined : params.wakeTime,
    sleepTime: isNoSleep ? undefined : params.sleepTime,
    sleepDurationMin: effectiveSleepMin,
    sleepStatus: params.sleepStatus,
    dayStartHour,
    sleepCategoryId,
    categories,
    timeSettings: state.timeSettings,
  });

  const summary = getDaySleepSummaryFromLedger(
    nextLedger,
    params.dateStr,
    categories,
    state.timeSettings
  );
  const logs = state.dailyLogs || {};
  const current = logs[params.dateStr] || { rating: 0, reflection: '' };

  const resolvedSleepTime = isNoSleep
    ? undefined
    : summary.sleepTime || params.sleepTime || undefined;
  const resolvedWakeTime = isNoSleep
    ? undefined
    : summary.wakeTime || params.wakeTime || undefined;
  const resolvedDurationMin = isNoSleep
    ? summary.napDurationMin
    : summary.totalSleepMin > 0
      ? summary.totalSleepMin
      : effectiveSleepMin;

  return {
    ledgerEntries: nextLedger,
    dailyLogs: {
      ...logs,
      [params.dateStr]: {
        ...current,
        ...(params.extraDailyLogPatch || {}),
        sleepTime: resolvedSleepTime,
        wakeTime: resolvedWakeTime,
        sleepDurationMin: resolvedDurationMin,
        sleepStatus: params.sleepStatus || 'slept',
      },
    },
  };
}

/**
 * Closes any still-open non-sleep entries before the wake-up boundary during
 * Start of Day reconciliation, so an old unfinished entry cannot stay live
 * forever and inflate later days. Sleep entries are closed separately by
 * `applyStartOfDaySleepEntry`.
 */
export function closeOpenEntriesBeforeWake(
  entries: LedgerEntry[],
  params: {
    dateStr: string;
    wakeTime: string;
    sleepTime?: string;
    sleepDurationMin: number;
    dayStartHour: number;
    sleepCategoryId: string;
  }
): LedgerEntry[] {
  const { dateStr, wakeTime, sleepTime, sleepDurationMin, dayStartHour, sleepCategoryId } = params;
  if (!wakeTime) return entries;
  const wakeIso = buildPointIso(dateStr, wakeTime, undefined, dayStartHour);
  const wakeMs = new Date(wakeIso).getTime();
  if (!Number.isFinite(wakeMs)) return entries;
  const cutoffMs =
    sleepTime && sleepDurationMin > 0
      ? wakeMs - sleepDurationMin * 60_000
      : wakeMs;
  let changed = false;
  const next = entries.map((e) => {
    if (e.endedAt || e.categoryId === sleepCategoryId) return e;
    const startMs = new Date(e.startedAt).getTime();
    if (!Number.isFinite(startMs)) return e;
    let endMs = cutoffMs;
    if (e.settlementDate && /^\d{4}-\d{2}-\d{2}$/.test(e.settlementDate)) {
      const [y, m, d] = e.settlementDate.split('-').map(Number);
      const dayEnd = new Date(y, m - 1, d, dayStartHour, 0, 0, 0).getTime() + 24 * 60 * 60_000;
      if (Number.isFinite(dayEnd)) endMs = Math.min(endMs, dayEnd);
    }
    if (endMs <= startMs) return e;
    changed = true;
    return { ...e, endedAt: new Date(endMs).toISOString() };
  });
  return changed ? next : entries;
}

/**
 * Inserts a new time-point entry into a settlement day and auto-chains the
 * surrounding points so `prev.endedAt = new.startedAt` and `new.endedAt = next.startedAt`
 * (when a later point already exists on that day).
 */
export function insertPointEntry(
  entries: LedgerEntry[],
  draft: Omit<LedgerEntry, 'id'> & { id?: string },
  timeSettings?: TimeSettings,
  categories?: LedgerCategory[]
): { entries: LedgerEntry[]; created: LedgerEntry } {
  const newEntry: LedgerEntry = {
    ...draft,
    id: draft.id || generateLedgerId(),
  };
  if (newEntry.endedAt && isSleepCategoryId(newEntry.categoryId, categories)) {
    newEntry.settlementDate = getLedgerEntrySettlementDate(newEntry, categories, timeSettings);
  }
  const newStartMs = new Date(newEntry.startedAt).getTime();

  const closedStale = new Map<string, string>();
  if (Number.isFinite(newStartMs)) {
    for (const e of entries) {
      if (e.endedAt || e.id === newEntry.id) continue;
      if (e.settlementDate === newEntry.settlementDate) continue;
      const startMs = new Date(e.startedAt).getTime();
      if (!Number.isFinite(startMs) || startMs >= newStartMs) continue;
      const dayEnd = e.settlementDate ? getSettlementDayEndMs(e.settlementDate, timeSettings) : null;
      const endMs = Math.min(newStartMs, dayEnd ?? newStartMs);
      if (endMs > startMs) closedStale.set(e.id, new Date(endMs).toISOString());
    }
  }
  const adjustedEntries = closedStale.size
    ? entries.map((e) => {
        const closedIso = closedStale.get(e.id);
        if (!closedIso) return e;
        const closedEntry: LedgerEntry = { ...e, endedAt: closedIso };
        if (isSleepCategoryId(closedEntry.categoryId, categories)) {
          closedEntry.settlementDate = getLedgerEntrySettlementDate(
            closedEntry,
            categories,
            timeSettings
          );
        }
        return closedEntry;
      })
    : entries;

  const sameDay = sortLedgerEntries(
    adjustedEntries.filter((e) => e.settlementDate === newEntry.settlementDate)
  );
  const others = adjustedEntries.filter((e) => e.settlementDate !== newEntry.settlementDate);

  const combined = sortLedgerEntries([...sameDay, newEntry]);
  const idx = combined.findIndex((e) => e.id === newEntry.id);

  // Close previous entry if it was open OR overlapped the newly inserted point
  if (idx > 0) {
    const prev = combined[idx - 1];
    const prevStart = new Date(prev.startedAt).getTime();
    const curStart = new Date(newEntry.startedAt).getTime();
    if (curStart >= prevStart) {
      const prevEnd = prev.endedAt ? new Date(prev.endedAt).getTime() : null;
      if (prevEnd === null || prevEnd > curStart) {
        const updatedPrev: LedgerEntry = { ...prev, endedAt: newEntry.startedAt };
        if (isSleepCategoryId(updatedPrev.categoryId, categories)) {
          updatedPrev.settlementDate = getLedgerEntrySettlementDate(
            updatedPrev,
            categories,
            timeSettings
          );
        }
        combined[idx - 1] = updatedPrev;
      }
    }
  }

  // If inserting before an existing later point on the same day, cap endedAt to next.startedAt
  if (!newEntry.endedAt && idx < combined.length - 1) {
    const next = combined[idx + 1];
    const updatedCur: LedgerEntry = { ...combined[idx], endedAt: next.startedAt };
    if (isSleepCategoryId(updatedCur.categoryId, categories)) {
      updatedCur.settlementDate = getLedgerEntrySettlementDate(
        updatedCur,
        categories,
        timeSettings
      );
    }
    combined[idx] = updatedCur;
  }

  return {
    entries: sortLedgerEntries([...others, ...combined]),
    created: combined[idx],
  };
}

/**
 * Updates an entry's start time point and ripples the boundary cleanly to the
 * previous entry on the same settlement day so no gaps or negative durations occur.
 */
export function updatePointStartTime(
  entries: LedgerEntry[],
  entryId: string,
  newStartedAtIso: string,
  timeSettings?: TimeSettings,
  options?: { preserveSettlementDate?: boolean; categories?: LedgerCategory[] }
): LedgerEntry[] {
  const target = entries.find((e) => e.id === entryId);
  if (!target) return entries;

  const newStartDate = new Date(newStartedAtIso);
  const isTargetClosedSleep = Boolean(
    target.endedAt && isSleepCategoryId(target.categoryId, options?.categories)
  );
  const nextSettlementDate = isTargetClosedSleep
    ? getLedgerEntrySettlementDate(
        { ...target, startedAt: newStartedAtIso },
        options?.categories,
        timeSettings
      )
    : options?.preserveSettlementDate
      ? target.settlementDate
      : Number.isFinite(newStartDate.getTime())
        ? getSettlementDay(newStartDate, timeSettings)
        : target.settlementDate;

  const oldStartMs = new Date(target.startedAt).getTime();
  const oldEndMs = target.endedAt ? new Date(target.endedAt).getTime() : null;
  const oldDurationMs =
    oldEndMs !== null && Number.isFinite(oldStartMs) && Number.isFinite(oldEndMs) && oldEndMs > oldStartMs
      ? oldEndMs - oldStartMs
      : null;

  const sameDay = sortLedgerEntries(
    entries.filter((e) => e.settlementDate === target.settlementDate)
  );
  const others = entries.filter((e) => e.settlementDate !== target.settlementDate);
  const oldIdx = sameDay.findIndex((e) => e.id === entryId);

  const updatedDay = sameDay.map((e, i) => {
    if (e.id === entryId) {
      return { ...e, startedAt: newStartedAtIso, settlementDate: nextSettlementDate };
    }
    if (oldIdx > 0 && i === oldIdx - 1 && e.endedAt === target.startedAt) {
      // Ripple boundary seamlessly if prev ended exactly at old start
      const prevStart = new Date(e.startedAt).getTime();
      if (newStartDate.getTime() >= prevStart) {
        const rippled: LedgerEntry = { ...e, endedAt: newStartedAtIso };
        if (isSleepCategoryId(rippled.categoryId, options?.categories)) {
          rippled.settlementDate = getLedgerEntrySettlementDate(
            rippled,
            options?.categories,
            timeSettings
          );
        }
        return rippled;
      }
    }
    return e;
  });

  // Re-sort entries on the original day and keep boundaries sane after reorder
  const stillSameDay = sortLedgerEntries(
    updatedDay.filter((e) => e.settlementDate === target.settlementDate)
  );
  const movedOut = updatedDay.filter((e) => e.settlementDate !== target.settlementDate);
  const newIdx = stillSameDay.findIndex((e) => e.id === entryId);

  // If the edited entry jumped ahead of another entry and would now overlap it,
  // preserve its original duration (clamped to the next entry's start).
  if (newIdx >= 0 && newIdx !== oldIdx && oldDurationMs !== null) {
    const cur = stillSameDay[newIdx];
    const next = stillSameDay[newIdx + 1];
    if (cur.endedAt && next) {
      const curStartMs = new Date(cur.startedAt).getTime();
      const curEndMs = new Date(cur.endedAt).getTime();
      const nextStartMs = new Date(next.startedAt).getTime();
      if (Number.isFinite(curStartMs) && Number.isFinite(curEndMs) && Number.isFinite(nextStartMs) && curEndMs > nextStartMs) {
        const clampedEndMs = Math.min(curStartMs + oldDurationMs, nextStartMs);
        stillSameDay[newIdx] = {
          ...cur,
          endedAt: new Date(Math.max(curStartMs + 60_000, clampedEndMs)).toISOString(),
        };
      }
    }
  }

  for (let i = 0; i < stillSameDay.length; i++) {
    const cur = stillSameDay[i];
    const next = stillSameDay[i + 1];
    if (cur.endedAt && new Date(cur.endedAt).getTime() < new Date(cur.startedAt).getTime()) {
      stillSameDay[i] = { ...cur, endedAt: next ? next.startedAt : undefined };
    }
  }
  const normalizedMovedOut = movedOut.map((cur) => {
    if (cur.endedAt && new Date(cur.endedAt).getTime() < new Date(cur.startedAt).getTime()) {
      return { ...cur, endedAt: undefined };
    }
    return cur;
  });

  return sortLedgerEntries([...others, ...stillSameDay, ...normalizedMovedOut]);
}

/**
 * Splits a mixed interval (e.g. "吃饭+玩卫", 83m) into two contiguous entries
 * at `splitAtIso` and marks both `estimated: true`.
 */
export function splitLedgerEntry(
  entries: LedgerEntry[],
  entryId: string,
  splitAtIso: string,
  secondPart: {
    event: string;
    categoryId: string | null;
    tagId?: string;
    output?: string;
    note?: string;
  }
): LedgerEntry[] {
  const target = entries.find((e) => e.id === entryId);
  if (!target) return entries;
  const startMs = new Date(target.startedAt).getTime();
  const endMs = target.endedAt ? new Date(target.endedAt).getTime() : Date.now();
  const splitMs = new Date(splitAtIso).getTime();
  if (!Number.isFinite(splitMs) || splitMs <= startMs || splitMs >= endMs) {
    return entries;
  }

  const first: LedgerEntry = {
    ...target,
    endedAt: splitAtIso,
    estimated: true,
    linkedSessionId: undefined,
  };
  const second: LedgerEntry = {
    id: generateLedgerId(),
    settlementDate: target.settlementDate,
    startedAt: splitAtIso,
    endedAt: target.endedAt,
    event: secondPart.event.trim() || target.event,
    categoryId: secondPart.categoryId,
    tagId: secondPart.tagId,
    dungeonId: target.dungeonId,
    output: secondPart.output,
    note: secondPart.note,
    location: target.location,
    estimated: true,
    source: target.source || 'point',
  };

  return sortLedgerEntries(
    entries.flatMap((e) => (e.id === entryId ? [first, second] : [e]))
  );
}

export interface LedgerSplitPart {
  durationMin: number;
  event: string;
  categoryId: string | null;
  tagId?: string;
  output?: string;
  note?: string;
}

/**
 * Splits a mixed interval into two or more contiguous estimated segments.
 * The first segment keeps the original id and ledger-only fields (goal, note,
 * output, location, dungeon) while later segments start clean; all segments
 * detach from any linked session.
 */
export function splitLedgerEntryIntoParts(
  entries: LedgerEntry[],
  entryId: string,
  parts: LedgerSplitPart[],
  timeSettings?: TimeSettings
): LedgerEntry[] {
  const target = entries.find((e) => e.id === entryId);
  if (!target || parts.length < 2) return entries;
  const startMs = new Date(target.startedAt).getTime();
  const endMs = target.endedAt
    ? new Date(target.endedAt).getTime()
    : getOpenLedgerEntryCutoffMs(target, Date.now(), timeSettings);
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) return entries;

  const durations = parts.map((part) => Math.round(part.durationMin));
  if (durations.some((d) => !Number.isFinite(d) || d < 1)) return entries;
  const totalMinutes = Math.round((endMs - startMs) / 60_000);
  if (durations.reduce((sum, d) => sum + d, 0) !== totalMinutes) return entries;

  const cuts: number[] = [];
  let accumulatedMin = 0;
  for (let i = 0; i < parts.length - 1; i++) {
    accumulatedMin += durations[i];
    const cutMs = startMs + accumulatedMin * 60_000;
    if (!Number.isFinite(cutMs) || cutMs <= startMs || cutMs >= endMs) return entries;
    cuts.push(cutMs);
  }

  const segments: LedgerEntry[] = parts.map((part, index) => {
    const isFirst = index === 0;
    const isLast = index === parts.length - 1;
    const startedAt = isFirst ? target.startedAt : new Date(cuts[index - 1]).toISOString();
    const endedAt = isLast ? target.endedAt : new Date(cuts[index]).toISOString();
    const event = part.event.trim() || target.event;
    if (isFirst) {
      return {
        ...target,
        event,
        categoryId: part.categoryId,
        tagId: part.tagId,
        endedAt,
        estimated: true,
        linkedSessionId: undefined,
        ...(part.output !== undefined ? { output: part.output } : {}),
        ...(part.note !== undefined ? { note: part.note } : {}),
      };
    }
    return {
      id: generateLedgerId(),
      settlementDate: target.settlementDate,
      startedAt,
      endedAt,
      event,
      categoryId: part.categoryId,
      tagId: part.tagId,
      dungeonId: target.dungeonId,
      output: part.output,
      note: part.note,
      location: target.location,
      estimated: true,
      source: target.source || 'point',
    };
  });

  return sortLedgerEntries(
    entries.flatMap((e) => (e.id === entryId ? segments : [e]))
  );
}

/**
 * Parses shorthand text pasted from paper notebooks or phone notes:
 * - Inline stream: "1018 看手机 1200 换被单 1300 收拾出门 1330 吃饭"
 * - Line-by-line:  "10:18 看手机\n12:00 换被单\n13:00 收拾出门"
 * - TSV / CSV rows copied from Excel
 */
export function parseShorthandLedgerText(
  rawText: string,
  defaultDate: string,
  categories: LedgerCategory[],
  tags: Tag[],
  dayStartHour = 4
): LedgerEntry[] {
  const cleaned = (rawText || '').trim();
  if (!cleaned) return [];

  const tokens: Array<{
    date: string;
    hhmm: string;
    event: string;
    categoryRaw?: string;
    note?: string;
    output?: string;
  }> = [];

  const lines = cleaned.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);

  // Detect TSV with tabs (e.g. direct copy from Excel)
  const hasTabs = lines.some((l) => l.includes('\t'));
  if (hasTabs) {
    let lastDate = defaultDate;
    for (const line of lines) {
      const cols = line.split('\t').map((c) => c.trim());
      if (/日期|date|开始时间|start/i.test(cols.join(' ')) && !/\d{1,2}:\d{2}/.test(cols.join(' '))) {
        continue;
      }
      // Try finding date & time columns
      let dateStr = lastDate;
      let hhmm: string | null = null;
      let eventIdx = -1;

      for (let i = 0; i < cols.length; i++) {
        const c = cols[i];
        if (/^\d{4}[-/.]\d{1,2}[-/.]\d{1,2}$/.test(c)) {
          const [yy, mm, dd] = c.split(/[-/.]/).map(Number);
          dateStr = `${yy}-${String(mm).padStart(2, '0')}-${String(dd).padStart(2, '0')}`;
          lastDate = dateStr;
        } else if (!hhmm && /^\d{1,2}:\d{2}(:\d{2})?$/.test(c)) {
          hhmm = parseClockInput(c.slice(0, 5));
        }
      }
      if (!hhmm) continue;

      // In standard v9 layout: Date | Weekday | Start | Duration | Event | Category | Note | Output
      if (cols.length >= 5 && /^\d{4}[-/.]/.test(cols[0])) {
        eventIdx = 4;
      } else {
        // First non-date/non-time/non-weekday/non-duration text cell
        eventIdx = cols.findIndex(
          (c) =>
            c &&
            !/^\d{4}[-/.]\d{1,2}[-/.]\d{1,2}$/.test(c) &&
            !/^周[日一二三四五六]$/.test(c) &&
            !/^\d{1,2}:\d{2}/.test(c) &&
            !/^\d+h\s*\d*m$/i.test(c)
        );
      }
      const event = eventIdx >= 0 ? cols[eventIdx] || '' : '';
      const categoryRaw = eventIdx >= 0 ? cols[eventIdx + 1] : undefined;
      const note = eventIdx >= 0 ? cols[eventIdx + 2] : undefined;
      const output = eventIdx >= 0 ? cols[eventIdx + 3] : undefined;
      tokens.push({ date: dateStr, hhmm, event, categoryRaw, note, output });
    }
  } else {
    // Parse inline or multi-line shorthand: "[date?] [HH:mm or HHmm] event text..."
    let currentDate = defaultDate;
    for (const line of lines) {
      const dateHeader = line.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/);
      if (dateHeader) {
        currentDate = `${dateHeader[1]}-${dateHeader[2].padStart(2, '0')}-${dateHeader[3].padStart(2, '0')}`;
        continue;
      }

      // Match all time anchors inside the line: e.g. "1018 看手机 1200 换被单" or "10:18 看手机"
      const anchorRe = /(?:^|[\s,，;；])(\d{1,2}[:：]\d{2}|(?:[01]\d|2[0-3])[0-5]\d)(?=\s|$|[^\d:：])/g;
      const matches: Array<{ index: number; end: number; hhmm: string }> = [];
      let m: RegExpExecArray | null;
      while ((m = anchorRe.exec(line)) !== null) {
        const parsed = parseClockInput(m[1]);
        if (parsed) {
          matches.push({ index: m.index, end: m.index + m[0].length, hhmm: parsed });
        }
      }

      if (matches.length === 0) continue;
      for (let i = 0; i < matches.length; i++) {
        const cur = matches[i];
        const nextStart = i + 1 < matches.length ? matches[i + 1].index : line.length;
        const body = line.slice(cur.end, nextStart).trim();
        tokens.push({ date: currentDate, hhmm: cur.hhmm, event: body });
      }
    }
  }

  return chainParsedTokensToEntries(tokens, categories, tags, 'paste', dayStartHour);
}

/**
 * Converts ordered raw time-point tokens into properly chained `LedgerEntry[]`,
 * handling cross-midnight progression, trailing anchor rows (blank event closing
 * the previous entry), and preventing multi-day gaps from inflating durations.
 */
export function chainParsedTokensToEntries(
  tokens: Array<{
    date: string;
    hhmm: string;
    event: string;
    categoryRaw?: string;
    tagRaw?: string;
    note?: string;
    output?: string;
    estimated?: boolean;
  }>,
  categories: LedgerCategory[],
  tags: Tag[],
  source: LedgerEntrySource,
  dayStartHour = 4
): LedgerEntry[] {
  const result: LedgerEntry[] = [];
  let prevIso: string | undefined;
  let prevDate: string | undefined;

  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i];
    // Reset cross-midnight anchor when calendar settlementDate jumps forward by >1 day
    const dateGapDays = prevDate ? diffCalendarDays(prevDate, tok.date) : 0;
    const effectivePrevIso = dateGapDays === 0 ? prevIso : undefined;

    let startedAt = buildPointIso(tok.date, tok.hhmm, effectivePrevIso, dayStartHour);

    // If next day's early entry is actually contiguous with previous night's sleep/entry
    if (dateGapDays === 1 && prevIso) {
      const prevMs = new Date(prevIso).getTime();
      const curMs = new Date(startedAt).getTime();
      // If previous entry was on `prevDate` after midnight (e.g., 12-09 02:25 -> 12-10 07:21), curMs > prevMs already!
      if (curMs < prevMs) {
        startedAt = new Date(curMs + 86400_000).toISOString();
      }
    }

    // Close previous entry using this timestamp if gap is reasonable (<= 16h, preventing 29h jump over skipped days)
    if (result.length > 0) {
      const prevEntry = result[result.length - 1];
      const deltaMs = new Date(startedAt).getTime() - new Date(prevEntry.startedAt).getTime();
      if (deltaMs >= 0 && deltaMs <= 16 * 3600_000) {
        prevEntry.endedAt = startedAt;
      } else if (deltaMs > 16 * 3600_000 && dateGapDays > 1) {
        // Unrecorded day gap (e.g. 12-06 -> 12-08): cap cleanly at +60m or leave closed without 29h distortion
        const prevStartDate = new Date(prevEntry.startedAt);
        const endOfNight = new Date(prevStartDate.getTime() + 60 * 60_000);
        prevEntry.endedAt = endOfNight.toISOString();
      }
    }

    prevIso = startedAt;
    prevDate = tok.date;

    // A trailing anchor with blank event only serves to close the previous entry!
    if (!tok.event.trim()) {
      continue;
    }

    const explicitCat = matchCategoryByLabel(tok.categoryRaw, categories);
    const explicitTag = matchTagByLabel(tok.tagRaw, tags, explicitCat);
    const explicitTagCat =
      explicitTag?.categoryId &&
      categories.some((c) => !c.archived && c.id === explicitTag.categoryId)
        ? explicitTag.categoryId
        : null;
    const inferred = inferCategoryAndTagFromEvent(tok.event, categories, tags);
    const categoryId = explicitCat ?? explicitTagCat ?? inferred.categoryId;
    const tagId = explicitTag
      ? !explicitCat || !explicitTag.categoryId || explicitTag.categoryId === explicitCat
        ? explicitTag.id
        : undefined
      : inferred.tagId &&
          (!explicitCat || resolveCategoryFromTag(inferred.tagId, tags) === explicitCat)
        ? inferred.tagId
        : undefined;

    result.push({
      id: generateLedgerId(source === 'excel_import' ? 'xls' : 'led'),
      settlementDate: tok.date,
      startedAt,
      endedAt: undefined,
      event: tok.event.trim(),
      categoryId,
      tagId,
      output: tok.output?.trim() || undefined,
      note: tok.note?.trim() || undefined,
      estimated: tok.estimated || undefined,
      source,
    });
  }

  return sortLedgerEntries(result);
}

function diffCalendarDays(a: string, b: string): number {
  const [ay, am, ad] = a.split('-').map(Number);
  const [by, bm, bd] = b.split('-').map(Number);
  const utcA = Date.UTC(ay, am - 1, ad);
  const utcB = Date.UTC(by, bm - 1, bd);
  return Math.round((utcB - utcA) / 86400_000);
}

/**
 * Merges imported legacy Excel/paste entries into the existing ledger.
 * CONFLICT RULE: For every settlementDate covered by the imported ledger,
 * the imported ledger WINS and replaces conflicting/overlapping records on those dates.
 */
export function mergeImportedLedgerEntries(
  existing: LedgerEntry[],
  imported: LedgerEntry[]
): {
  merged: LedgerEntry[];
  replacedDates: string[];
  replacedCount: number;
  importedCount: number;
} {
  const importedDates = new Set(imported.map((e) => e.settlementDate));
  const kept: LedgerEntry[] = [];
  let replacedCount = 0;

  for (const entry of existing) {
    if (importedDates.has(entry.settlementDate)) {
      replacedCount++;
    } else {
      kept.push(entry);
    }
  }

  return {
    merged: sortLedgerEntries([...kept, ...imported]),
    replacedDates: Array.from(importedDates).sort(),
    replacedCount,
    importedCount: imported.length,
  };
}

/**
 * Bridges non-conflicting legacy StudySession entries (on dates NOT covered by
 * the Lyubishev ledger) into LedgerEntry[]. Dates already present in the ledger
 * are skipped so the imported Lyubishev ledger ALWAYS takes precedence.
 */
export function bridgeNonConflictingLegacySessions(
  history: StudySession[],
  existingLedger: LedgerEntry[],
  dungeons: Dungeon[],
  majorDungeons: MajorDungeon[],
  categories: LedgerCategory[],
  tags: Tag[],
  timeSettings?: TimeSettings
): { bridged: LedgerEntry[]; skippedConflictCount: number } {
  const coveredDates = new Set(existingLedger.map((e) => e.settlementDate));
  const linkedSessionIds = new Set(
    existingLedger.map((e) => e.linkedSessionId).filter((id): id is string => Boolean(id))
  );

  const bridged: LedgerEntry[] = [];
  let skippedConflictCount = 0;

  for (const sess of history) {
    if (linkedSessionIds.has(sess.id)) {
      skippedConflictCount++;
      continue;
    }
    const settlementDate = getSessionSettlementDate(sess, timeSettings);
    if (coveredDates.has(settlementDate)) {
      skippedConflictCount++;
      continue;
    }

    const startIso = getSessionStartTime(sess);
    const endIso = getSessionEndTime(sess);
    const mins = getSessionEffectiveMinutes(sess);
    if (!startIso || !endIso || mins <= 0) continue;

    const dungeon =
      dungeons.find((d) => d.id === sess.dungeonId) ||
      majorDungeons.find((m) => m.id === sess.dungeonId);

    const effTagIds = getSessionEffectiveTagIds(sess, dungeons, majorDungeons);
    const tagId = effTagIds[0];
    const resolvedCat =
      resolveCategoryFromTag(tagId, tags) ||
      (categories.find((c) => c.id === LEDGER_CAT_IDS.work && !c.archived)?.id ?? categories[0]?.id ?? null);

    bridged.push({
      id: generateLedgerId('leg'),
      settlementDate,
      startedAt: startIso,
      endedAt: endIso,
      event: dungeon?.name || 'Focus Session',
      categoryId: resolvedCat,
      tagId,
      dungeonId: sess.dungeonId && sess.dungeonId !== 'free_study' ? sess.dungeonId : undefined,
      note: sess.note?.trim() || undefined,
      location: sess.location,
      source: 'legacy_session',
      linkedSessionId: sess.id,
    });
  }

  return { bridged: sortLedgerEntries(bridged), skippedConflictCount };
}

export interface CategoryBreakdownItem {
  categoryId: string | null;
  name: string;
  color: Tag['color'] | 'slate';
  isSleep: boolean;
  countsAsProductive: boolean;
  minutes: number;
  awakeShare: number;
  tags: Array<{
    tagId: string | null;
    name: string;
    color: Tag['color'] | 'slate';
    minutes: number;
    shareOfCategory: number;
  }>;
}

export interface DayLedgerStats {
  date: string;
  entryCount: number;
  awakeMinutes: number;
  sleepMinutes: number;
  productiveMinutes: number;
  productiveShare: number;
  recordedCoverage: number; // (awake + sleep) / 1440 capped at 1
  unclassifiedCount: number;
  byCategory: Record<string, number>;
  outputs: Array<{ id: string; time: string; event: string; output: string; categoryId: string | null }>;
}

export function computeDayLedgerStats(
  entries: LedgerEntry[],
  categories: LedgerCategory[],
  dateStr: string,
  nowMs = Date.now(),
  timeSettings?: TimeSettings
): DayLedgerStats {
  const catMap = new Map(categories.map((c) => [c.id, c]));
  const dayEntries = sortLedgerEntries(
    entries.filter((e) => e.settlementDate === dateStr && !e.isPause)
  );

  let awakeMinutes = 0;
  let sleepMinutes = 0;
  let productiveMinutes = 0;
  let unclassifiedCount = 0;
  const byCategory: Record<string, number> = {};
  const outputs: DayLedgerStats['outputs'] = [];

  for (const e of dayEntries) {
    const mins = getEntryDurationMinutes(e, nowMs, timeSettings);
    const key = e.categoryId || '__unclassified__';
    byCategory[key] = (byCategory[key] || 0) + mins;

    if (!e.categoryId) {
      unclassifiedCount++;
      awakeMinutes += mins;
    } else {
      const cat = catMap.get(e.categoryId);
      if (cat?.isSleep) {
        sleepMinutes += mins;
      } else {
        awakeMinutes += mins;
        if (cat?.countsAsProductive) {
          productiveMinutes += mins;
        }
      }
    }

    if (e.output && e.output.trim()) {
      outputs.push({
        id: e.id,
        time: formatIsoToHHMM(e.startedAt),
        event: e.event,
        output: e.output.trim(),
        categoryId: e.categoryId,
      });
    }
  }

  return {
    date: dateStr,
    entryCount: dayEntries.length,
    awakeMinutes,
    sleepMinutes,
    productiveMinutes,
    productiveShare: awakeMinutes > 0 ? productiveMinutes / awakeMinutes : 0,
    recordedCoverage: Math.min(1, (awakeMinutes + sleepMinutes) / 1440),
    unclassifiedCount,
    byCategory,
    outputs,
  };
}

export function computeCategoryTagBreakdown(
  entries: LedgerEntry[],
  categories: LedgerCategory[],
  tags: Tag[],
  nowMs = Date.now(),
  timeSettings?: TimeSettings
): {
  awakeTotal: number;
  sleepTotal: number;
  productiveTotal: number;
  items: CategoryBreakdownItem[];
} {
  const catMap = new Map(categories.map((c) => [c.id, c]));
  const tagMap = new Map(tags.map((t) => [t.id, t]));

  const catTotals = new Map<string, number>();
  const catTagTotals = new Map<string, Map<string, number>>();
  let awakeTotal = 0;
  let sleepTotal = 0;
  let productiveTotal = 0;

  for (const e of entries) {
    if (e.isPause) continue;
    const mins = getEntryDurationMinutes(e, nowMs, timeSettings);
    if (mins <= 0) continue;

    const cKey = e.categoryId || '__unclassified__';
    const cat = e.categoryId ? catMap.get(e.categoryId) : undefined;
    if (cat?.isSleep) {
      sleepTotal += mins;
    } else {
      awakeTotal += mins;
      if (cat?.countsAsProductive) productiveTotal += mins;
    }

    catTotals.set(cKey, (catTotals.get(cKey) || 0) + mins);
    const tKey = e.tagId || '__untagged__';
    if (!catTagTotals.has(cKey)) catTagTotals.set(cKey, new Map());
    const inner = catTagTotals.get(cKey)!;
    inner.set(tKey, (inner.get(tKey) || 0) + mins);
  }

  const orderedKeys = [
    ...categories.filter((c) => !c.archived).sort((a, b) => a.order - b.order).map((c) => c.id),
    ...Array.from(catTotals.keys()).filter((k) => k !== '__unclassified__' && !catMap.has(k)),
    ...(catTotals.has('__unclassified__') ? ['__unclassified__'] : []),
  ];

  const items: CategoryBreakdownItem[] = [];
  for (const cKey of orderedKeys) {
    const mins = catTotals.get(cKey) || 0;
    const cat = cKey === '__unclassified__' ? undefined : catMap.get(cKey);
    const inner = catTagTotals.get(cKey) || new Map<string, number>();
    const tagItems = Array.from(inner.entries())
      .map(([tKey, tMins]) => {
        const tag = tKey === '__untagged__' ? undefined : tagMap.get(tKey);
        return {
          tagId: tag ? tag.id : null,
          name: tag ? tag.name : 'General',
          color: (tag ? tag.color : 'slate') as Tag['color'] | 'slate',
          minutes: tMins,
          shareOfCategory: mins > 0 ? tMins / mins : 0,
        };
      })
      .sort((a, b) => b.minutes - a.minutes);

    items.push({
      categoryId: cat ? cat.id : null,
      name: cat ? cat.name : 'Uncategorized',
      color: (cat ? cat.color : 'slate') as Tag['color'] | 'slate',
      isSleep: Boolean(cat?.isSleep),
      countsAsProductive: Boolean(cat?.countsAsProductive),
      minutes: mins,
      awakeShare: !cat?.isSleep && awakeTotal > 0 ? mins / awakeTotal : 0,
      tags: tagItems,
    });
  }

  return { awakeTotal, sleepTotal, productiveTotal, items };
}

export function getSettlementDayStartHour(timeSettings?: TimeSettings): number {
  return getDayStartHour(timeSettings);
}

export const LIVE_TIMER_ENTRY_PREFIX = '__live_timer_';

/**
 * Returns true if the given LedgerEntry (or entry ID) is an ephemeral live
 * preview generated from an actively running/paused/resting timer.
 */
export function isLiveTimerLedgerEntry(
  entryOrId: Pick<LedgerEntry, 'id'> | string | null | undefined
): boolean {
  if (!entryOrId) return false;
  const id = typeof entryOrId === 'string' ? entryOrId : entryOrId.id;
  return typeof id === 'string' && id.startsWith(LIVE_TIMER_ENTRY_PREFIX);
}

export interface LiveTimerLedgerParams {
  timerMode: 'stopwatch' | 'countdown';
  isTimerActive: boolean;
  isResting: boolean;
  isRestOvertime: boolean;
  activeRestStartMs: number | null;
  stopwatch: {
    isRunning: boolean;
    isPaused: boolean;
    segmentStartMs: number | null;
    pauseStartMs: number | null;
    pauseEvent: string;
    event: string;
    categoryId: string | null;
    tagId?: string;
    expeditionId: string | null;
    uncommittedMs: number;
  };
  runStartTime: number | null;
  pausedAt: number | null;
  currentDungeonId?: string | null;
  studyNote?: string;
  pauseReason?: string;
  sessionNotes?: {
    goal: string;
    think: string;
    output: string;
  };
  dungeons: Dungeon[];
  majorDungeons: MajorDungeon[];
  tags: Tag[];
  categories: LedgerCategory[];
  timeSettings?: TimeSettings;
  nowMs?: number;
}

/**
 * Builds ephemeral virtual LedgerEntry items representing the currently active
 * timer (Rest, Stopwatch running/paused, Countdown running/paused) so both
 * Calendar (View 1) and List (View 2) show live progress in real time without
 * mutating persisted state or risking duplicate commits on Stop.
 */
export function buildLiveTimerLedgerEntries(params: LiveTimerLedgerParams): LedgerEntry[] {
  const {
    timerMode,
    isTimerActive,
    isResting,
    isRestOvertime,
    activeRestStartMs,
    stopwatch,
    runStartTime,
    pausedAt,
    currentDungeonId,
    studyNote,
    pauseReason,
    sessionNotes,
    dungeons,
    majorDungeons,
    tags,
    categories,
    timeSettings,
  } = params;

  const nowMs = params.nowMs ?? Date.now();
  const cleanGoal = sessionNotes?.goal?.trim() || undefined;
  const cleanNote = sessionNotes?.think?.trim() || undefined;
  const cleanOutput = sessionNotes?.output?.trim() || undefined;

  const findExpeditionName = (id: string | null | undefined): string | undefined => {
    if (!id) return undefined;
    return (
      dungeons.find((d) => d.id === id)?.name ||
      majorDungeons.find((m) => m.id === id)?.name
    );
  };

  // 1. Active Rest (fixed countdown rest, flexible rest overtime, or open stopwatch rest)
  if (isResting || isRestOvertime) {
    const rawStart =
      activeRestStartMs !== null && Number.isFinite(activeRestStartMs) && activeRestStartMs > 0
        ? activeRestStartMs
        : nowMs;
    const startMs = Math.min(nowMs, rawStart);
    return [
      {
        id: `${LIVE_TIMER_ENTRY_PREFIX}rest__`,
        settlementDate: getSettlementDay(new Date(startMs), timeSettings),
        startedAt: new Date(startMs).toISOString(),
        endedAt: undefined,
        event: 'Rest',
        categoryId: getLeisureCategoryId(categories),
        source: 'rest',
      },
    ];
  }

  // 2. Active Stopwatch (running or paused)
  if (timerMode === 'stopwatch' && stopwatch.isRunning) {
    const expId = stopwatch.expeditionId || null;
    const boundName = findExpeditionName(expId);
    const boundResolved = expId
      ? resolveTagAndCategoryFromDungeon(expId, dungeons, majorDungeons, tags, categories)
      : null;
    const categoryId = expId
      ? (boundResolved?.categoryId ?? stopwatch.categoryId ?? null)
      : (stopwatch.categoryId ?? null);
    const tagId = expId ? boundResolved?.tagId : stopwatch.tagId;
    const eventLabel = boundName || stopwatch.event.trim() || 'Untitled Activity';

    if (stopwatch.isPaused && stopwatch.pauseStartMs !== null && Number.isFinite(stopwatch.pauseStartMs)) {
      const pauseStartMs = Math.min(nowMs, stopwatch.pauseStartMs);
      const uncommittedMs = Math.max(0, stopwatch.uncommittedMs || 0);
      const entries: LedgerEntry[] = [];

      if (uncommittedMs >= 1000) {
        const focusStartMs = Math.max(0, pauseStartMs - uncommittedMs);
        entries.push({
          id: `${LIVE_TIMER_ENTRY_PREFIX}stopwatch_focus__`,
          settlementDate: getSettlementDay(new Date(focusStartMs), timeSettings),
          startedAt: new Date(focusStartMs).toISOString(),
          endedAt: new Date(pauseStartMs).toISOString(),
          event: eventLabel,
          categoryId,
          tagId,
          dungeonId: expId || undefined,
          goal: cleanGoal,
          note: cleanNote,
          output: cleanOutput,
          source: 'stopwatch',
        });
      }

      const pauseLabel = pauseReason?.trim() || stopwatch.pauseEvent?.trim() || 'Paused';
      entries.push({
        id: `${LIVE_TIMER_ENTRY_PREFIX}stopwatch_pause__`,
        settlementDate: getSettlementDay(new Date(pauseStartMs), timeSettings),
        startedAt: new Date(pauseStartMs).toISOString(),
        endedAt: undefined,
        event: pauseLabel,
        categoryId: null,
        isPause: true,
        source: 'pause',
      });
      return entries;
    }

    const uncommittedMs = Math.max(0, stopwatch.uncommittedMs || 0);
    const segStart =
      stopwatch.segmentStartMs !== null && Number.isFinite(stopwatch.segmentStartMs)
        ? stopwatch.segmentStartMs
        : nowMs;
    const startMs = Math.min(nowMs, Math.max(0, segStart - uncommittedMs));
    return [
      {
        id: `${LIVE_TIMER_ENTRY_PREFIX}stopwatch__`,
        settlementDate: getSettlementDay(new Date(startMs), timeSettings),
        startedAt: new Date(startMs).toISOString(),
        endedAt: undefined,
        event: eventLabel,
        categoryId,
        tagId,
        dungeonId: expId || undefined,
        goal: cleanGoal,
        note: cleanNote,
        output: cleanOutput,
        source: 'stopwatch',
      },
    ];
  }

  // 3. Active Countdown (Pomodoro running or paused mid-focus)
  if (
    timerMode === 'countdown' &&
    (isTimerActive || pausedAt !== null) &&
    runStartTime !== null &&
    Number.isFinite(runStartTime)
  ) {
    const expId = currentDungeonId || null;
    const boundName = findExpeditionName(expId);
    const resolved = resolveTagAndCategoryFromDungeon(
      expId,
      dungeons,
      majorDungeons,
      tags,
      categories
    );
    const isBound = Boolean(expId);
    const categoryId = isBound
      ? resolved.categoryId
      : (stopwatch.categoryId ?? resolved.categoryId ?? null);
    const tagId = isBound ? resolved.tagId : (stopwatch.tagId ?? resolved.tagId);
    const customLabel = (studyNote || '').trim() || stopwatch.event.trim();
    const eventLabel = boundName || customLabel || 'Focus Session';

    if (!isTimerActive && pausedAt !== null && Number.isFinite(pausedAt)) {
      const pauseStartMs = Math.min(nowMs, pausedAt);
      const focusStartMs = Math.min(pauseStartMs, runStartTime);
      const entries: LedgerEntry[] = [];

      if (pauseStartMs - focusStartMs >= 1000) {
        entries.push({
          id: `${LIVE_TIMER_ENTRY_PREFIX}countdown_focus__`,
          settlementDate: getSettlementDay(new Date(focusStartMs), timeSettings),
          startedAt: new Date(focusStartMs).toISOString(),
          endedAt: new Date(pauseStartMs).toISOString(),
          event: eventLabel,
          categoryId,
          tagId,
          dungeonId: expId || undefined,
          goal: cleanGoal,
          note: cleanNote,
          output: cleanOutput,
          source: 'countdown',
        });
      }

      const pauseLabel = pauseReason?.trim() || 'Paused';
      entries.push({
        id: `${LIVE_TIMER_ENTRY_PREFIX}countdown_pause__`,
        settlementDate: getSettlementDay(new Date(pauseStartMs), timeSettings),
        startedAt: new Date(pauseStartMs).toISOString(),
        endedAt: undefined,
        event: pauseLabel,
        categoryId: null,
        isPause: true,
        source: 'pause',
      });
      return entries;
    }

    const startMs = Math.min(nowMs, runStartTime);
    return [
      {
        id: `${LIVE_TIMER_ENTRY_PREFIX}countdown__`,
        settlementDate: getSettlementDay(new Date(startMs), timeSettings),
        startedAt: new Date(startMs).toISOString(),
        endedAt: undefined,
        event: eventLabel,
        categoryId,
        tagId,
        dungeonId: expId || undefined,
        goal: cleanGoal,
        note: cleanNote,
        output: cleanOutput,
        source: 'countdown',
      },
    ];
  }

  return [];
}

