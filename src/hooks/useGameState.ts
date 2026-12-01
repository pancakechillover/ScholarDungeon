import { useState, useEffect, useCallback, useRef, useMemo } from 'react';
import { AppState, Dungeon, StudySession, RewardCard, MajorDungeon, RewardHistoryItem, DungeonReward, Quest, DailyLog } from '../types';
import { TALENTS, INITIAL_REWARD_POOL, DEFAULT_QUESTS, DEFAULT_SAGE_PROMPTS } from '../constants';
import { format, parseISO, differenceInDays, subDays } from 'date-fns';
import { computeGachaPull } from '../lib/gacha';
import { debounce } from '../lib/timing';

import { getXPForLevel, getDefaultRewardForLevel, getDeviceType, getDeviceCode, getSettlementDay, getSessionSettlementDate, getSessionEffectiveMinutes, getSessionUnitMinutes, getDungeonTargetMinutes, getRoutineResetHour, getEffectiveRoutineSchedule, isInCurrentRoutinePeriod, getSessionStartTime, getSessionEndTime, inferSessionStartTime, normalizeSessionTimes } from '../lib/utils';
import type { BulkCreateEntry, BulkCreatePayload } from '../lib/bulkSessions';
import { calculateUserTotalFocus, calculateUserCycleFocus, getCycleKey } from '../lib/teamUtils';
import { findSessionRecordedAround } from '../lib/sessionDedupe';
import { useTimerStore } from './useTimerStore';

import {
  CURRENT_SCHEMA_VERSION,
  PRE_MIGRATION_BACKUP_KEY,
  backupBeforeMigration,
  getSaveVersion,
  parseSave,
} from '../lib/migrations';
import { getEffectiveDungeonTagIds, canMoveSubDungeonToParent } from '../lib/tags';
import { getEffectiveDungeonLocation } from '../lib/workstationUtils';
import { getEffectiveTimerLocation } from '../lib/timeBreakdownUtils';
import {
  keyForSession,
  removeNoteLine,
  resolveDungeonName,
  reconcileDayNotes,
  upsertNoteLine,
} from '../lib/sessionJournalSync';
import { DEMO_SEEDED_FLAG_KEY, loadPreviewDemoDataIntoStorage } from '../lib/previewDemoData';
import { DEFAULT_AUTO_SYNC_MODE } from '../utils/syncMode';

const STORAGE_KEY = 'scholars_dungeon_state';

/**
 * The timer's note box and the note of the session it writes to are one text.
 * Typing in the box already writes through to the session; this is the other
 * way round. Editing that note from the session row, the journal or the reward
 * screen used to leave the box holding a stale draft, so the two looked out of
 * sync until the box happened to be retyped.
 *
 * Only the session the box is bound to is mirrored — any other session's note
 * has nothing to do with what the box shows.
 */
const mirrorNoteToTimerBox = (sessionId: string, note: string | undefined) => {
  const store = useTimerStore.getState();
  if (store.lastCompletedSession?.id !== sessionId) return;
  const next = (note || '').trim();
  if ((store.studyNote || '').trim() !== next) store.setStudyNote(next);
};

/**
 * The reward log grows by one entry per pull, per quest and per level up, and it
 * is re-serialized as part of the whole state on every change. At 1280 entries it
 * was already 271 KB of a 700 KB save; unbounded it eventually fills the ~5 MB
 * localStorage quota and the write starts throwing. The transaction log next to
 * it has been capped at 500 all along, so match that.
 */
export const REWARD_HISTORY_LIMIT = 500;

const capRewardHistory = (items: RewardHistoryItem[]): RewardHistoryItem[] =>
  items.length > REWARD_HISTORY_LIMIT ? items.slice(0, REWARD_HISTORY_LIMIT) : items;

const getAddedProgress = (
  includeRestTimeInTasks: boolean | undefined,
  focusDurationOrDuration: number, 
  restDuration: number | undefined,
  standardSessionMinutes: number | undefined, 
  standardRestMinutes: number | undefined
) => {
  let val = focusDurationOrDuration;
  let denom = standardSessionMinutes || 25;
  if (includeRestTimeInTasks) {
    const effectiveRest = typeof restDuration === 'number' ? restDuration : (standardRestMinutes || 5);
    val += effectiveRest;
    denom += (standardRestMinutes || 5);
  }
  return Math.max(1, val) / denom;
};

const generateUniqueId = () => {
  const chars = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  let result = '';
  for (let i = 0; i < 5; i++) {
    result += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  return `ID-${result}`;
};

const recalculateStreakAndLastStudyDate = (history: StudySession[], timeSettings: AppState['timeSettings']): { streak: number, lastStudyDate: string | null } => {
  if (!history || history.length === 0) return { streak: 0, lastStudyDate: null };
  const sorted = [...history].sort((a,b) => new Date(getSessionEndTime(a)).getTime() - new Date(getSessionEndTime(b)).getTime());
  let currentStreak = 0;
  let lastDate: string | null = null;
  
  for (const session of sorted) {
    const endIso = getSessionEndTime(session);
    if (!endIso) continue;
    const sessionDate = getSettlementDay(new Date(endIso), timeSettings);
    if (!lastDate) {
      currentStreak = 1;
      lastDate = sessionDate;
    } else if (sessionDate === lastDate) {
      // same date, keep current streak
    } else {
      const diff = differenceInDays(parseISO(sessionDate), parseISO(lastDate));
      if (diff === 1) {
        currentStreak++;
      } else if (diff > 1) {
        currentStreak = 1;
      }
      lastDate = sessionDate;
    }
  }
  return { streak: currentStreak, lastStudyDate: lastDate };
};

const recalculateQuestProgressFromHistory = (state: AppState, now: Date): AppState => {
  if (!state.quests || !state.history) return state;

  const todayStr = getSettlementDay(now, state.timeSettings);
  const currentWeekStr = format(now, 'yyyy-' + Math.ceil(now.getDate() / 7));
  const currentMonthStr = format(now, 'yyyy-MM');

  // 1. Calculate the total progress for each category
  let dailyProgressSum = 0;
  let weeklyProgressSum = 0;
  let monthlyProgressSum = 0;
  let totalProgressSum = 0;

  state.history.forEach(s => {
    if (!getSessionEndTime(s)) return;
    
    // Get the progress contribution of this session
    const focusOrDuration = s.focusDuration !== undefined && s.focusDuration !== null ? s.focusDuration : s.duration;
    const addedProg = getAddedProgress(
      state.includeRestTimeInTasks,
      focusOrDuration,
      s.restDuration,
      state.standardSessionMinutes,
      state.standardRestMinutes
    );

    // Filter by date
    const sessionSettlementDateStr = getSessionSettlementDate(s, state.timeSettings);
    let sessionSettlementDate: Date;
    try {
      sessionSettlementDate = parseISO(sessionSettlementDateStr);
    } catch (e) {
      sessionSettlementDate = new Date(sessionSettlementDateStr);
    }

    // Daily
    if (sessionSettlementDateStr === todayStr) {
      dailyProgressSum += addedProg;
    }

    // Weekly (respecting settlement day)
    const sessionWeekStr = format(sessionSettlementDate, 'yyyy-' + Math.ceil(sessionSettlementDate.getDate() / 7));
    if (sessionWeekStr === currentWeekStr) {
      weeklyProgressSum += addedProg;
    }

    // Monthly (respecting settlement day)
    const sessionMonthStr = format(sessionSettlementDate, 'yyyy-MM');
    if (sessionMonthStr === currentMonthStr) {
      monthlyProgressSum += addedProg;
    }

    // Total
    totalProgressSum += addedProg;
  });

  // 2. Map through quests and update progress, completed
  const updatedQuests = state.quests.map(q => {
    if (q.type !== 'daily_sessions' && q.type !== 'weekly_sessions' && q.type !== 'monthly_sessions' && q.type !== 'total_sessions') {
      return q;
    }

    // Determine target (respecting dynamic dailyProgressGoalConfig if applicable)
    let target = q.target;
    if (q.type === 'daily_sessions' && state.dailyProgressGoalConfig) {
      const day = now.getDay();
      const goal = state.dailyProgressGoalConfig[day];
      if (goal !== undefined) {
         target = goal;
      }
    }

    // Determine calculated progress
    let calculatedProgress = 0;
    if (q.type === 'daily_sessions') {
      calculatedProgress = dailyProgressSum;
    } else if (q.type === 'weekly_sessions') {
      calculatedProgress = weeklyProgressSum;
    } else if (q.type === 'monthly_sessions') {
      calculatedProgress = monthlyProgressSum;
    } else if (q.type === 'total_sessions') {
      calculatedProgress = totalProgressSum;
    }

    // If progress no longer satisfies target:
    // completed can become false;
    // but claimed quests DO NOT automatically roll back rewards. Keep claimed state!
    const isCompleted = calculatedProgress >= target;

    return {
      ...q,
      target,
      progress: calculatedProgress,
      completed: isCompleted
    };
  });

  // Keep state.unclaimedQuests count accurate
  const unclaimedQuestsCount = updatedQuests.filter(q => q.completed && !q.claimed).length;

  return {
    ...state,
    quests: updatedQuests,
    unclaimedQuests: unclaimedQuestsCount
  };
};

/**
 * Upgrades a parsed save from any older version to the current shape.
 * Steps run in order; each step only touches the fields it owns.
 * v0 = saves written before schemaVersion existed.
 */
function applyLegacyMigrations(parsed: any, defaultState: AppState): any {
  if (!parsed.userUniqueId) {
    parsed.userUniqueId = generateUniqueId();
  } else if (parsed.userUniqueId.startsWith('SD-')) {
    parsed.userUniqueId = parsed.userUniqueId.replace('SD-', 'ID-');
  }
  
  // Migration: gachaEffect to split animations
  if (parsed.gachaEffect) {
    if (!parsed.gachaAnimation) parsed.gachaAnimation = parsed.gachaEffect;
    if (!parsed.ichibanAnimation) parsed.ichibanAnimation = parsed.gachaEffect;
  } else {
    if (!parsed.gachaAnimation) parsed.gachaAnimation = 'card';
    if (!parsed.ichibanAnimation) parsed.ichibanAnimation = 'scratch';
  }
  
  // Migration: Update rewardPool to new structure if needed
  if (parsed.rewardPool) {
    parsed.rewardPool = parsed.rewardPool.map((card: any) => {
      // If it's an old 'functional' type or missing the new types, migrate it
      if (card.type === 'functional' || !['coins', 'xp', 'item', 'text'].includes(card.type)) {
        const migrated = { ...card };
        migrated.type = 'item';
        
        // Map old effects to new itemTypes
        if (card.effect) {
          if (card.effect.type === 'xp_boost') {
            migrated.itemType = 'xp_bonus_percent';
            migrated.amount = card.effect.value * 100;
          } else if (card.effect.type === 'double_xp') {
            migrated.itemType = 'double_xp';
          } else if (card.effect.type === 'double_coin') {
            migrated.itemType = 'double_coin';
          }
        }
        
        // Handle specific items by name if effect is missing
        if (card.name === 'Talent Shard') {
          migrated.itemType = 'talent_shard';
          migrated.amount = 1;
        }
        if (card.name === 'Death Defying Gold Medal') {
          migrated.itemType = 'death_defying_medal';
          migrated.amount = 1;
        }
        if (card.name === 'Small Wallet') {
          migrated.type = 'coins';
          migrated.amount = 5;
        }
        if (card.name === 'Tea Break') {
          migrated.type = 'text';
        }
        
        return migrated;
      }

      // Even if type is correct, fix missing amounts for specific items
      if (card.type === 'item') {
        if (card.itemType === 'talent_shard' && (card.amount === undefined || card.amount === 0)) {
          return { ...card, amount: 1 };
        }
        if (card.itemType === 'death_defying_medal' && (card.amount === undefined || card.amount === 0)) {
          return { ...card, amount: 1 };
        }
      }
      if (card.name === 'Small Wallet' && card.type !== 'coins') {
        return { ...card, type: 'coins', amount: 5 };
      }
      if (card.name === 'Tea Break' && card.type !== 'text') {
        return { ...card, type: 'text' };
      }

      return card;
    });
  }

  // Migration: Update rewardHistory
  if (parsed.rewardHistory) {
    parsed.rewardHistory = parsed.rewardHistory.map((item: any) => {
      if (item.type === 'functional' || !['coins', 'xp', 'item', 'text'].includes(item.type)) {
        return { ...item, type: 'item' };
      }
      return item;
    });
  }

  // Migration: Default timeSettings if missing
  if (!parsed.timeSettings) {
    parsed.timeSettings = defaultState.timeSettings;
  }

  if (!parsed.reflectionTemplates) {
    parsed.reflectionTemplates = defaultState.reflectionTemplates;
  } else {
    // Migration: Refresh default presets to latest system version if they have legacy content
    const defaultTpls = defaultState.reflectionTemplates;
    parsed.reflectionTemplates = parsed.reflectionTemplates.map((t: any) => {
      if (t.id === 'preset-1') {
        const def1 = defaultTpls.find(d => d.id === 'preset-1');
        if (def1 && (!t.content || t.content.includes('### Highlights') || !t.exampleContent || t.exampleContent.includes('proposal early'))) {
          return { ...t, name: def1.name, content: def1.content, exampleContent: def1.exampleContent };
        }
      }
      if (t.id === 'preset-2') {
        const def2 = defaultTpls.find(d => d.id === 'preset-2');
        if (def2 && (!t.content || t.content.includes('### 3 Tasks Completed') || !t.exampleContent || t.exampleContent.includes('client tickets'))) {
          return { ...t, name: def2.name, content: def2.content, exampleContent: def2.exampleContent };
        }
      }
      if (t.id === 'preset-3') {
        const def3 = defaultTpls.find(d => d.id === 'preset-3');
        if (def3 && (t.name === 'Rose, Bud, Thorn' || !t.content || t.content.includes("What didn't work and should stop") || !t.exampleContent || t.exampleContent.includes('woke up early'))) {
          return { ...t, name: def3.name, content: def3.content, exampleContent: def3.exampleContent };
        }
      }
      return t;
    });
    
    // Ensure all default presets exist
    defaultTpls.forEach(defTpl => {
      if (!parsed.reflectionTemplates.some((t: any) => t.id === defTpl.id)) {
        parsed.reflectionTemplates.push(defTpl);
      }
    });
  }

  if (parsed.autoLoadTemplateId === undefined) {
    parsed.autoLoadTemplateId = null;
  }
  if (parsed.autoLoadTemplateMode === undefined) {
    parsed.autoLoadTemplateMode = 'empty';
  }

  // Migration: Default active pool IDs
  if (parsed.gachaPools && !parsed.activeGachaPoolId) {
    const gacha = parsed.gachaPools.find((p: any) => p.type === 'gacha');
    if (gacha) parsed.activeGachaPoolId = gacha.id;
  }
  if (parsed.gachaPools && !parsed.activeIchibanPoolId) {
    const ichiban = parsed.gachaPools.find((p: any) => p.type === 'ichiban');
    if (ichiban) parsed.activeIchibanPoolId = ichiban.id;
  }

  // Migration: Reward Pool Mode 'fixed'
  if (parsed.rewardPoolMode === undefined) {
    parsed.rewardPoolMode = 'free';
    if (parsed.rewardPool && parsed.rewardPool.length > 0) {
      parsed.customRewardPool = parsed.rewardPool; // Preserve existing custom pool
    }
  }
  
  if (parsed.rewardPoolMode === 'fixed') {
    // If the mode is strictly 'fixed', we override the `rewardPool` with the actual FIXED definitions,
    // but we retain any user modifications to TEXT type rewards.
    parsed.rewardPool = INITIAL_REWARD_POOL.map(initialItem => {
      if (initialItem.type === 'text') {
        const existing = (parsed.rewardPool || []).find((c: any) => c.id === initialItem.id);
        if (existing) {
          return { 
            ...existing, 
            type: 'text', 
            weight: initialItem.weight, 
            rarity: initialItem.rarity 
          };
        }
      }
      return initialItem;
    });
  }

  // Migration: Theme Sync
  if (parsed.autoTheme === undefined) {
    parsed.autoTheme = true;
    parsed.dayTheme = 'daylight';
    parsed.nightTheme = 'night';
    parsed.autoThemeDayStart = '08:00';
    parsed.autoThemeNightStart = '20:00';
    parsed.timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    // If the user was on the old default 'night', switch them to 'daylight' as the new default
    if (parsed.theme === 'night' || !parsed.theme) {
      parsed.theme = 'daylight';
    }
  } else if (parsed.autoThemeDayStart === undefined || typeof parsed.autoThemeDayStart === 'number') {
    parsed.autoThemeDayStart = '08:00';
    parsed.autoThemeNightStart = '20:00';
    parsed.timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  }

  if (parsed.requireFocusConfirmation === undefined) parsed.requireFocusConfirmation = false;
  if (parsed.standardSessionMinutes === undefined) parsed.standardSessionMinutes = 25;
  if (parsed.timerBannerCompactMode === undefined) parsed.timerBannerCompactMode = false;
  if (parsed.timerSkipVictoryMode === undefined) parsed.timerSkipVictoryMode = 'none';
  if (parsed.timerBannerShortcuts === undefined) parsed.timerBannerShortcuts = ['pomodoro', 'short_break', 'long_break'];
  
  // Migration: Sage Prompts - Merge missing defaults
  if (!parsed.sagePrompts) {
    parsed.sagePrompts = DEFAULT_SAGE_PROMPTS;
  } else {
    // If they have prompts, ensure they have the new defaults added by ID
    const existingIds = new Set(parsed.sagePrompts.map((p: any) => p.id));
    DEFAULT_SAGE_PROMPTS.forEach(def => {
      if (!existingIds.has(def.id)) {
        parsed.sagePrompts.push(def);
      }
    });
  }

  // Migration: Fix gacha pools (weights to rarities, and color/rarityValue sync)
  if (parsed.gachaPools) {
    parsed.gachaPools = parsed.gachaPools.map((pool: any) => {
      // Convert weights to rarities for old pools
      if (pool.type === 'gacha' && !pool.rarities && pool.weights) {
        pool.rarities = [
          { id: 'SSR', name: 'SSR', color: 'amber', weight: pool.weights.SSR || 5, rarityValue: 5 },
          { id: 'SR', name: 'SR', color: 'purple', weight: pool.weights.SR || 15, rarityValue: 4 },
          { id: 'R', name: 'R', color: 'blue', weight: pool.weights.R || 80, rarityValue: 3 },
        ];
        // Ensure items have rarityValue
        pool.items = (pool.items || []).map((item: any) => {
          const r = pool.rarities.find((rt: any) => rt.id === item.rarity);
          return { ...item, rarityValue: r ? r.rarityValue : 3 };
        });
      }

      // Fix Ichiban colors and rarity values if they are old/missing
      if (pool.type === 'ichiban' && pool.items && Array.isArray(pool.items)) {
        pool.items = pool.items.map((item: any) => {
          const r = item.rarity.toUpperCase();
          let color = item.color;
          let val = item.rarityValue;

          if (r === 'A PRIZE' || r === 'A') { color = 'amber'; val = 5; }
          else if (r === 'B PRIZE' || r === 'B') { color = 'purple'; val = 4; }
          else if (r === 'C PRIZE' || r === 'C') { color = 'blue'; val = 3; }
          else if (r === 'D PRIZE' || r === 'D') { color = 'emerald'; val = 2; }
          else if (r === 'LASTONE') { color = 'rose'; val = 6; }

          return { ...item, color, rarityValue: val };
        });
        
        const mergedItems = pool.items.reduce((acc: any[], curr: any) => {
          const existing = acc.find(i => i.rarity === curr.rarity && curr.rarity !== 'LastOne');
          if (existing) {
            // Merge names if they differ
            if (!existing.name.includes(curr.name)) {
              existing.name = `${existing.name} / ${curr.name}`;
            }
            existing.count += (curr.count || 0);
            existing.initialCount += (curr.initialCount || 0);
          } else {
            acc.push({ ...curr });
          }
          return acc;
        }, []);
        return { ...pool, items: mergedItems };
      }
      return pool;
    });
  }

  if (!Array.isArray(parsed.tags)) {
    parsed.tags = defaultState.tags || [];
  }

  // Migration (schema v3): sessions now record both start and end time. Old
  // saves only carried `timestamp` (which held the *end* time), so backfill
  // `endTime` from `timestamp` and infer `startTime` as `endTime - focusMinutes`.
  if (Array.isArray(parsed.history)) {
    const repairBrokenV3Draft = Boolean(parsed._sessionTimesMigrated);
    if ('_sessionTimesMigrated' in parsed) {
      delete parsed._sessionTimesMigrated;
    }
    parsed.history = parsed.history.map((s: any) => {
      if (!s || typeof s !== 'object') return s;
      if (repairBrokenV3Draft && s.startTime && s.endTime && s.startTime === s.endTime) {
        return normalizeSessionTimes({ ...s, startTime: undefined });
      }
      return normalizeSessionTimes(s);
    });
  }

  return parsed;
}

export function useGameState() {
  const [state, setState] = useState<AppState>(() => {
    const isPreviewHost =
      typeof window !== 'undefined' &&
      (window.location.hostname.includes('run.app') ||
        window.location.hostname === 'localhost' ||
        window.location.hostname === '127.0.0.1');

    if (isPreviewHost && !localStorage.getItem(DEMO_SEEDED_FLAG_KEY)) {
      loadPreviewDemoDataIntoStorage();
    }

    const saved = localStorage.getItem(STORAGE_KEY);
    const defaultState: AppState = {
      level: 1,
      xp: 0,
      coins: 0,
      talentPoints: 0,
      talentShards: 0,
      deathDefyingMedals: 0,
      doubleXpCards: 0,
      doubleGoldCards: 0,
      unlockedTalents: [],
      activeTalents: [],
      currentDungeonId: null,
      history: [],
      rewardHistory: [],
      questHistory: [],
      lastStudyDate: null,
      streak: 0,
      dailySessions: 0,
      lastDailyReset: null,
      dailyRerollUsed: false,
      claimedDailyTalents: [],
      inventory: [],
      userName: 'Scholar',
      userUniqueId: generateUniqueId(),
      userBio: 'Master of the Study Dungeon',
      quests: DEFAULT_QUESTS,
      questNotificationStyle: 'red_dot',
      unclaimedQuests: 0,
      devModeEnabled: false,
      pushEnabled: false,
      pushSubscription: null,
      deviceType: getDeviceType(),
      deviceCode: getDeviceCode(),
      timeSettings: {
        morning: { start: 8, end: 12 },
        afternoon: { start: 14, end: 18 },
        night: { start: 20, end: 24 }
      },
      showOtherInActivityLog: true,
      devBaseXP: 100,
      devBaseCoins: 10,
      devMinCoins: 5,
      devMaxCoins: 15,
      devCoinMode: 'random',
      devCritChance: 0.05,
      devCritMultiplier: 5,
      theme: 'daylight',
      autoTheme: true,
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
      standardSessionMinutes: 25,
      includeRestTimeInTasks: true,
      efficiencyRatingConfig: {
        autoCalculateOnOpen: true,
        maxDistractionsPerHour: 10,
        completionRateWeight: 70,
        focusQualityWeight: 30,
      },
      requireFocusConfirmation: false,
      timerBannerCompactMode: false,
      timerSkipVictoryMode: 'none',
      timerBannerShortcuts: ['pomodoro', 'short_break', 'long_break'],
      dailyLogs: {},
      reflectionTemplates: [
        {
          id: 'preset-1',
          name: 'Standard Review',
          content: '### 🎯 Accomplishments & Deep Work\n- \n\n### 🧠 Focus Quality & Distractions\n- \n\n### 💡 Key Insights & Adjustments\n- \n\n### 🚀 Top Priority for Tomorrow\n- ',
          exampleContent: '### 🎯 Accomplishments & Deep Work\n- Completed 4 deep work sessions on primary dungeon quest.\n- Kept daily routine streaks intact and logged check-ins.\n\n### 🧠 Focus Quality & Distractions\n- Kept internal distractions low during the morning flow state.\n- Handled external interruptions calmly by logging them immediately.\n\n### 💡 Key Insights & Adjustments\n- Preparing workstation materials the night before removes morning friction.\n- 5-minute active stretching between focus blocks restored afternoon energy.\n\n### 🚀 Top Priority for Tomorrow\n- Complete the primary dungeon quest during the morning 90-minute focus block.'
        },
        {
          id: 'preset-2',
          name: '3-2-1 Summary',
          content: '### 3 Completed Quests / Tasks\n1. \n2. \n3. \n\n### 2 Insights & Lessons Learned\n1. \n2. \n\n### 1 Main Goal for Tomorrow\n1. ',
          exampleContent: '### 3 Completed Quests / Tasks\n1. Completed deep work on primary project milestone\n2. Finished daily routine exercise and check-in\n3. Reviewed daily metrics and planned tomorrow\'s schedule\n\n### 2 Insights & Lessons Learned\n1. Tackling high-priority quests in the morning yields 2x focus efficiency.\n2. Stepping away from screens during rest intervals prevents cognitive fatigue.\n\n### 1 Main Goal for Tomorrow\n1. Finalize the release build and complete routine reviews.'
        },
        {
          id: 'preset-3',
          name: 'KISS Retrospective',
          content: `### 🟢 Keep (What worked well and should continue)\n- \n\n### 🟡 Improve (What could be done better)\n- \n\n### 🔴 Stop (What caused distractions or friction)\n- \n\n### 🔵 Start (What new habit or strategy to try)\n- `,
          exampleContent: `### 🟢 Keep (What worked well and should continue)\n- Tracking distractions accurately in real-time to maintain awareness.\n- Completing the most difficult quest first thing in the day.\n\n### 🟡 Improve (What could be done better)\n- Take structured movement breaks rather than browsing social feeds.\n- Protect 2-hour uninterrupted focus blocks in the morning.\n\n### 🔴 Stop (What caused distractions or friction)\n- Stop checking phone notifications during short pomodoro rests.\n- Stop context switching between unrelated dungeons simultaneously.\n\n### 🔵 Start (What new habit or strategy to try)\n- Start reviewing daily targets and reflection templates during Start of Day.\n- Start ending each work day with a 5-minute workspace tidy-up.`
        }
      ],
      autoLoadTemplateId: null,
      autoLoadTemplateMode: 'empty',
      rewardPoolMode: 'fixed',
      rewardPool: INITIAL_REWARD_POOL,
      shopItems: [
        { id: '1', name: 'Watch a Movie', price: 500, description: 'Treat yourself to a cinema experience' },
        { id: '2', name: 'Buy New Clothes', price: 2000, description: 'Refresh your wardrobe' },
        { id: '3', name: 'Weekend Trip', price: 10000, description: 'A well-deserved getaway' },
      ],
      gachaPools: [
        {
          id: 'standard_gacha',
          name: 'Gacha',
          type: 'gacha',
          cost: 100,
          rarities: [
            { id: 'SSR', name: 'SSR', color: 'amber', weight: 5, rarityValue: 5 },
            { id: 'SR', name: 'SR', color: 'purple', weight: 15, rarityValue: 4 },
            { id: 'R', name: 'R', color: 'blue', weight: 80, rarityValue: 3 },
          ],
          items: [
            { rarity: 'SSR', name: 'Big Lego Set / New Gadget / Weekend Trip', rarityValue: 5 },
            { rarity: 'SR', name: 'Fancy Dinner / Movie Night / Dessert', rarityValue: 4 },
            { rarity: 'R', name: '1 Hour Gaming / 15m Nap / Favorite Snack', rarityValue: 3 }
          ]
        },
        {
          id: 'ichiban_1',
          name: 'ICHIBAN',
          type: 'ichiban',
          cost: 50,
          items: [
            { rarity: 'A Prize', name: 'Premium Figure / Limited Artbook', count: 1, initialCount: 1, color: 'amber', rarityValue: 5 },
            { rarity: 'B Prize', name: 'Luxury Cushion / Desk Mat', count: 2, initialCount: 2, color: 'purple', rarityValue: 4 },
            { rarity: 'C Prize', name: 'Acrylic Stand / Keychain Set', count: 5, initialCount: 5, color: 'blue', rarityValue: 3 },
            { rarity: 'D Prize', name: 'Sticker Pack / Badge', count: 12, initialCount: 12, color: 'emerald', rarityValue: 2 },
            { rarity: 'LastOne', name: 'Golden Trophy / Special Edition Figure', count: 1, initialCount: 1, color: 'rose', rarityValue: 6 }
          ]
        }
      ],
      activeGachaPoolId: 'standard_gacha',
      activeIchibanPoolId: 'ichiban_1',
      sagePrompts: DEFAULT_SAGE_PROMPTS,
      workstationLocations: ['Home', 'Lab', 'Library'],
      tags: [],
      // Without this, every save written before the setting existed had no
      // value, and the sync loops treated "no value" as "not manual" yet never
      // matched the debounce branch — so nothing was ever uploaded.
      autoSyncMode: DEFAULT_AUTO_SYNC_MODE,
      account: null
    };

    let { parsed } = parseSave(saved);

    if (!parsed) {
      return { ...defaultState, schemaVersion: CURRENT_SCHEMA_VERSION };
    }

    // Recover if a previous partial update accidentally persisted only `{ account }` without core state fields
    const isWipedPartialSave =
      typeof parsed.level !== 'number' &&
      !Array.isArray(parsed.quests) &&
      !Array.isArray(parsed.history);

    if (isWipedPartialSave) {
      const backupRawStr = localStorage.getItem(PRE_MIGRATION_BACKUP_KEY);
      const { parsed: backupParsed } = parseSave(backupRawStr);
      if (
        backupParsed &&
        (typeof backupParsed.level === 'number' || Array.isArray(backupParsed.quests))
      ) {
        parsed = {
          ...backupParsed,
          ...parsed,
          account: parsed.account ?? backupParsed.account ?? null,
        };
      }
    } else {
      const fromVersion = getSaveVersion(parsed);
      backupBeforeMigration(saved, fromVersion);
    }

    const migrated = applyLegacyMigrations(parsed, defaultState);
    return {
      ...defaultState,
      ...migrated,
      unlockedTalents: Array.isArray(migrated.unlockedTalents) ? migrated.unlockedTalents : defaultState.unlockedTalents,
      activeTalents: Array.isArray(migrated.activeTalents) ? migrated.activeTalents : defaultState.activeTalents,
      history: Array.isArray(migrated.history) ? migrated.history : defaultState.history,
      quests: Array.isArray(migrated.quests) ? migrated.quests : defaultState.quests,
      inventory: Array.isArray(migrated.inventory) ? migrated.inventory : defaultState.inventory,
      tags: Array.isArray(migrated.tags)
        ? migrated.tags.filter((t: any) => Boolean(t && typeof t === 'object' && typeof t.id === 'string' && typeof t.name === 'string'))
        : defaultState.tags,
      schemaVersion: CURRENT_SCHEMA_VERSION,
      deviceCode: getDeviceCode(),
    };
  });

  const [dungeons, setDungeons] = useState<Dungeon[]>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY + '_dungeons');
      if (saved) return JSON.parse(saved);
    } catch (e) {
      console.error("Failed to parse dungeons from localStorage", e);
      localStorage.removeItem(STORAGE_KEY + '_dungeons');
    }
    
    // Fallback: try to load from the main state if it exists there (legacy)
    try {
      const mainSaved = localStorage.getItem(STORAGE_KEY);
      if (mainSaved) {
        const parsed = JSON.parse(mainSaved);
        if (parsed.dungeons) return parsed.dungeons;
      }
    } catch (e) {
      console.error("Failed to parse legacy dungeons from main state", e);
    }
    return [];
  });

  const [majorDungeons, setMajorDungeons] = useState<MajorDungeon[]>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY + '_major_dungeons');
      if (saved) return JSON.parse(saved);
    } catch (e) {
      console.error("Failed to parse major_dungeons from localStorage", e);
      localStorage.removeItem(STORAGE_KEY + '_major_dungeons');
    }
    
    // Fallback: try to load from the main state if it exists there (legacy)
    try {
      const mainSaved = localStorage.getItem(STORAGE_KEY);
      if (mainSaved) {
        const parsed = JSON.parse(mainSaved);
        if (parsed.majorDungeons) return parsed.majorDungeons;
      }
    } catch (e) {
      console.error("Failed to parse legacy major_dungeons from main state", e);
    }
    return [];
  });

  // Cross-tab Synchronization
  useEffect(() => {
    const handleStorage = (e: StorageEvent) => {
      if (!e.newValue) return;
      try {
        if (e.key === STORAGE_KEY) {
          const parsed = JSON.parse(e.newValue);
          setState(prev => ({ 
            ...prev, 
            ...parsed, 
            secretCode: parsed.secretCode,
            syncProvider: parsed.syncProvider,
            googleDriveTokens: parsed.googleDriveTokens,
            webdavSettings: parsed.webdavSettings,
            pushEnabled: parsed.pushEnabled // also ensure push flag matches
          }));
        } else if (e.key === STORAGE_KEY + '_dungeons') {
          setDungeons(JSON.parse(e.newValue));
        } else if (e.key === STORAGE_KEY + '_major_dungeons') {
          setMajorDungeons(JSON.parse(e.newValue));
        }
      } catch (err) {
        console.error("Failed to sync state from other tab:", err);
      }
    };
    window.addEventListener('storage', handleStorage);
    return () => window.removeEventListener('storage', handleStorage);
  }, []);

  // `state` is ~700 KB once a few hundred sessions are logged, and this effect
  // re-serializes all of it on every change — including the guild poll, which
  // replaces lastTeamData every 10 seconds. Debouncing collapses a burst of
  // updates into one write, and the catch stops a full quota from blanking the app.
  const latestStateRef = useRef(state);
  latestStateRef.current = state;

  const writeStateNow = useCallback((next: AppState) => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    } catch (err) {
      // QuotaExceededError used to escape this effect and take the whole tree
      // down with it. Losing the newest write is bad; a blank screen is worse.
      console.error('Failed to persist state to localStorage:', err);
    }
  }, []);

  const persistState = useMemo(() => debounce(writeStateNow, 400), [writeStateNow]);

  useEffect(() => {
    if (state && typeof state.level === 'number' && Array.isArray(state.quests)) {
      persistState(state);
    }
  }, [state, persistState]);

  // A debounced write can still be pending when the tab goes away; flush it.
  useEffect(() => {
    const flush = () => {
      persistState.cancel();
      if (latestStateRef.current) writeStateNow(latestStateRef.current);
    };
    window.addEventListener('pagehide', flush);
    window.addEventListener('beforeunload', flush);
    return () => {
      window.removeEventListener('pagehide', flush);
      window.removeEventListener('beforeunload', flush);
      persistState.cancel();
    };
  }, [persistState, writeStateNow]);

  useEffect(() => {
    localStorage.setItem(STORAGE_KEY + '_dungeons', JSON.stringify(dungeons));
  }, [dungeons]);

  useEffect(() => {
    localStorage.setItem(STORAGE_KEY + '_major_dungeons', JSON.stringify(majorDungeons));
  }, [majorDungeons]);

  // Unified Time Helper
  const getNow = useCallback(() => {
    const realNow = new Date();
    if (state.customTimeEnabled && state.customTimeOffset) {
      return new Date(realNow.getTime() + state.customTimeOffset);
    }
    return realNow;
  }, [state.customTimeEnabled, state.customTimeOffset]);

  useEffect(() => {
    const currentDeviceType = getDeviceType();
    if (state.deviceType !== currentDeviceType) {
      setState(prev => ({ ...prev, deviceType: currentDeviceType }));
    }
  }, [state.deviceType]);

  useEffect(() => {
    const code = getDeviceCode();
    if (state.deviceCode !== code) {
      setState(prev => ({ ...prev, deviceCode: code }));
    }
  }, [state.deviceCode]);

  // Generic Data Migrations
  useEffect(() => {
    setState(prev => {
      let needsMigration = false;
      const updates = { ...prev };
      
      // Clean up legacy special quests that were replaced with static hover UI
      if (prev.quests && prev.quests.some(Math => Math.id && Math.id.startsWith('q_special_'))) {
        updates.quests = prev.quests.filter(q => !q.id || !q.id.startsWith('q_special_'));
        needsMigration = true;
      }
      
      return needsMigration ? updates : prev;
    });
  }, []);

  // Auto Theme Logic (Time-based with Timezone)
  useEffect(() => {
    if (!state.autoTheme) return;

    const updateTheme = () => {
      let now = getNow();
      
      // Apply timezone offset if custom timezone is set
      if (state.timezone) {
        try {
          const tzDate = new Date(now.toLocaleString('en-US', { timeZone: state.timezone }));
          now = tzDate;
        } catch (e) {
          console.error('Invalid timezone:', state.timezone);
        }
      }

      const nowStr = now.toLocaleTimeString('en-GB', { hour12: false, hour: '2-digit', minute: '2-digit' });
      const dayStart = state.autoThemeDayStart || '08:00';
      const nightStart = state.autoThemeNightStart || '20:00';
      
      let isNight = false;
      if (nightStart > dayStart) {
        // Normal case (e.g., Day: 08:00-20:00, Night: 20:00-08:00)
        isNight = nowStr >= nightStart || nowStr < dayStart;
      } else {
        // Reverse case (e.g., Night: 16:00-04:00, Day: 04:00-16:00)
        isNight = nowStr >= nightStart && nowStr < dayStart;
      }
      
      const targetTheme = isNight ? (state.nightTheme || 'night') : (state.dayTheme || 'daylight');
      
      if (state.theme !== targetTheme) {
        setState(prev => ({ ...prev, theme: targetTheme }));
      }
    };

    updateTheme();
    const interval = setInterval(updateTheme, 60000); 
    
    return () => {
      clearInterval(interval);
    };
  }, [state.autoTheme, state.dayTheme, state.nightTheme, state.autoThemeDayStart, state.autoThemeNightStart, state.timezone, state.theme]);

  // Daily Reset Logic
  useEffect(() => {
    const now = getNow();
    
    const todayStr = getSettlementDay(now, state.timeSettings);
    const currentWeekStr = format(now, 'yyyy-' + Math.ceil(now.getDate() / 7));
    const currentMonthStr = format(now, 'yyyy-MM');

    let needsUpdate = false;
    let updates: Partial<AppState> = {};

    if (state.lastDailyReset !== todayStr) {
      needsUpdate = true;
      updates.dailySessions = 0;
      updates.dailyRerollUsed = false;
      updates.claimedDailyTalents = [];
      updates.lastDailyReset = todayStr;
      updates.streak = state.lastStudyDate ? (differenceInDays(parseISO(todayStr), parseISO(state.lastStudyDate)) <= 1 ? state.streak : 0) : 0;
      
      // Reset daily quests
      if (state.quests) {
        updates.quests = state.quests.map(q => {
          if (q.type === 'daily_sessions') {
            return { ...q, progress: 0, completed: false, claimed: false };
          }
          return q;
        });
      }
    }

    if (state.lastWeeklyReset !== currentWeekStr) {
      needsUpdate = true;
      updates.lastWeeklyReset = currentWeekStr;
      if (state.quests) {
        updates.quests = (updates.quests || state.quests).map(q => {
          if (q.type === 'weekly_sessions') {
            return { ...q, progress: 0, completed: false, claimed: false };
          }
          return q;
        });
      }
    }

    if (state.lastMonthlyReset !== currentMonthStr) {
      needsUpdate = true;
      updates.lastMonthlyReset = currentMonthStr;
      if (state.quests) {
        updates.quests = (updates.quests || state.quests).map(q => {
          if (q.type === 'monthly_sessions') {
            return { ...q, progress: 0, completed: false, claimed: false };
          }
          return q;
        });
      }
    }

    if (needsUpdate) {
      setState(prev => ({ ...prev, ...updates }));
    }
  }, [state.lastDailyReset, state.lastWeeklyReset, state.lastMonthlyReset, state.lastStudyDate, state.streak, state.quests]);

  // Helper functions for state updates
  const processTransaction = (state: AppState, type: 'coins' | 'xp', amount: number, reason: string): AppState => {
    if (amount === 0) return state;
    const newTx = {
      id: Math.random().toString(36).substr(2, 9) + Date.now().toString(36),
      timestamp: new Date().toISOString(),
      type,
      amount,
      reason
    };
    return {
      ...state,
      transactionHistory: [newTx, ...(state.transactionHistory || [])].slice(0, 500)
    };
  };

  const processXP = (state: AppState, amount: number, reason: string = 'Added XP'): AppState => {
    let newState = processTransaction(state, 'xp', amount, reason);
    let newXP = newState.xp + amount;
    let newLevel = newState.level;
    let newTalentPoints = newState.talentPoints;
    let newCoins = newState.coins;
    let newRewardHistory = [...newState.rewardHistory];

    while (newXP >= getXPForLevel(newLevel)) {
      newXP -= getXPForLevel(newLevel);
      newLevel++;
      
      const customReward = state.levelRewards?.find(r => r.level === newLevel);
      if (customReward) {
        const subRewards = customReward.rewards && customReward.rewards.length > 0
          ? customReward.rewards
          : [{ type: customReward.type, amount: customReward.amount, rewardText: customReward.rewardText }];

        for (const reward of subRewards) {
          if (reward.type === 'talentPoint') {
            newTalentPoints += (reward.amount || 0);
          } else if (reward.type === 'coins') {
            newCoins += (reward.amount || 0);
            newState = processTransaction(newState, 'coins', reward.amount || 0, `Level ${newLevel} Reward`);
          }
          
          newRewardHistory.unshift({
            id: Math.random().toString(36).substr(2, 9),
            name: reward.type === 'text' ? (reward.rewardText || 'Custom Reward') : `${reward.amount} ${reward.type === 'talentPoint' ? 'Talent Scroll' : 'Gold'}`,
            rarity: 'common',
            source: 'LevelUp',
            timestamp: getNow().toISOString(),
            type: reward.type === 'text' ? 'text' : (reward.type === 'coins' ? 'coins' : 'item'),
            redeemed: true
          });
        }
      } else {
        const defaultReward = getDefaultRewardForLevel(newLevel);
        if (defaultReward) {
          if (defaultReward.type === 'talentPoint') newTalentPoints += defaultReward.amount;
          else if (defaultReward.type === 'coins') {
            newCoins += defaultReward.amount;
            newState = processTransaction(newState, 'coins', defaultReward.amount, `Level ${newLevel} Reward`);
          }
          
          newRewardHistory.unshift({
            id: Math.random().toString(36).substr(2, 9),
            name: `${defaultReward.amount} ${defaultReward.type}`,
            rarity: 'common',
            source: 'LevelUp',
            timestamp: getNow().toISOString(),
            type: defaultReward.type === 'coins' ? 'coins' : 'item',
            redeemed: true
          });
        }
      }
    }

    return { ...newState, xp: newXP, level: newLevel, talentPoints: newTalentPoints, coins: newCoins, rewardHistory: capRewardHistory(newRewardHistory) };
  };

  const processShards = (state: AppState, amount: number): AppState => {
    let newShards = Math.max(0, state.talentShards + amount);
    let newHistory = [...state.rewardHistory];
    return { ...state, talentShards: newShards, rewardHistory: capRewardHistory(newHistory) };
  };

  const applyQuestReward = (state: AppState, reward: any, questTitle: string, isAchievement: boolean): AppState => {
    let newState = { ...state };
    
    let itemRedeemed = false;

    // Apply rewards immediately
    if (reward.type === 'coins') {
      newState.coins = (newState.coins || 0) + reward.amount;
      newState = processTransaction(newState, 'coins', reward.amount, `Quest Reward: ${questTitle}`);
    } else if (reward.type === 'xp') {
      newState = processXP(newState, reward.amount);
    } else if (reward.type === 'talentPoint') {
      newState.talentPoints = (newState.talentPoints || 0) + reward.amount;
    } else if (reward.type === 'item') {
      if (reward.itemName === 'Talent Shard') {
        newState = processShards(newState, reward.amount);
        itemRedeemed = true;
      } else if (reward.itemName === 'Death Defying Gold Medal') {
        newState.deathDefyingMedals = (newState.deathDefyingMedals || 0) + reward.amount;
        itemRedeemed = true;
      } else if (reward.itemType === 'double_xp') {
        newState.doubleXpCards = (newState.doubleXpCards || 0) + reward.amount;
        itemRedeemed = true;
      } else if (reward.itemType === 'double_coin') {
        newState.doubleGoldCards = (newState.doubleGoldCards || 0) + reward.amount;
        itemRedeemed = true;
      }
    }

    // Create RewardHistoryItem
    const newItem: RewardHistoryItem = {
      id: Math.random().toString(36).substr(2, 9),
      name: reward.type === 'text' ? (reward.rewardText || 'Quest Reward') : 
            reward.type === 'talentPoint' ? `+${reward.amount} Talent Scrolls` :
            reward.type === 'coins' ? `+${reward.amount} Gold Coins` :
            reward.type === 'xp' ? `+${reward.amount} Experience` :
            (reward.itemName || 'Item'),
      rarity: isAchievement ? 'epic' : 'rare',
      source: 'Explore',
      timestamp: getNow().toISOString(),
      type: reward.type === 'text' ? 'text' : (reward.type === 'coins' ? 'coins' : (reward.type === 'xp' ? 'xp' : 'item')),
      amount: reward.amount,
      redeemed: reward.type === 'item' ? itemRedeemed : (reward.type !== 'text')
    };

    newState.rewardHistory = [newItem, ...newState.rewardHistory];
    
    return newState;
  };

  const combineShards = useCallback(() => {
    setState(prev => {
      let state = { ...prev };
      let newShards = state.talentShards;
      let newTalentPoints = state.talentPoints;
      let newHistory = [...state.rewardHistory];

      if (newShards >= 3) {
        newShards -= 3;
        newTalentPoints += 1;
        
        newHistory = [{
          id: Math.random().toString(36).substr(2, 9),
          name: 'Combined 3 Shards',
          type: 'item',
          itemType: 'talent_shard',
          rarity: 'epic',
          source: 'System',
          amount: -3,
          timestamp: getNow().toISOString(),
          redeemed: true,
          note: 'Combine into 1 Talent Scroll'
        }, {
          id: Math.random().toString(36).substr(2, 9),
          name: 'Forged Talent Scroll',
          type: 'item',
          itemType: 'talentPoint',
          rarity: 'epic',
          source: 'System',
          amount: 1,
          timestamp: getNow().toISOString(),
          redeemed: true,
          note: 'From shards'
        }, ...newHistory];
      }

      return { ...state, talentShards: newShards, talentPoints: newTalentPoints, rewardHistory: capRewardHistory(newHistory) };
    });
  }, []);

  const addXP = useCallback((amount: number) => {
    setState(prev => processXP(prev, amount));
  }, []);

useCallback((amount: number) => {
    setState(prev => processShards(prev, amount));
  }, []);;
  const addCoins = useCallback((amount: number, reason: string = 'Added Coins') => {
    setState(prev => {
      const newState = processTransaction(prev, 'coins', amount, reason);
      return { ...newState, coins: newState.coins + amount };
    });
  }, []);

  const setActivePool = useCallback((type: 'gacha' | 'ichiban', poolId: string) => {
    setState(prev => {
      if (type === 'gacha') return { ...prev, activeGachaPoolId: poolId };
      return { ...prev, activeIchibanPoolId: poolId };
    });
  }, []);

  const addRewardToHistory = useCallback((reward: Omit<RewardHistoryItem, 'id' | 'timestamp' | 'redeemed'>, linkToSessionId?: string) => {
    setState(prev => {
      const newItem: RewardHistoryItem = {
        ...reward,
        id: Math.random().toString(36).substr(2, 9),
        timestamp: getNow().toISOString(),
        redeemed: reward.type !== 'item' && reward.type !== 'text'
      };

      let newState = { ...prev, rewardHistory: capRewardHistory([newItem, ...prev.rewardHistory]) };

      if (linkToSessionId) {
        const session = prev.history.find(s => s.id === linkToSessionId);
        if (session) {
          newItem.sessionGoal = session.focusDuration;
          newItem.sessionDuration = session.duration;
        }
        newState.history = newState.history.map(s => 
          s.id === linkToSessionId ? { ...s, rewardName: reward.name } : s
        );
      }

      // Special handling for immediate value rewards
      if (reward.type === 'coins') {
        newState.coins += reward.amount || 0;
        newState = processTransaction(newState, 'coins', reward.amount || 0, reward.note || 'Toggle Reward Redeemed');
      } else if (reward.type === 'xp') {
        newState = processXP(newState, reward.amount || 0, reward.note || 'Added XP');
      } else if (reward.type === 'item') {
        if (reward.itemType === 'talent_shard') {
          newState = processShards(newState, reward.amount || 1);
          newItem.redeemed = true;
        } else if (reward.itemType === 'death_defying_medal') {
          newState.deathDefyingMedals += reward.amount || 1;
          newItem.redeemed = true;
        } else if (reward.itemType === 'double_xp') {
          newState.doubleXpCards = (newState.doubleXpCards || 0) + (reward.amount || 1);
          newItem.redeemed = true;
        } else if (reward.itemType === 'double_coin') {
          newState.doubleGoldCards = (newState.doubleGoldCards || 0) + (reward.amount || 1);
          newItem.redeemed = true;
        }
      }

      return newState;
    });
  }, [getNow]);

  const finalizeMajorDungeon = useCallback((id: string) => {
    const major = majorDungeons.find(m => m.id === id);
    if (!major || major.isFinalized) return;
    
    // Check if it should be completed immediately
    const subs = dungeons.filter(d => d.parentId === id);
    const allCompleted = subs.length > 0 && subs.every(d => d.status === 'completed');

    setMajorDungeons(prevMajors => {
      const updatedMajors = prevMajors.map(m => m.id === id ? { ...m, isFinalized: true } : m);
      if (allCompleted) {
        return updatedMajors.map(m => m.id === id ? { ...m, status: 'completed', completedAt: getNow().toISOString() } : m);
      }
      return updatedMajors;
    });

    if (allCompleted && major.rewards && major.status !== 'completed') {
      // Trigger side-effects outside of updater
      let addedTalentPoints = 0;
      major.rewards.forEach(reward => {
        if (reward.type === 'talentPoint') addedTalentPoints += (reward.amount || 0);
        
        addRewardToHistory({
          name: reward.type === 'text' ? (reward.rewardText || 'Dungeon Goal Reward') : 
                reward.type === 'talentPoint' ? `+${reward.amount} Talent Scrolls` :
                reward.type === 'coins' ? `+${reward.amount} Gold Coins` :
                reward.type === 'xp' ? `+${reward.amount} Experience` :
                (reward.itemName || 'Item'),
          rarity: 'rare',
          source: 'Explore',
          note: 'Dungeon Goal Reward',
          type: reward.type === 'text' ? 'text' : (reward.type === 'coins' ? 'coins' : (reward.type === 'xp' ? 'xp' : 'item')),
          amount: reward.amount,
          itemType: reward.itemType
        });
      });

      setState(s => ({
        ...s,
        talentPoints: s.talentPoints + addedTalentPoints,
        lastCompletionRewards: {
          dungeonName: major.name,
          type: 'dungeon',
          rewards: major.rewards || []
        }
      }));
    }
  }, [dungeons, majorDungeons, addRewardToHistory, getNow, setState]);

  const lastCompletedSessionRef = useRef<{ time: number; key: string } | null>(null);

  const completeSession = useCallback((dungeonId: string | null, duration: number, focusDuration?: number, restDuration?: number, customTimestamp?: number, distractions?: { internal: number; external: number; unavoidable: number }, assignedDateStr?: string, startTimeMs?: number, location?: string, note?: string) => {
    const absoluteNow = customTimestamp ? new Date(customTimestamp) : getNow();
    const isManualBackfill = Boolean(customTimestamp);

    // One run of the timer is one session, however many times it reports
    // finishing. See findSessionRecordedAround for why it reports more than
    // once and why the old fingerprint missed it.
    if (!customTimestamp) {
      const twin = findSessionRecordedAround(state.history, dungeonId, duration, focusDuration, absoluteNow.getTime());
      if (twin) {
        console.warn('[completeSession] This run is already recorded as session', twin.id, '- ignoring the repeat.');
        return null;
      }

      // Two calls can also arrive in the same tick, before either has been
      // committed, so the history above cannot see the first one yet.
      const sessionKey = `${dungeonId || 'free_study'}_${duration}_${focusDuration ?? ''}_${restDuration ?? ''}`;
      const nowMs = Date.now();
      if (lastCompletedSessionRef.current && lastCompletedSessionRef.current.key === sessionKey && (nowMs - lastCompletedSessionRef.current.time) < 2000) {
        console.warn('[completeSession] Duplicate live session completion detected and prevented within 2s cooldown window.');
        return null;
      }
      lastCompletedSessionRef.current = { time: nowMs, key: sessionKey };
    }

    let localTimeRecord = new Date(absoluteNow);
    if (state.timezone) {
      try {
        localTimeRecord = new Date(absoluteNow.toLocaleString('en-US', { timeZone: state.timezone }));
      } catch (e) {}
    }
    const todayStr = assignedDateStr || getSettlementDay(localTimeRecord, state.timeSettings);
    
    // Calculate rewards
    let baseXP = 100;
    let baseCoins = 0;
    
    if (state.devModeEnabled) {
      if (state.devXpMode === 'random') {
        const minXP = state.devMinXP ?? 50;
        const maxXP = state.devMaxXP ?? 150;
        baseXP = Math.floor(minXP + Math.random() * (maxXP - minXP + 1));
      } else {
        baseXP = state.devBaseXP ?? 100;
      }

      if (state.devCoinMode === 'fixed') {
        baseCoins = state.devBaseCoins ?? 10;
      } else {
        // Random mode: between min and max
        const min = state.devMinCoins ?? 5;
        const max = state.devMaxCoins ?? 15;
        baseCoins = Math.floor(min + Math.random() * (max - min + 1));
      }
    } else {
      baseCoins = Math.floor(Math.random() * 11) + 5;
    }

    // Apply talents
    if (state.activeTalents.includes('a1')) baseXP *= 1.1; // Mind Lubrication
    if (state.activeTalents.includes('b1')) baseCoins *= 1.15; // Alchemy
    
    // Critical Intuition
    let isCrit = false;
    const critChance = state.devModeEnabled ? (state.devCritChance ?? 0.05) : 0.05;
    const critMult = state.devModeEnabled ? (state.devCritMultiplier ?? 5) : 5;

    if (state.activeTalents.includes('c3') && Math.random() < critChance) {
      baseCoins *= critMult;
      isCrit = true;
    }

    // Apply Inventory Effects & active timer buffs (only for live timer completions, not manual backfills)
    if (!isManualBackfill) {
      (state.inventory || []).forEach(cardId => {
        const card = (state.rewardPool || []).find(c => c.id === cardId);
        if (card && card.type === 'item') {
          if (card.itemType === 'xp_bonus_percent') baseXP *= (1 + (card.amount || 0) / 100);
          if (card.itemType === 'coin_bonus_percent') baseCoins *= (1 + (card.amount || 0) / 100);
          if (card.itemType === 'double_xp') baseXP *= 2;
          if (card.itemType === 'double_coin') baseCoins *= 2;
        }
      });

      // Apply direct active buffs
      if (state.doubleXpActive) baseXP *= 2;
      if (state.doubleGoldActive) baseCoins *= 2;
    }

    const baseFocusOrDuration = focusDuration || duration;
    const sessionRest = restDuration !== undefined ? restDuration : 0;
    const sessionDurationVal = state.includeRestTimeInTasks 
      ? baseFocusOrDuration + sessionRest 
      : baseFocusOrDuration;
      
    const addedProgress = getAddedProgress(state.includeRestTimeInTasks, baseFocusOrDuration, sessionRest, state.standardSessionMinutes, state.standardRestMinutes);
    
    // Scale base rewards by the time blocks completed
    const progressMultiplier = Math.max(1, Math.floor(addedProgress));
    baseXP *= progressMultiplier;
    baseCoins *= progressMultiplier;

    const sessionDistractions = distractions ? {
      internal: Number(distractions.internal) || 0,
      external: Number(distractions.external) || 0,
      unavoidable: Number(distractions.unavoidable) || 0
    } : { internal: 0, external: 0, unavoidable: 0 };

    const endIso = absoluteNow.toISOString();
    const startIso =
      typeof startTimeMs === 'number' && Number.isFinite(startTimeMs)
        ? new Date(startTimeMs).toISOString()
        : inferSessionStartTime(endIso, focusDuration, duration);

    const taskBoundLocation = getEffectiveDungeonLocation(dungeonId, dungeons, majorDungeons);
    const resolvedLocation = isManualBackfill
      ? (location?.trim() || taskBoundLocation || undefined)
      : (state.activeWorkstationSession?.location?.trim() ||
        location?.trim() ||
        taskBoundLocation ||
        getEffectiveTimerLocation(state, taskBoundLocation, absoluteNow) ||
        undefined);

    const trimmedNote = note?.trim() || undefined;

    const session: StudySession = {
      id: Math.random().toString(36).substr(2, 9),
      dungeonId: dungeonId || 'free_study',
      duration,
      focusDuration,
      restDuration: sessionRest,
      distractions: sessionDistractions,
      timestamp: endIso,
      startTime: startIso,
      endTime: endIso,
      assignedDateStr: assignedDateStr || todayStr,
      coinsEarned: Math.ceil(baseCoins),
      xpEarned: Math.floor(baseXP),
      isCrit,
      note: trimmedNote,
      tags: getEffectiveDungeonTagIds(dungeonId || 'free_study', dungeons, majorDungeons),
      location: resolvedLocation
    };

    const currentTodayStr = getSettlementDay(getNow(), state.timeSettings);
    const sessionAssignedDate = assignedDateStr || todayStr;
    const isTodaySession = sessionAssignedDate === currentTodayStr;

    setState(prev => {
      const nextHistory = [...prev.history, session];
      const isNewDay = isTodaySession && prev.lastStudyDate !== todayStr;
      let nextStreak = isNewDay ? prev.streak + 1 : prev.streak;
      let nextLastStudyDate = isTodaySession ? todayStr : prev.lastStudyDate;

      if (isManualBackfill) {
        const recalc = recalculateStreakAndLastStudyDate(nextHistory, prev.timeSettings);
        nextStreak = recalc.streak;
        nextLastStudyDate = recalc.lastStudyDate;
      }
      
      // Update shop stock if applicable
      const newShopItems = prev.shopItems.map(item => {
        if (dungeonId && item.id === dungeonId && item.stock !== undefined && item.stock > 0) {
          return { ...item, stock: item.stock - 1 };
        }
        return item;
      });

      let newState = processTransaction({
        ...prev,
        history: nextHistory,
        lastStudyDate: nextLastStudyDate,
        streak: nextStreak,
        dailySessions: isTodaySession ? prev.dailySessions + addedProgress : prev.dailySessions,
        coins: prev.coins + Math.ceil(baseCoins),
        inventory: isManualBackfill ? prev.inventory : [], // Keep live timer inventory on backfill
        doubleXpActive: isManualBackfill ? prev.doubleXpActive : false,
        doubleGoldActive: isManualBackfill ? prev.doubleGoldActive : false,
        shopItems: newShopItems
      }, 'coins', Math.ceil(baseCoins), 'Study Session Reward');

      // Mirror optional note to that day's journal log
      if (trimmedNote) {
        const nameOf = (dId: string) => resolveDungeonName(dId, dungeons, majorDungeons);
        const day = session.assignedDateStr || todayStr;
        const key = keyForSession(session, nameOf);
        const logs: Record<string, DailyLog> = { ...(newState.dailyLogs || {}) };
        const currentReflection = logs[day]?.reflection || '';
        const nextReflection = upsertNoteLine(currentReflection, key, trimmedNote);
        if (nextReflection !== currentReflection) {
          logs[day] = {
            rating: 3,
            ...(logs[day] || {}),
            reflection: nextReflection,
          };
          newState.dailyLogs = logs;
        }
      }

      // Process Quests
      if (isManualBackfill && !isTodaySession) {
        newState = recalculateQuestProgressFromHistory(newState, getNow());
      } else if (newState.quests) {
        let questsUpdated = false;
        let newlyCompletedQuests = 0;
        const updatedQuests = newState.quests.map(q => {
          let currentQuest = q;
          if (q.type === 'daily_sessions' && newState.dailyProgressGoalConfig) {
             const day = getNow().getDay();
             const goal = newState.dailyProgressGoalConfig[day];
             if (goal !== undefined && goal !== q.target) {
                currentQuest = { ...q, target: goal };
                if (currentQuest.progress >= currentQuest.target) {
                  currentQuest.completed = true;
                } else {
                  currentQuest.completed = false;
                }
             }
          }

          if (currentQuest.completed) return currentQuest;

          // Check if quest is locked by talent
          if (currentQuest.talentRequired && !newState.activeTalents.includes(currentQuest.talentRequired)) {
            return currentQuest;
          }

          let newProgress = currentQuest.progress;
          if (currentQuest.type === 'daily_sessions') {
            if (isTodaySession) newProgress += addedProgress;
          } else if (currentQuest.type === 'weekly_sessions' || currentQuest.type === 'monthly_sessions' || currentQuest.type === 'total_sessions') {
            newProgress += addedProgress;
          } else if (currentQuest.type === 'consecutive_days') {
            newProgress = nextStreak;
          }

          if (newProgress !== currentQuest.progress) {
            questsUpdated = true;
            if (newProgress >= currentQuest.target) {
              newlyCompletedQuests += 1;
              return { ...currentQuest, progress: newProgress, completed: true };
            }
            return { ...currentQuest, progress: newProgress };
          }
          return currentQuest;
        });

        if (questsUpdated) {
          newState.quests = updatedQuests;
          if (newlyCompletedQuests > 0) {
            newState.unclaimedQuests = (newState.unclaimedQuests || 0) + newlyCompletedQuests;
            
            // Handle instant popup
            if (newState.questNotificationStyle === 'popup') {
              const completedQuests = updatedQuests.filter(q => q.completed && !q.claimed && prev.quests.find(oldQ => oldQ.id === q.id && !oldQ.completed));
              const questRewards: DungeonReward[] = completedQuests.flatMap(q => {
                const multiRewards = q.rewards || [q.reward];
                return multiRewards.map(r => ({
                  type: r.type as any,
                  amount: r.amount,
                  itemName: r.itemName,
                  rewardText: r.rewardText
                }));
              });

              if (questRewards.length > 0) {
                newState.lastCompletionRewards = {
                  dungeonName: newlyCompletedQuests === 1 ? completedQuests[0].title : `${newlyCompletedQuests} OBJECTIVES COMPLETED`,
                  type: completedQuests.some(q => q.isAchievement) ? 'achievement' : 'quest',
                  rewards: questRewards
                };
                
                // Auto-claim and apply rewards
                completedQuests.forEach(q => {
                  const multiRewards = q.rewards || [q.reward];
                  
                  // Record in Quest History
                  newState.questHistory = [{
                    id: Math.random().toString(36).substr(2, 9),
                    questId: q.id,
                    title: q.title,
                    type: q.type,
                    timestamp: getNow().toISOString(),
                    rewards: multiRewards,
                    isAchievement: q.isAchievement,
                    talentRequired: q.talentRequired
                  }, ...newState.questHistory];

                  multiRewards.forEach(r => {
                    newState = applyQuestReward(newState, r, q.title, q.isAchievement || false);
                  });
                });

                newState.quests = newState.quests.map(q => {
                  if (completedQuests.find(cq => cq.id === q.id)) {
                    return { ...q, claimed: true };
                  }
                  return q;
                });
                newState.unclaimedQuests = Math.max(0, newState.unclaimedQuests - newlyCompletedQuests);
              }
            }
          }
        }
      }

      return processXP(newState, Math.floor(baseXP));
    });

    if (dungeonId) {
      let justCompletedDungeon: any = null;
      let justCompletedMajorDungeon: any = null;
      const resetHour = getRoutineResetHour(state.timeSettings);

      const nextDungeons = dungeons.map(d => {
        if (d.id === dungeonId) {
          const routineSchedule = getEffectiveRoutineSchedule(d, dungeons, majorDungeons);
          if (routineSchedule && !isInCurrentRoutinePeriod(routineSchedule, endIso, resetHour)) {
            return d;
          }
          const actualDuration = sessionDurationVal;
          const newTotalFocusTime = (d.totalFocusTime || 0) + actualDuration;

          const timePerRoom = getSessionUnitMinutes({
            standardSessionMinutes: state.standardSessionMinutes,
            standardRestMinutes: state.standardRestMinutes,
            includeRestTimeInTasks: state.includeRestTimeInTasks
          });
          const targetMinutes = getDungeonTargetMinutes(d, timePerRoom);

          if (!d.isOpenEnded && targetMinutes > 0 && newTotalFocusTime >= targetMinutes && d.status !== 'completed') {
            const updatedDungeon = { 
              ...d, 
              totalFocusTime: newTotalFocusTime, 
              status: 'completed' as const, 
              completedAt: getNow().toISOString() 
            };
            justCompletedDungeon = updatedDungeon;
            return updatedDungeon;
          }
          return { ...d, totalFocusTime: newTotalFocusTime };
        }
        return d;
      });

      if (justCompletedDungeon) {
        const d = justCompletedDungeon;
        
        // Dungeon completed rewards
        const allRewards: DungeonReward[] = [];
        if (d.rewardXP > 0) allRewards.push({ type: 'xp', amount: d.rewardXP });
        if (d.rewardCoins > 0) allRewards.push({ type: 'coins', amount: d.rewardCoins });
        if (d.rewards) allRewards.push(...d.rewards);

        let addedTalentPoints = 0;
        
        // Process rewards outside setState
        allRewards.forEach((reward: DungeonReward) => {
          if (reward.type === 'talentPoint') addedTalentPoints += (reward.amount || 0);
          
          addRewardToHistory({
            name: reward.type === 'text' ? (reward.rewardText || 'Dungeon Reward') : 
                  reward.type === 'talentPoint' ? `+${reward.amount} Talent Scrolls` :
                  reward.type === 'coins' ? `+${reward.amount} Gold Coins` :
                  reward.type === 'xp' ? `+${reward.amount} Experience` :
                  (reward.itemName || 'Item'),
            rarity: 'common',
            source: 'Explore',
            note: 'Dungeon Reward',
            type: reward.type === 'text' ? 'text' : (reward.type === 'coins' ? 'coins' : (reward.type === 'xp' ? 'xp' : 'item')),
            amount: reward.amount,
            itemType: reward.itemType
          });
        });

        setState(s => ({
          ...s,
          talentPoints: s.talentPoints + addedTalentPoints,
          todayTodos: (s.todayTodos || []).map(todo => 
            todo.dungeonId === d.id ? { ...todo, completed: true } : todo
          ),
          lastCompletionRewards: {
            dungeonName: d.name,
            type: 'dungeon',
            rewards: allRewards
          }
        }));

        // Check for Major Dungeon completion
        if (d.parentId) {
          const major = majorDungeons.find(m => m.id === d.parentId);
          const otherSubs = nextDungeons.filter(sd => sd.parentId === d.parentId && sd.id !== d.id);
          const allOtherCompleted = otherSubs.every(sd => sd.status === 'completed');
          
          if (allOtherCompleted && major?.isFinalized && major.status !== 'completed') {
            justCompletedMajorDungeon = major;
          }
          
          if (justCompletedMajorDungeon) {
             const nextMajors = majorDungeons.map(m => m.id === d.parentId ? { ...m, status: 'completed' as const, completedAt: getNow().toISOString() } : m);
             setMajorDungeons(nextMajors);
             
             let majorAddedTalentPoints = 0;
             if (justCompletedMajorDungeon.rewards) {
               justCompletedMajorDungeon.rewards.forEach((reward: DungeonReward) => {
                 if (reward.type === 'talentPoint') majorAddedTalentPoints += (reward.amount || 0);
                 
                 addRewardToHistory({
                   name: reward.type === 'text' ? (reward.rewardText || 'Dungeon Goal Reward') : 
                         reward.type === 'talentPoint' ? `+${reward.amount} Talent Scrolls` :
                         reward.type === 'coins' ? `+${reward.amount} Gold Coins` :
                         reward.type === 'xp' ? `+${reward.amount} Experience` :
                         (reward.itemName || 'Item'),
                   rarity: 'rare',
                   source: 'Explore',
                   note: 'Dungeon Goal Reward',
                   type: reward.type === 'text' ? 'text' : (reward.type === 'coins' ? 'coins' : (reward.type === 'xp' ? 'xp' : 'item')),
                   amount: reward.amount,
                   itemType: reward.itemType
                 });
               });

               setState(s => ({
                 ...s,
                 talentPoints: s.talentPoints + majorAddedTalentPoints,
                 lastCompletionRewards: {
                   dungeonName: justCompletedMajorDungeon.name,
                   type: 'dungeon',
                   rewards: justCompletedMajorDungeon.rewards || []
                 }
               }));
             }
          }
        }
      }
      setDungeons(nextDungeons);
    }

    // Broadcast focus session to Guild Team. The guild is behind a session, so
    // there is nothing to report while signed out.
    if (state.teamId && state.account?.token) {
      const finalDuration = Math.max(1, Math.round(sessionDurationVal));

      const updatedHistory = [session, ...(state.history || [])];
      const targetType = state.lastTeamData?.team?.config?.targetType || 'total_time';
      const resetTime = state.lastTeamData?.team?.config?.resetTime || '00:00';
      const totalFocus = calculateUserTotalFocus(updatedHistory, state.includeRestTimeInTasks);
      const cycleFocus = calculateUserCycleFocus(updatedHistory, targetType, resetTime, state.includeRestTimeInTasks);
      const cycleKey = getCycleKey(targetType, resetTime);

      fetch('/api/teams?action=event', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(state.account?.token ? { Authorization: `Bearer ${state.account.token}` } : {}),
          'x-user-name': encodeURIComponent(state.userName || 'Scholar'),
          'x-user-avatar': state.userAvatar || 'User',
          'x-user-level': String(state.level || 1),
          'x-user-unique-id': state.userUniqueId || '',
          'x-user-total-focus': String(totalFocus),
          'x-user-cycle-focus': String(cycleFocus),
          'x-user-cycle-key': cycleKey,
          'x-user-target-type': targetType
        },
        body: JSON.stringify({
          teamId: state.teamId,
          type: 'focus',
          duration: finalDuration,
          totalFocusTime: totalFocus,
          cycleFocusTime: cycleFocus,
          cycleKey,
          targetType,
          userName: state.userName || 'Scholar',
          userUniqueId: state.userUniqueId,
          content: `${state.userName || 'Scholar'} just finished a ${finalDuration}m focus session.`
        })
      }).catch(console.error);
    }

    return session;
  }, [
    dungeons, majorDungeons, setState, addXP, addCoins, getNow,
    state.history, state.activeTalents, state.dailySessions, state.streak, state.inventory, state.rewardPool,
    state.devModeEnabled, state.devBaseXP, state.devXpMode, state.devMinXP, state.devMaxXP, 
    state.devCoinMode, state.devBaseCoins, state.devMinCoins, state.devMaxCoins,
    state.devCritChance, state.devCritMultiplier, state.timezone, state.timeSettings,
    state.teamId, state.secretCode, state.userName, state.userAvatar, state.level,
    state.includeRestTimeInTasks, state.standardSessionMinutes, state.standardRestMinutes,
    state.doubleXpActive, state.doubleGoldActive, state.userUniqueId,
    state.activeWorkstationSession, state.lastSessionLocation, state.workstationLocations
  ]);

  const forceCompleteSubDungeon = useCallback((dungeonId: string) => {
    const dungeonIndex = dungeons.findIndex(d => d.id === dungeonId);
    if (dungeonIndex === -1) return;
    const d = dungeons[dungeonIndex];
    if (d.status === 'completed') return;

    let justCompletedMajorDungeon: any = null;
    const nextDungeons = [...dungeons];
    nextDungeons[dungeonIndex] = { ...d, status: 'completed' as const, completedAt: getNow().toISOString() };

    const allRewards: DungeonReward[] = [];
    if (d.rewardXP > 0) allRewards.push({ type: 'xp', amount: d.rewardXP });
    if (d.rewardCoins > 0) allRewards.push({ type: 'coins', amount: d.rewardCoins });
    if (d.rewards) allRewards.push(...d.rewards);

    let addedTalentPoints = 0;
    allRewards.forEach(reward => {
      if (reward.type === 'talentPoint') addedTalentPoints += (reward.amount || 0);
      
      addRewardToHistory({
        name: reward.type === 'text' ? (reward.rewardText || 'Dungeon Reward') : 
              reward.type === 'talentPoint' ? `+${reward.amount} Talent Scrolls` :
              reward.type === 'coins' ? `+${reward.amount} Gold Coins` :
              reward.type === 'xp' ? `+${reward.amount} Experience` :
              (reward.itemName || 'Item'),
        rarity: 'common',
        source: 'Explore',
        note: 'Dungeon Reward',
        type: reward.type === 'text' ? 'text' : (reward.type === 'coins' ? 'coins' : (reward.type === 'xp' ? 'xp' : 'item')),
        amount: reward.amount,
        itemType: reward.itemType
      });
    });

    setState(s => ({
      ...s,
      talentPoints: s.talentPoints + addedTalentPoints,
      todayTodos: (s.todayTodos || []).map(todo => 
        todo.dungeonId === d.id ? { ...todo, completed: true } : todo
      ),
      lastCompletionRewards: {
        dungeonName: d.name,
        type: 'dungeon',
        rewards: allRewards
      }
    }));

    if (d.parentId) {
      const major = majorDungeons.find(m => m.id === d.parentId);
      const otherSubs = nextDungeons.filter(sd => sd.parentId === d.parentId && sd.id !== d.id);
      const allOtherCompleted = otherSubs.every(sd => sd.status === 'completed');
      
      if (allOtherCompleted && major?.isFinalized && major.status !== 'completed') {
        justCompletedMajorDungeon = major;
      }
      
      if (justCompletedMajorDungeon) {
        setMajorDungeons(majorDungeons.map(m => m.id === d.parentId ? { ...m, status: 'completed' as const, completedAt: getNow().toISOString() } : m));
        
        let majorAddedTalentPoints = 0;
        if (major.rewards) {
          major.rewards.forEach((reward: DungeonReward) => {
            if (reward.type === 'talentPoint') majorAddedTalentPoints += (reward.amount || 0);
            
            addRewardToHistory({
              name: reward.type === 'text' ? (reward.rewardText || 'Major Reward') : 
                    reward.type === 'talentPoint' ? `+${reward.amount} Talent Scrolls` :
                    reward.type === 'coins' ? `+${reward.amount} Gold Coins` :
                    reward.type === 'xp' ? `+${reward.amount} Experience` :
                    (reward.itemName || 'Item'),
              rarity: 'rare',
              source: 'Explore',
              note: 'Major Reward',
              type: reward.type === 'text' ? 'text' : (reward.type === 'coins' ? 'coins' : (reward.type === 'xp' ? 'xp' : 'item')),
              amount: reward.amount,
              itemType: reward.itemType
            });
          });

          setState(s => ({
            ...s,
            talentPoints: s.talentPoints + majorAddedTalentPoints,
            lastCompletionRewards: {
              dungeonName: major.name,
              type: 'dungeon',
              rewards: major.rewards || []
            }
          }));
        }
      }
    }

    setDungeons(nextDungeons);
  }, [dungeons, majorDungeons, setState, addRewardToHistory, getNow]);

  const drawGacha = useCallback((poolId: string, amount: number = 1) => {
    const pool = state.gachaPools.find((p) => p.id === poolId);
    if (!pool) return [];

    const computed = computeGachaPull(pool, amount, state.coins);
    if (!computed || computed.results.length === 0) return [];

    setState((prev) => {
      const withTx = processTransaction(
        prev,
        'coins',
        -computed.spent,
        `Gacha Roll (${amount}x)`
      );
      return {
        ...withTx,
        coins: prev.coins - computed.spent,
        gachaPools: prev.gachaPools.map((p) => (p.id === poolId ? computed.newPool : p)),
      };
    });

    // Results are known before the state write, so history no longer depends on
    // the updater having run.
    computed.results.forEach((res) => {
      addRewardToHistory({
        name: res.item,
        rarity: res.rarity as any,
        color: res.color,
        source: 'Gacha',
        type: 'text',
      });
    });

    return computed.results;
  }, [state.gachaPools, state.coins, addRewardToHistory]);

  const resetIchibanPool = useCallback((poolId: string) => {
    setState(prev => ({
      ...prev,
      gachaPools: prev.gachaPools.map(p => {
        if (p.id === poolId && p.type === 'ichiban') {
          return {
            ...p,
            items: p.items.map(i => ({ 
              ...i, 
              count: i.initialCount !== undefined ? i.initialCount : i.count 
            }))
          };
        }
        return p;
      })
    }));
  }, []);

  const unlockTalent = useCallback((talentId: string) => {
    const talent = TALENTS.find(t => t.id === talentId);
    if (!talent) return;

    setState(prev => {
      if (prev.talentPoints >= talent.cost && !prev.unlockedTalents.includes(talentId)) {
        const historyItem: RewardHistoryItem = {
          id: Math.random().toString(36).substr(2, 9),
          name: 'Talent Scroll',
          type: 'item',
          itemType: 'talentPoint',
          rarity: 'epic',
          source: 'System',
          timestamp: getNow().toISOString(),
          amount: -talent.cost,
          redeemed: true,
          note: `Unlocked Talent: ${talent.name}`
        };

        return {
          ...prev,
          talentPoints: prev.talentPoints - talent.cost,
          unlockedTalents: [...prev.unlockedTalents, talentId],
          activeTalents: [...prev.activeTalents, talentId],
          rewardHistory: capRewardHistory([historyItem, ...prev.rewardHistory])
        };
      }
      return prev;
    });
  }, []);

  const toggleTalent = useCallback((talentId: string) => {
    setState(prev => {
      if (!prev.unlockedTalents.includes(talentId)) return prev;
      
      const isActive = prev.activeTalents.includes(talentId);
      if (isActive) {
        return { ...prev, activeTalents: prev.activeTalents.filter(id => id !== talentId) };
      } else {
        // Check conflicts (if any)
        return { ...prev, activeTalents: [...prev.activeTalents, talentId] };
      }
    });
  }, []);

  const toggleRewardRedeemed = useCallback((rewardId: string) => {
    setState(prev => ({
      ...prev,
      rewardHistory: prev.rewardHistory.map(item => 
        item.id === rewardId ? { ...item, redeemed: !item.redeemed } : item
      )
    }));
  }, []);

  const consumeInventoryItem = useCallback((itemId: string) => {
    setState(prev => {
      let newState = { ...prev };
      let itemName = '';
      let itemType: 'double_xp' | 'double_coin' = 'double_xp';
      
      if (itemId === 'doubleXpCards' && (newState.doubleXpCards || 0) > 0) {
        if (newState.doubleXpActive) return prev; // Already active
        newState.doubleXpCards = (newState.doubleXpCards || 1) - 1;
        newState.doubleXpActive = true;
        itemName = 'Double XP Card';
        itemType = 'double_xp';
      } else if (itemId === 'doubleGoldCards' && (newState.doubleGoldCards || 0) > 0) {
        if (newState.doubleGoldActive) return prev; // Already active
        newState.doubleGoldCards = (newState.doubleGoldCards || 1) - 1;
        newState.doubleGoldActive = true;
        itemName = 'Double Gold Card';
        itemType = 'double_coin';
      } else {
        return prev;
      }

      // Add to history
      newState.rewardHistory = [{
        id: Math.random().toString(36).substr(2, 9),
        name: itemName,
        type: 'item',
        itemType,
        rarity: 'epic',
        source: 'Vault',
        timestamp: getNow().toISOString(),
        redeemed: true,
        amount: -1,
        note: 'Activated Buff'
      }, ...newState.rewardHistory];

      return newState;
    });
  }, []);

  const reorderMajorDungeon = useCallback((id: string, direction: 'up' | 'down' | 'top' | 'bottom') => {
    setMajorDungeons(prev => {
      const idx = prev.findIndex(m => m.id === id);
      if (idx < 0) return prev;
      if (direction === 'up' && idx > 0) {
        const newArr = [...prev];
        [newArr[idx - 1], newArr[idx]] = [newArr[idx], newArr[idx - 1]];
        return newArr;
      }
      if (direction === 'down' && idx < prev.length - 1) {
        const newArr = [...prev];
        [newArr[idx], newArr[idx + 1]] = [newArr[idx + 1], newArr[idx]];
        return newArr;
      }
      if (direction === 'top' && idx > 0) {
        const item = prev[idx];
        const rest = prev.filter((_, i) => i !== idx);
        return [item, ...rest];
      }
      if (direction === 'bottom' && idx < prev.length - 1) {
        const item = prev[idx];
        const rest = prev.filter((_, i) => i !== idx);
        return [...rest, item];
      }
      return prev;
    });
  }, []);

  const reorderSubDungeon = useCallback((id: string, direction: 'up' | 'down' | 'top' | 'bottom') => {
    setDungeons(prev => {
      const idx = prev.findIndex(d => d.id === id);
      if (idx < 0) return prev;
      const parentId = prev[idx].parentId;
      
      // Get all siblings
      const siblings = prev.filter(d => d.parentId === parentId);
      const siblingIdx = siblings.findIndex(d => d.id === id);
      
      if (direction === 'up' && siblingIdx > 0) {
        const targetId = siblings[siblingIdx - 1].id;
        const targetGlobalIdx = prev.findIndex(d => d.id === targetId);
        const newArr = [...prev];
        [newArr[targetGlobalIdx], newArr[idx]] = [newArr[idx], newArr[targetGlobalIdx]];
        return newArr;
      }
      if (direction === 'down' && siblingIdx < siblings.length - 1) {
        const targetId = siblings[siblingIdx + 1].id;
        const targetGlobalIdx = prev.findIndex(d => d.id === targetId);
        const newArr = [...prev];
        [newArr[idx], newArr[targetGlobalIdx]] = [newArr[targetGlobalIdx], newArr[idx]];
        return newArr;
      }
      if (direction === 'top' && siblingIdx > 0) {
        const reorderedSiblings = [siblings[siblingIdx], ...siblings.filter((_, i) => i !== siblingIdx)];
        let sibCursor = 0;
        return prev.map(d => d.parentId === parentId ? reorderedSiblings[sibCursor++] : d);
      }
      if (direction === 'bottom' && siblingIdx < siblings.length - 1) {
        const reorderedSiblings = [...siblings.filter((_, i) => i !== siblingIdx), siblings[siblingIdx]];
        let sibCursor = 0;
        return prev.map(d => d.parentId === parentId ? reorderedSiblings[sibCursor++] : d);
      }
      return prev;
    });
  }, []);

  const updateQuests = useCallback((quests: Quest[]) => {
    setState(prev => ({ ...prev, quests }));
  }, []);

  /**
   * Editing a session keeps three ledgers in step: the session itself, the
   * dungeon counters it feeds, and the journal bullet that mirrors its note.
   *
   * The dungeon half is computed here, in the handler, and handed to setDungeons
   * as absolute targets. It used to be a delta applied from inside the state
   * updater below, and React runs an updater twice under StrictMode — so the
   * delta landed twice: shortening one session took two blocks off its dungeon,
   * and redating a routine session out of today emptied the counter instead of
   * stepping it back by one. An absolute target is idempotent, so a second run
   * changes nothing.
   */
  const updateSession = useCallback((sessionId: string, updates: Partial<StudySession>) => {
    const session = state.history.find(s => s.id === sessionId);
    if (!session) return;

    const normalizedUpdates: Partial<StudySession> = { ...updates };
    if (normalizedUpdates.endTime !== undefined && normalizedUpdates.timestamp === undefined) {
      normalizedUpdates.timestamp = normalizedUpdates.endTime;
    } else if (normalizedUpdates.timestamp !== undefined && normalizedUpdates.endTime === undefined) {
      normalizedUpdates.endTime = normalizedUpdates.timestamp;
      if (normalizedUpdates.startTime === undefined) {
        const oldEndMs = new Date(getSessionEndTime(session)).getTime();
        const newEndMs = new Date(normalizedUpdates.timestamp).getTime();
        const oldStartMs = session.startTime ? new Date(session.startTime).getTime() : NaN;
        if (Number.isFinite(oldEndMs) && Number.isFinite(newEndMs) && Number.isFinite(oldStartMs)) {
          normalizedUpdates.startTime = new Date(oldStartMs + (newEndMs - oldEndMs)).toISOString();
        } else {
          normalizedUpdates.startTime = inferSessionStartTime(
            normalizedUpdates.timestamp,
            normalizedUpdates.focusDuration ?? session.focusDuration,
            normalizedUpdates.duration ?? session.duration
          );
        }
      }
    }

    const updatedSession: StudySession = { ...session, ...normalizedUpdates };

    /**
     * Every day-based view — the routine tracker, the heatmap, the journal —
     * reads a session's day from `assignedDateStr`, which completeSession pins
     * when the session is finished. Redating a session therefore used to move
     * nothing: the routine grid kept its check mark on the old day while the
     * session claimed a new one. Re-pin it when the edit crosses a day
     * boundary, and only then — a session deliberately assigned to yesterday
     * and worked on today must survive a change of its hour.
     */
    const oldEndTime = getSessionEndTime(session);
    const newEndTime = getSessionEndTime(updatedSession);
    const oldSessionDay = getSettlementDay(new Date(oldEndTime), state.timeSettings);
    const newSessionDay = getSettlementDay(new Date(newEndTime), state.timeSettings);
    if ((normalizedUpdates.endTime !== undefined || normalizedUpdates.timestamp !== undefined) && oldSessionDay !== newSessionDay) {
      updatedSession.assignedDateStr = newSessionDay;
    }

    const getProgress = (sess: StudySession) =>
      getAddedProgress(state.includeRestTimeInTasks, sess.focusDuration || sess.duration, sess.restDuration, state.standardSessionMinutes, state.standardRestMinutes);
    const getActualDuration = (sess: StudySession) =>
      getSessionEffectiveMinutes(sess, !!state.includeRestTimeInTasks);

    const oldProgress = getProgress(session);
    const newProgress = getProgress(updatedSession);
    const progressDiff = newProgress - oldProgress;
    const oldDuration = getActualDuration(session);
    const newDuration = getActualDuration(updatedSession);

    const now = getNow();
    const todayStr = getSettlementDay(now, state.timeSettings);
    const resetHour = getRoutineResetHour(state.timeSettings);

    // Update dungeons
    if (session.dungeonId !== 'free_study' || updatedSession.dungeonId !== 'free_study') {
      const targets = new Map<string, Dungeon>();
      // Typing a note runs this on every keystroke, and most edits move no
      // counter at all — keep the array untouched unless a number really moved,
      // or the whole dungeon list is re-serialized per key.
      const commit = (next: Dungeon) => {
        const before = dungeons.find(x => x.id === next.id);
        if (!before) return;
        if ((before.totalFocusTime || 0) !== (next.totalFocusTime || 0)
          || before.status !== next.status) {
          targets.set(next.id, next);
        }
      };

      const timePerRoom = getSessionUnitMinutes({
        standardSessionMinutes: state.standardSessionMinutes,
        standardRestMinutes: state.standardRestMinutes,
        includeRestTimeInTasks: state.includeRestTimeInTasks
      });

      dungeons.forEach(d => {
        const routineSchedule = getEffectiveRoutineSchedule(d, dungeons, majorDungeons);
        const wasInPeriod = !routineSchedule || isInCurrentRoutinePeriod(routineSchedule, oldEndTime, resetHour);
        const nowInPeriod = !routineSchedule || isInCurrentRoutinePeriod(routineSchedule, newEndTime, resetHour);
        // A routine's counter covers one period and is zeroed at the boundary,
        // so only sessions inside the active period contribute to totalFocusTime.
        const deltaMinutes = (nowInPeriod ? newDuration : 0) - (wasInPeriod ? oldDuration : 0);
        const targetMinutes = getDungeonTargetMinutes(d, timePerRoom);

        if (session.dungeonId === updatedSession.dungeonId && d.id === session.dungeonId) {
          // Same dungeon, but progress or duration might have changed
          const newFocusTime = Math.max(0, (d.totalFocusTime || 0) + deltaMinutes);
          const isCompleted = !d.isOpenEnded && targetMinutes > 0 && newFocusTime >= targetMinutes;

          // Edits to history only affect derived statistics (Total Time, Dungeon Progress).
          // Edits DO NOT re-issue or withdraw rewards (coins, items, levels) to prevent exploits or complex state rollbacks on minor edits.
          commit({ ...d, totalFocusTime: newFocusTime, status: isCompleted ? 'completed' : (d.status === 'completed' && !d.isOpenEnded && newFocusTime < targetMinutes ? 'active' : d.status), completedAt: isCompleted && d.status !== 'completed' ? now.toISOString() : d.completedAt });
        } else if (session.dungeonId !== updatedSession.dungeonId) {
          if (d.id === session.dungeonId) {
            const leaving = wasInPeriod ? oldDuration : 0;
            const newFocusTime = Math.max(0, (d.totalFocusTime || 0) - leaving);
            let newStatus = d.status;
            if (d.status === 'completed' && !d.isOpenEnded && newFocusTime < targetMinutes) {
              newStatus = 'active';
            }
            commit({ ...d, totalFocusTime: newFocusTime, status: newStatus });
          } else if (d.id === updatedSession.dungeonId) {
            const arriving = nowInPeriod ? newDuration : 0;
            const newFocusTime = (d.totalFocusTime || 0) + arriving;
            const isCompleted = !d.isOpenEnded && targetMinutes > 0 && newFocusTime >= targetMinutes;
            commit({ ...d, totalFocusTime: newFocusTime, status: isCompleted ? 'completed' : d.status, completedAt: isCompleted && d.status !== 'completed' ? now.toISOString() : d.completedAt });
          }
        }
      });

      if (targets.size > 0) {
        setDungeons(prevDungeons => prevDungeons.map(d => targets.get(d.id) || d));
      }
    }

    // Does this edit change the note? Decided here rather than inside the
    // updater below, because the timer's box is brought along afterwards — and
    // a side effect must never run inside an updater (StrictMode runs it twice).
    const noteChanged = 'note' in updates
      && (updates.note || '').trim() !== (session.note || '').trim();

    setState(prev => {
      const newHistory = prev.history.map(s => s.id === sessionId ? updatedSession : s);
      let newState = { ...prev, history: newHistory };

      // We explicitly DO NOT recalculate or reimburse coins/XP automatically here 
      // if it was manually driven by the duration edit, to prevent exploit loops.
      // E.g., user edits session to 500 minutes -> gets 1M coins -> sets it back.
      // Edits ONLY repair historical charts, streaks, and objective/dungeon tracking counters.

      if (updates.coinsEarned !== undefined && updates.coinsEarned !== session.coinsEarned) {
        // If the user manually edits the coin string in an advanced UI somewhere, allow it directly
        const diff = updates.coinsEarned - session.coinsEarned;
        newState = processTransaction(newState, 'coins', diff, `Edited Session: ${updatedSession.dungeonId}`);
        newState.coins = Math.max(0, newState.coins + diff);
      }

      if (updates.xpEarned !== undefined && updates.xpEarned !== session.xpEarned) {
        const diff = updates.xpEarned - session.xpEarned;
        newState = processTransaction(newState, 'xp', diff, `Edited Session: ${updatedSession.dungeonId}`);
        newState.xp = Math.max(0, newState.xp + diff);
      }

      // Handle dailySessions updates
      let dailySessionsDiff = 0;
      if (oldSessionDay === todayStr && newSessionDay === todayStr) {
        dailySessionsDiff = progressDiff;
      } else if (oldSessionDay === todayStr && newSessionDay !== todayStr) {
        dailySessionsDiff = -oldProgress;
      } else if (oldSessionDay !== todayStr && newSessionDay === todayStr) {
        dailySessionsDiff = newProgress;
      }

      if (dailySessionsDiff !== 0) {
         newState.dailySessions = Math.max(0, newState.dailySessions + dailySessionsDiff);
      }

      const { streak, lastStudyDate } = recalculateStreakAndLastStudyDate(newHistory, prev.timeSettings);
      newState.streak = streak;
      newState.lastStudyDate = lastStudyDate;

      newState = recalculateQuestProgressFromHistory(newState, now);

      /**
       * A session's note and its journal bullet are one piece of text. Edit
       * Session used to write only `session.note`, so the journal kept showing
       * the old wording and the edit looked like it had been lost. Whenever the
       * note, the start time, the length or the dungeon changes, the bullet is
       * moved along with it (see lib/sessionJournalSync.ts for the format).
       */
      const noteTouched = noteChanged;
      const lineKeyedBy = updatedSession.timestamp !== session.timestamp
        || updatedSession.startTime !== session.startTime
        || updatedSession.endTime !== session.endTime
        || updatedSession.focusDuration !== session.focusDuration
        || updatedSession.duration !== session.duration
        || updatedSession.dungeonId !== session.dungeonId;

      if (noteTouched || lineKeyedBy) {
        const nameOf = (dungeonId: string) => resolveDungeonName(dungeonId, dungeons, majorDungeons);
        const beforeKey = keyForSession(session, nameOf);
        const afterKey = keyForSession(updatedSession, nameOf);
        const beforeDay = oldSessionDay;
        const afterDay = newSessionDay;
        const lineMoved = beforeDay !== afterDay
          || beforeKey.timeStr !== afterKey.timeStr
          || beforeKey.durationMin !== afterKey.durationMin
          || beforeKey.dungeonName !== afterKey.dungeonName;

        const logs: Record<string, DailyLog> = { ...(newState.dailyLogs || {}) };

        if (lineMoved && logs[beforeDay]) {
          const oldReflection = logs[beforeDay].reflection || '';
          const stripped = removeNoteLine(oldReflection, beforeKey);
          if (stripped !== oldReflection) {
            logs[beforeDay] = { ...logs[beforeDay], reflection: stripped };
          }
        }

        const targetReflection = logs[afterDay]?.reflection || '';
        const nextReflection = upsertNoteLine(targetReflection, afterKey, updatedSession.note || '');
        if (nextReflection !== targetReflection) {
          logs[afterDay] = {
            rating: 3,
            ...(logs[afterDay] || {}),
            reflection: nextReflection,
          };
        }

        newState = { ...newState, dailyLogs: logs };
      }

      return newState;
    });

    if (noteChanged) mirrorNoteToTimerBox(sessionId, updatedSession.note);
  }, [state, dungeons, majorDungeons, setDungeons, getNow]);

  const deleteSession = useCallback((sessionId: string) => {
    /**
     * The dungeon side of the reversal is computed here, in the handler, and
     * handed to setDungeons as an absolute value. It used to run inside the
     * setState updater below, and React invokes an updater twice under
     * StrictMode — so deleting one session took two blocks off the counter and
     * reversed the dungeon completion twice in dev.
     */
    const session = state.history.find(s => s.id === sessionId);
    if (!session) return;

    let xpToReverse = session.xpEarned || 0;
    let coinsToReverse = session.coinsEarned || 0;
    let talentPointsToReverse = 0;
    let dungeonTarget: Dungeon | null = null;

    if (session.dungeonId !== 'free_study') {
      const dungeon = dungeons.find(d => d.id === session.dungeonId);
      if (dungeon) {
        const resetHour = getRoutineResetHour(state.timeSettings);
        const routineSchedule = getEffectiveRoutineSchedule(dungeon, dungeons, majorDungeons);
        const inCurrentPeriod = !routineSchedule || isInCurrentRoutinePeriod(routineSchedule, getSessionEndTime(session), resetHour);
        if (inCurrentPeriod) {
          const actualDuration = getSessionEffectiveMinutes(session, !!state.includeRestTimeInTasks);
          const newTotalFocusTime = Math.max(0, (dungeon.totalFocusTime || 0) - actualDuration);
          let newStatus = dungeon.status;

          const timePerRoom = getSessionUnitMinutes({
            standardSessionMinutes: state.standardSessionMinutes,
            standardRestMinutes: state.standardRestMinutes,
            includeRestTimeInTasks: state.includeRestTimeInTasks
          });
          const targetMinutes = getDungeonTargetMinutes(dungeon, timePerRoom);

          if (dungeon.status === 'completed' && !dungeon.isOpenEnded && newTotalFocusTime < targetMinutes) {
            newStatus = 'active';
            if (dungeon.rewardXP > 0) xpToReverse += dungeon.rewardXP;
            if (dungeon.rewardCoins > 0) coinsToReverse += dungeon.rewardCoins;
            (dungeon.rewards || []).forEach(r => {
              if (!r) return; // a blank row left behind by the dungeon editor
              if (r.type === 'xp') xpToReverse += (r.amount || 0);
              if (r.type === 'coins') coinsToReverse += (r.amount || 0);
              if (r.type === 'talentPoint') talentPointsToReverse += (r.amount || 0);
            });
          }

          dungeonTarget = { ...dungeon, totalFocusTime: newTotalFocusTime, status: newStatus };
        }
      }
    }

    if (dungeonTarget) {
      const target = dungeonTarget;
      setDungeons(prevDungeons => prevDungeons.map(d => (d.id === target.id ? target : d)));
    }

    setState(prev => {
      if (!prev.history.some(s => s.id === sessionId)) return prev;

      const newHistory = prev.history.filter(s => s.id !== sessionId);

      let newState = { ...prev, history: newHistory };

      if (coinsToReverse > 0) {
        newState = processTransaction(newState, 'coins', -coinsToReverse, `Deleted Session: ${session.dungeonId}`);
        newState.coins = Math.max(0, newState.coins - coinsToReverse);
      }
      
      if (xpToReverse > 0) {
        newState = processTransaction(newState, 'xp', -xpToReverse, `Deleted Session: ${session.dungeonId}`);
        
        let newXP = newState.xp - xpToReverse;
        let newLevel = newState.level;
        let newTalentPoints = (newState.talentPoints || 0) - talentPointsToReverse;
        let newCoins = newState.coins;

        while (newXP < 0 && newLevel > 1) {
          newLevel--;
          newXP += getXPForLevel(newLevel);
          
          const customReward = newState.levelRewards?.find(r => r.level === newLevel + 1);
          if (customReward) {
            const subRewards = customReward.rewards && customReward.rewards.length > 0
              ? customReward.rewards
              : [{ type: customReward.type, amount: customReward.amount }];
            for (const reward of subRewards) {
              if (!reward) continue; // a blank row left behind by the level editor
              if (reward.type === 'talentPoint') newTalentPoints -= (reward.amount || 0);
              else if (reward.type === 'coins') {
                const coinDeduct = reward.amount || 0;
                newCoins = Math.max(0, newCoins - coinDeduct);
                newState = processTransaction(newState, 'coins', -coinDeduct, `Level ${newLevel + 1} Rollback`);
              }
            }
          } else {
            // Not every level pays a default reward: getDefaultRewardForLevel
            // returns null for all the levels that grant no talent scroll.
            // Reading `.type` off that null is what took the whole app down
            // when deleting a session rolled the level back —
            // "Cannot read properties of null (reading 'type')".
            const defaultReward = getDefaultRewardForLevel(newLevel + 1);
            if (defaultReward?.type === 'talentPoint') newTalentPoints -= defaultReward.amount;
            else if (defaultReward?.type === 'coins') {
               newCoins = Math.max(0, newCoins - defaultReward.amount);
               newState = processTransaction(newState, 'coins', -defaultReward.amount, `Level ${newLevel + 1} Rollback`);
            }
          }
        }
        
        newState.xp = Math.max(0, newXP);
        newState.level = newLevel;
        newState.talentPoints = Math.max(0, newTalentPoints);
        newState.coins = Math.max(0, newCoins);
      } else if (talentPointsToReverse > 0) {
        // Even if XP isn't reversed, talent points might be reversed from dungeon completion
        newState.talentPoints = Math.max(0, (newState.talentPoints || 0) - talentPointsToReverse);
      }

      // Check for pending chest for this session
      let pendingChests = newState.pendingRewardChest || [];
      const pendingChestIndex = pendingChests.findIndex(c => c.session.id === sessionId);
      if (pendingChestIndex !== -1) {
         pendingChests = [...pendingChests];
         pendingChests.splice(pendingChestIndex, 1);
         newState.pendingRewardChest = pendingChests;
      }

      const now = getNow();

      // Decrement dailySessions if the session was today
      const todayStr = getSettlementDay(now, prev.timeSettings);
      const sessionDay = getSettlementDay(new Date(getSessionEndTime(session)), prev.timeSettings);

      if (sessionDay === todayStr) {
        const addedProgress = getAddedProgress(prev.includeRestTimeInTasks, session.focusDuration || session.duration, session.restDuration, prev.standardSessionMinutes, prev.standardRestMinutes);
        newState.dailySessions = Math.max(0, newState.dailySessions - addedProgress);
      }

      const { streak, lastStudyDate } = recalculateStreakAndLastStudyDate(newHistory, prev.timeSettings);
      newState.streak = streak;
      newState.lastStudyDate = lastStudyDate;

      newState = recalculateQuestProgressFromHistory(newState, now);
      return newState;
    });
  }, [state, dungeons, majorDungeons, setDungeons, getNow]);

  const claimDailyTalentReward = useCallback((talentId: string) => {
    setState(prev => {
      // Check if already claimed
      if (prev.claimedDailyTalents?.includes(talentId)) return prev;

      // Check if requirement met
      // Same unit every progress bar uses: rest counts too when the setting says so.
      const minutes = prev.dailySessions * getSessionUnitMinutes(prev);
      
      let rewardXP = 0;
      let rewardCoins = 0;

      if (talentId === 'a2' && minutes >= 480) {
        rewardXP = 200;
      } else if (talentId === 'b2' && minutes >= 480) {
        rewardCoins = 50;
      } else if (talentId === 'a3' && minutes >= 240) {
        rewardXP = 20 * (prev.streak > 10 ? 10 : Math.max(prev.streak, 0));
        if (prev.streak >= 10) rewardXP += 1000;
      } else if (talentId === 'b3' && minutes >= 240) {
        rewardCoins = 10 * (prev.streak > 10 ? 10 : Math.max(prev.streak, 0));
        if (prev.streak >= 10) rewardCoins += 100;
      } else {
        return prev; // Conditions not met
      }

      let newState: AppState = { ...prev, claimedDailyTalents: [...(prev.claimedDailyTalents || []), talentId] };

      if (rewardXP > 0) {
        newState = processXP(newState, rewardXP, `Claimed Talent ${talentId.toUpperCase()}`);
      }

      if (rewardCoins > 0) {
        newState.coins = (newState.coins || 0) + rewardCoins;
        newState = processTransaction(newState, 'coins', rewardCoins, `Claimed Talent ${talentId.toUpperCase()}`);
      }

      return newState;
    });
  }, []);

  const claimQuestReward = useCallback((questId: string) => {
    setState(prev => {
      const quest = prev.quests.find(q => q.id === questId);
      if (!quest || !quest.completed || quest.claimed) return prev;

      const rewards = quest.rewards || [quest.reward];
      
      let newState = { 
        ...prev, 
        quests: prev.quests.map(q => q.id === questId ? { ...q, claimed: true } : q),
        unclaimedQuests: Math.max(0, (prev.unclaimedQuests || 0) - 1)
      };

      // Record in Quest History
      newState.questHistory = [{
        id: Math.random().toString(36).substr(2, 9),
        questId: quest.id,
        title: quest.title,
        type: quest.type,
        timestamp: getNow().toISOString(),
        rewards: quest.rewards || [quest.reward],
        isAchievement: quest.isAchievement,
        talentRequired: quest.talentRequired
      }, ...newState.questHistory];

      rewards.forEach(reward => {
        newState = applyQuestReward(newState, reward, quest.title, quest.isAchievement || false);
      });

      return newState;
    });
  }, []);

  const claimAllQuestRewards = useCallback(() => {
    setState(prev => {
      const unclaimed = prev.quests.filter(q => q.completed && !q.claimed);
      if (unclaimed.length === 0) return prev;

      let newState = { ...prev };
      const claimedItems: { title: string; rewards: import('../types').QuestReward[]; isAchievement: boolean }[] = [];

      // Process all unclaimed quests
      const updatedQuests = newState.quests.map(q => {
        if (q.completed && !q.claimed) {
          const rewards = q.rewards || [q.reward];
          claimedItems.push({ title: q.title, rewards, isAchievement: q.isAchievement });
          return { ...q, claimed: true };
        }
        return q;
      });

      newState.quests = updatedQuests;
      newState.unclaimedQuests = 0;

      unclaimed.forEach(quest => {
        const rewards = quest.rewards || [quest.reward];
        
        // Record in Quest History
        newState.questHistory = [{
          id: Math.random().toString(36).substr(2, 9),
          questId: quest.id,
          title: quest.title,
          type: quest.type,
          timestamp: getNow().toISOString(),
          rewards: quest.rewards || [quest.reward],
          isAchievement: quest.isAchievement,
          talentRequired: quest.talentRequired
        }, ...newState.questHistory];

        rewards.forEach(reward => {
          newState = applyQuestReward(newState, reward, quest.title, quest.isAchievement || false);
        });
      });

      newState.bulkClaimResult = {
        items: claimedItems,
        timestamp: getNow().toISOString()
      };

      return newState;
    });
  }, []);

  const saveDailyLog = useCallback((date: string, rating: number, reflection: string, mood?: string, title?: string) => {
    /**
     * Journal → sessions. The bullets in the reflection are the editable copy
     * of each session's note, so whatever the user typed there is read back into
     * the matching sessions here. This is what makes editing the note in the
     * journal equivalent to editing it in Edit Session.
     *
     * Done before setState, not inside it: the timer's note box has to follow
     * the same sessions, and a side effect inside an updater runs twice under
     * StrictMode.
     */
    const daySessions = state.history.filter(
      s => {
        const endIso = getSessionEndTime(s);
        return endIso && getSettlementDay(new Date(endIso), state.timeSettings) === date;
      }
    );
    const reconciled = reconcileDayNotes(
      daySessions,
      reflection,
      (dungeonId) => resolveDungeonName(dungeonId, dungeons, majorDungeons)
    );
    const noteById = new Map(reconciled?.map(s => [s.id, s.note]) || []);
    if (reconciled) reconciled.forEach(s => mirrorNoteToTimerBox(s.id, s.note));

    setState(prev => {
      const existing = prev.dailyLogs?.[date] || {};

      return {
        ...prev,
        ...(noteById.size > 0
          ? { history: prev.history.map(s => (noteById.has(s.id) ? { ...s, note: noteById.get(s.id) } : s)) }
          : {}),
        dailyLogs: {
          ...(prev.dailyLogs || {}),
          [date]: { 
            ...existing, // Preserve existing fields like sleep data
            rating, 
            reflection,
            ...(mood !== undefined ? { mood } : {}),
            ...(title !== undefined ? { title } : {})
          }
        }
      };
    });
  }, [state.history, state.timeSettings, dungeons, majorDungeons]);

  const resetLootPool = useCallback(() => {
    setState(prev => ({
      ...prev,
      rewardPool: INITIAL_REWARD_POOL
    }));
  }, []);

  const purchaseShopItem = useCallback((itemId: string) => {
    setState(prev => {
      const item = prev.shopItems.find(i => i.id === itemId);
      if (!item || prev.coins < item.price) return prev;
      if (item.stock !== undefined && item.stock === 0) return prev;

      const newShopItems = prev.shopItems.map(i => {
        if (i.id === itemId && i.stock !== undefined && i.stock > 0) {
          return { ...i, stock: i.stock - 1 };
        }
        return i;
      });

      const newItem: RewardHistoryItem = {
        id: Math.random().toString(36).substring(2, 11),
        name: item.name,
        rarity: 'rare',
        source: 'Shop',
        timestamp: getNow().toISOString(),
        type: 'text',
        redeemed: false
      };

      const newState = processTransaction(prev, 'coins', -item.price, `Bought item: ${item.name}`);

      return {
        ...newState,
        coins: prev.coins - item.price,
        shopItems: newShopItems,
        rewardHistory: [newItem, ...prev.rewardHistory]
      };
    });
  }, []);

  const selectReward = useCallback((reward: RewardCard, sessionId: string) => {
    useTimerStore.getState().setActiveRewardSession(null);
    addRewardToHistory({
      name: reward.name,
      rarity: reward.rarity,
      source: 'Explore',
      type: reward.type,
      amount: reward.amount,
      itemType: reward.itemType
    }, sessionId);

    setState(prev => ({
      ...prev,
      rewardPool: (prev.rewardPool || []).map(card => 
        card.id === reward.id 
          ? { ...card, claimHistory: [...(card.claimHistory || []), getNow().toISOString()] }
          : card
      )
    }));
  }, [addRewardToHistory]);

  const [dungeonHistory, setDungeonHistory] = useState<{ dungeons: Dungeon[], majorDungeons: MajorDungeon[] }[]>([]);

  const saveDungeonHistory = useCallback(() => {
    setDungeonHistory(prev => {
      const newHistory = [...prev, { dungeons, majorDungeons }];
      if (newHistory.length > 20) newHistory.shift();
      return newHistory;
    });
  }, [dungeons, majorDungeons]);

  const repairStreak = useCallback((dateStr: string) => {
    setState(prev => {
      if (prev.deathDefyingMedals <= 0) return prev;
      
      const newPatchedDays = [...(prev.patchedDays || []), dateStr];
      const dates = new Set<string>();
      prev.history.forEach(session => {
        let sessionDate = new Date(getSessionEndTime(session));
        if (prev.timezone) {
          try {
            sessionDate = new Date(sessionDate.toLocaleString('en-US', { timeZone: prev.timezone }));
          } catch (e) {}
        }
        dates.add(getSettlementDay(sessionDate, prev.timeSettings));
      });
      newPatchedDays.forEach(d => dates.add(d));

      let localizedNow = getNow();
      if (prev.timezone) {
        try {
          localizedNow = new Date(localizedNow.toLocaleString('en-US', { timeZone: prev.timezone }));
        } catch (e) {}
      }
      
      const todayStr = getSettlementDay(localizedNow, prev.timeSettings);
      let currTarget = todayStr;
      let newStreak = 0;

      if (dates.has(currTarget)) {
        newStreak = 1;
        currTarget = format(subDays(parseISO(currTarget), 1), 'yyyy-MM-dd');
      } else {
        const yesterday = format(subDays(parseISO(currTarget), 1), 'yyyy-MM-dd');
        currTarget = yesterday;
      }

      while (dates.has(currTarget)) {
        newStreak++;
        currTarget = format(subDays(parseISO(currTarget), 1), 'yyyy-MM-dd');
      }

      let newLastStudyDate = prev.lastStudyDate;
      const yesterday = format(subDays(parseISO(todayStr), 1), 'yyyy-MM-dd');
      if (dates.has(todayStr)) newLastStudyDate = todayStr;
      else if (dates.has(yesterday)) newLastStudyDate = yesterday;

      const historyItem: RewardHistoryItem = {
        id: Math.random().toString(36).substr(2, 9),
        name: 'Death Defying Medal',
        type: 'item',
        itemType: 'death_defying_medal',
        rarity: 'epic',
        source: 'System',
        timestamp: getNow().toISOString(),
        amount: -1,
        redeemed: true,
        note: `Patched day: ${dateStr}`
      };

      return {
        ...prev,
        patchedDays: newPatchedDays,
        deathDefyingMedals: prev.deathDefyingMedals - 1,
        streak: newStreak,
        lastStudyDate: newLastStudyDate,
        rewardHistory: [historyItem, ...prev.rewardHistory]
      };
    });
  }, [getNow]);

  const undoDungeonDrag = useCallback(() => {
    setDungeonHistory(prev => {
      if (prev.length === 0) return prev;
      const lastState = prev[prev.length - 1];
      setDungeons(lastState.dungeons);
      setMajorDungeons(lastState.majorDungeons);
      return prev.slice(0, prev.length - 1);
    });
  }, []);

  const moveDungeonItem = useCallback((itemId: string, newParentId: string | null) => {
    let newSubAsMajor: MajorDungeon | null = null;
    
    const isSub = dungeons.find(d => d.id === itemId);
    
    if (newParentId === null) {
      if (isSub) {
        saveDungeonHistory();
        newSubAsMajor = {
          id: isSub.id,
          name: isSub.name,
          description: isSub.description || '',
          status: isSub.status,
          rewards: isSub.rewards,
          completedAt: isSub.completedAt,
          tags: isSub.tags,
        };
        setMajorDungeons([...majorDungeons.filter(m => m.id !== itemId), newSubAsMajor]);
        setDungeons(dungeons.filter(d => d.id !== itemId));
        return;
      }
      return;
    }

    if (isSub) {
      if (!canMoveSubDungeonToParent(itemId, newParentId, dungeons, majorDungeons).valid) return;
      saveDungeonHistory();

      // When a task first gains a child (becomes a parent), its own accumulated
      // time can no longer live on the parent itself — parents don't track time.
      // If it had any focus time recorded, copy it into a same-named child that
      // carries the history forward, then clear the parent's own counters.
      const parentTarget = dungeons.find(d => d.id === newParentId);
      const parentAlreadyHasChildren = dungeons.some(d => d.parentId === newParentId);
      const parentHasTime = !!parentTarget && (parentTarget.totalFocusTime || 0) > 0;

      if (parentTarget && !parentAlreadyHasChildren && parentHasTime) {
        const copiedChild: Dungeon = {
          ...parentTarget,
          id: generateUniqueId(),
          parentId: parentTarget.id,
          // Carry the recorded time and target forward into this child.
          totalFocusTime: parentTarget.totalFocusTime,
          targetMinutes: parentTarget.targetMinutes,
          isOpenEnded: parentTarget.isOpenEnded,
        };
        const clearedParent: Dungeon = {
          ...parentTarget,
          totalFocusTime: 0,
          targetMinutes: undefined,
          isOpenEnded: false,
          status: parentTarget.status === 'completed' ? 'active' : parentTarget.status,
          completedAt: undefined,
        };
        setDungeons(prev => {
          const next = prev.map(d => {
            if (d.id === itemId) return { ...d, parentId: newParentId };
            if (d.id === newParentId) return clearedParent;
            return d;
          });
          return [...next, copiedChild];
        });
        return;
      }

      setDungeons(dungeons.map(d => d.id === itemId ? { ...d, parentId: newParentId } : d));
    } else {
      const isMajor = majorDungeons.find(m => m.id === itemId);
      if (isMajor) {
        saveDungeonHistory();
        const localNewSub: Dungeon = {
          id: isMajor.id,
          name: isMajor.name,
          description: isMajor.description,
          status: isMajor.status,
          parentId: newParentId,
          rewards: isMajor.rewards,
          completedAt: isMajor.completedAt,
          targetMinutes: undefined,
          totalFocusTime: 0,
          isOpenEnded: true,
          rewardCoins: 0,
          rewardXP: 0,
          rewardText: '',
          isLongTerm: false,
          tags: isMajor.tags
        };
        
        setMajorDungeons(majorDungeons.filter(m => m.id !== itemId));
        setDungeons([...dungeons, localNewSub]);
      }
    }
  }, [dungeons, majorDungeons, saveDungeonHistory]);


  const bulkCreateSessions = useCallback((data: BulkCreatePayload) => {
    const resolvedEntries: BulkCreateEntry[] = [];
    if (Array.isArray(data.entries) && data.entries.length > 0) {
      resolvedEntries.push(...data.entries);
    } else if (data.count && data.count > 0 && data.startTime) {
      // Legacy fallback: place sessions sequentially rather than scattering randomly
      const startMs = new Date(data.startTime).getTime();
      const focus = Math.max(1, data.focusDuration ?? 25);
      const rest = Math.max(0, data.restDuration ?? 5);
      const cycleMs = (focus + rest) * 60_000;
      const focusMs = focus * 60_000;
      for (let i = 0; i < data.count; i++) {
        const sMs = startMs + i * cycleMs;
        resolvedEntries.push({
          objectiveId: data.objectiveId || 'free_study',
          startTime: new Date(sMs).toISOString(),
          endTime: new Date(sMs + focusMs).toISOString(),
          focusDuration: focus,
          restDuration: rest,
        });
      }
    }

    if (resolvedEntries.length === 0) return;

    const now = getNow();
    const todayStr = getSettlementDay(now, state.timeSettings);
    const resetHour = getRoutineResetHour(state.timeSettings);
    const grantRewards = Boolean(data.grantRewards);

    const newSessions: StudySession[] = [];
    let totalCoinsEarned = 0;
    let totalXpEarned = 0;
    let todayProgressToAdd = 0;
    const dungeonTimeToAdd: Record<string, number> = {};

    resolvedEntries.forEach((entry, idx) => {
      const dungeonId = entry.objectiveId || 'free_study';
      const focus = Math.max(0, Math.round(Number(entry.focusDuration) || 0));
      const rest = Math.max(0, Math.round(Number(entry.restDuration) || 0));
      const duration = focus + rest;
      const endDate = new Date(entry.endTime);
      const safeEndDate = Number.isNaN(endDate.getTime()) ? now : endDate;
      const endIso = safeEndDate.toISOString();
      const startDate = new Date(entry.startTime);
      const startIso = !Number.isNaN(startDate.getTime())
        ? startDate.toISOString()
        : inferSessionStartTime(endIso, focus, duration);

      let localEnd = new Date(safeEndDate);
      if (state.timezone) {
        try {
          localEnd = new Date(safeEndDate.toLocaleString('en-US', { timeZone: state.timezone }));
        } catch {}
      }
      const assignedDateStr = getSettlementDay(localEnd, state.timeSettings);
      const addedProgress = getAddedProgress(
        state.includeRestTimeInTasks,
        focus || duration,
        rest,
        state.standardSessionMinutes,
        state.standardRestMinutes
      );

      let coinsEarned = 0;
      let xpEarned = 0;
      if (grantRewards) {
        let baseXP = 100;
        let baseCoins = 10;
        if (state.devModeEnabled) {
          baseXP = state.devXpMode === 'random'
            ? Math.floor((state.devMinXP ?? 50) + Math.random() * ((state.devMaxXP ?? 150) - (state.devMinXP ?? 50) + 1))
            : (state.devBaseXP ?? 100);
          baseCoins = state.devCoinMode === 'fixed'
            ? (state.devBaseCoins ?? 10)
            : Math.floor((state.devMinCoins ?? 5) + Math.random() * ((state.devMaxCoins ?? 15) - (state.devMinCoins ?? 5) + 1));
        } else {
          baseCoins = Math.floor(Math.random() * 11) + 5;
        }
        if (state.activeTalents.includes('a1')) baseXP *= 1.1;
        if (state.activeTalents.includes('b1')) baseCoins *= 1.15;
        const progressMultiplier = Math.max(1, Math.floor(addedProgress));
        xpEarned = Math.floor(baseXP * progressMultiplier);
        coinsEarned = Math.ceil(baseCoins * progressMultiplier);
        totalXpEarned += xpEarned;
        totalCoinsEarned += coinsEarned;
      }

      const trimmedNote = entry.note?.trim() || undefined;
      const entryDistractions = entry.distractions
        ? {
            internal: Math.max(0, Math.round(Number(entry.distractions.internal) || 0)),
            external: Math.max(0, Math.round(Number(entry.distractions.external) || 0)),
            unavoidable: Math.max(0, Math.round(Number(entry.distractions.unavoidable) || 0)),
          }
        : { internal: 0, external: 0, unavoidable: 0 };
      const resolvedEntryLocation =
        entry.location?.trim() ||
        getEffectiveDungeonLocation(dungeonId, dungeons, majorDungeons) ||
        undefined;
      const session: StudySession = {
        id: `${Math.random().toString(36).slice(2, 9)}${idx.toString(36)}`,
        dungeonId,
        duration,
        focusDuration: focus,
        restDuration: rest,
        distractions: entryDistractions,
        timestamp: endIso,
        startTime: startIso,
        endTime: endIso,
        assignedDateStr,
        coinsEarned,
        xpEarned,
        note: trimmedNote,
        tags:
          entry.tags && entry.tags.length > 0
            ? entry.tags
            : getEffectiveDungeonTagIds(dungeonId, dungeons, majorDungeons),
        location: resolvedEntryLocation,
      };
      newSessions.push(session);

      if (assignedDateStr === todayStr) {
        todayProgressToAdd += addedProgress;
      }

      if (dungeonId !== 'free_study') {
        const targetDungeon = dungeons.find((d) => d.id === dungeonId);
        if (targetDungeon) {
          const routineSchedule = getEffectiveRoutineSchedule(targetDungeon, dungeons, majorDungeons);
          const inPeriod = !routineSchedule || isInCurrentRoutinePeriod(routineSchedule, endIso, resetHour);
          if (inPeriod) {
            const effectiveMins = getSessionEffectiveMinutes(session, !!state.includeRestTimeInTasks);
            dungeonTimeToAdd[dungeonId] = (dungeonTimeToAdd[dungeonId] || 0) + effectiveMins;
          }
        }
      }
    });

    // Update affected dungeons outside setState updater (StrictMode-safe)
    const timePerRoom = getSessionUnitMinutes({
      standardSessionMinutes: state.standardSessionMinutes,
      standardRestMinutes: state.standardRestMinutes,
      includeRestTimeInTasks: state.includeRestTimeInTasks,
    });
    const dungeonTargets = new Map<string, Dungeon>();
    dungeons.forEach((d) => {
      const addedMins = dungeonTimeToAdd[d.id];
      if (!addedMins) return;
      const newTotalFocusTime = (d.totalFocusTime || 0) + addedMins;
      const targetMinutes = getDungeonTargetMinutes(d, timePerRoom);
      const isCompleted = !d.isOpenEnded && targetMinutes > 0 && newTotalFocusTime >= targetMinutes;
      dungeonTargets.set(d.id, {
        ...d,
        totalFocusTime: newTotalFocusTime,
        status: isCompleted ? 'completed' : d.status,
        completedAt: isCompleted && d.status !== 'completed' ? now.toISOString() : d.completedAt,
      });
    });

    if (dungeonTargets.size > 0) {
      setDungeons((prevDungeons) => prevDungeons.map((d) => dungeonTargets.get(d.id) || d));
    }

    setState((prev) => {
      const mergedHistory = [...prev.history, ...newSessions].sort(
        (a, b) => new Date(getSessionEndTime(b)).getTime() - new Date(getSessionEndTime(a)).getTime()
      );
      let newState: AppState = {
        ...prev,
        history: mergedHistory,
      };

      if (todayProgressToAdd > 0) {
        newState.dailySessions = (prev.dailySessions || 0) + todayProgressToAdd;
      }

      if (totalCoinsEarned > 0) {
        newState = processTransaction(
          { ...newState, coins: prev.coins + totalCoinsEarned },
          'coins',
          totalCoinsEarned,
          `Backfill Sessions (${newSessions.length})`
        );
      }

      const { streak, lastStudyDate } = recalculateStreakAndLastStudyDate(mergedHistory, prev.timeSettings);
      newState.streak = streak;
      newState.lastStudyDate = lastStudyDate;

      // Mirror any notes written on backfilled sessions into their day's journal
      const sessionsWithNotes = newSessions.filter((s) => s.note && s.note.trim().length > 0);
      if (sessionsWithNotes.length > 0) {
        const nameOf = (dungeonId: string) => resolveDungeonName(dungeonId, dungeons, majorDungeons);
        const logs: Record<string, DailyLog> = { ...(newState.dailyLogs || {}) };
        sessionsWithNotes.forEach((s) => {
          const day = s.assignedDateStr || getSettlementDay(new Date(getSessionEndTime(s)), prev.timeSettings);
          const key = keyForSession(s, nameOf);
          const currentReflection = logs[day]?.reflection || '';
          const nextReflection = upsertNoteLine(currentReflection, key, s.note || '');
          if (nextReflection !== currentReflection) {
            logs[day] = {
              rating: 3,
              ...(logs[day] || {}),
              reflection: nextReflection,
            };
          }
        });
        newState.dailyLogs = logs;
      }

      newState = recalculateQuestProgressFromHistory(newState, now);
      return newState;
    });

    if (totalXpEarned > 0) {
      addXP(totalXpEarned);
    }
  }, [state, dungeons, majorDungeons, setDungeons, getNow, addXP]);

  const bulkDeleteSessions = useCallback((data: { startTime?: string; endTime?: string; sessionIds?: string[] }) => {
    /**
     * All the arithmetic happens here, before any setter is called, and the
     * dungeon side is handed over as absolute values.
     *
     * It used to run inside the setState updater below, which went wrong twice:
     * React invokes an updater twice under StrictMode, so the counters were
     * decremented twice in dev, and the dungeon half also landed *after* the
     * state half had been computed — so a dungeon that had been completed by
     * one of the deleted sessions never gave its completion reward back.
     */
    let sessionsToDelete: StudySession[] = [];
    if (data.sessionIds && data.sessionIds.length > 0) {
      const idSet = new Set(data.sessionIds);
      sessionsToDelete = state.history.filter((s) => idSet.has(s.id));
    } else if (data.startTime && data.endTime) {
      const start = new Date(data.startTime).getTime();
      const end = new Date(data.endTime).getTime();
      sessionsToDelete = state.history.filter((s) => {
        const ts = new Date(getSessionEndTime(s)).getTime();
        return ts >= start && ts <= end;
      });
    }

    if (sessionsToDelete.length === 0) return;

    const sessionIdsToDelete = new Set(sessionsToDelete.map((s) => s.id));

    let totalXpToReverse = 0;
    let totalCoinsToReverse = 0;
    let totalTalentPointsToReverse = 0;

    const resetHour = getRoutineResetHour(state.timeSettings);
    const dungeonTimeToReverse: Record<string, number> = {};

    sessionsToDelete.forEach((session) => {
      if (session.xpEarned > 0) totalXpToReverse += session.xpEarned;
      if (session.coinsEarned > 0) totalCoinsToReverse += session.coinsEarned;

      if (session.dungeonId && session.dungeonId !== 'free_study') {
        const targetDungeon = dungeons.find((d) => d.id === session.dungeonId);
        const routineSchedule = getEffectiveRoutineSchedule(targetDungeon, dungeons, majorDungeons);
        const inPeriod = !routineSchedule || isInCurrentRoutinePeriod(routineSchedule, getSessionEndTime(session), resetHour);
        if (inPeriod) {
          const actualDuration = getSessionEffectiveMinutes(session, !!state.includeRestTimeInTasks);
          dungeonTimeToReverse[session.dungeonId] = (dungeonTimeToReverse[session.dungeonId] || 0) + actualDuration;
        }
      }
    });

    const timePerRoom = getSessionUnitMinutes({
      standardSessionMinutes: state.standardSessionMinutes,
      standardRestMinutes: state.standardRestMinutes,
      includeRestTimeInTasks: state.includeRestTimeInTasks
    });

    const dungeonTargets = new Map<string, Dungeon>();
    dungeons.forEach((d) => {
      const progress = dungeonTimeToReverse[d.id];
      if (!progress) return;

      const newTotalFocusTime = Math.max(0, (d.totalFocusTime || 0) - progress);
      let newStatus = d.status;
      const targetMinutes = getDungeonTargetMinutes(d, timePerRoom);

      if (d.status === 'completed' && !d.isOpenEnded && newTotalFocusTime < targetMinutes) {
        newStatus = 'active';
        if (d.rewardXP > 0) totalXpToReverse += d.rewardXP;
        if (d.rewardCoins > 0) totalCoinsToReverse += d.rewardCoins;
        (d.rewards || []).forEach(r => {
          if (!r) return; // a blank row left behind by the dungeon editor
          if (r.type === 'xp') totalXpToReverse += (r.amount || 0);
          if (r.type === 'coins') totalCoinsToReverse += (r.amount || 0);
          if (r.type === 'talentPoint') totalTalentPointsToReverse += (r.amount || 0);
        });
      }

      dungeonTargets.set(d.id, { ...d, totalFocusTime: newTotalFocusTime, status: newStatus });
    });

    if (dungeonTargets.size > 0) {
      setDungeons(prevDungeons => prevDungeons.map(d => dungeonTargets.get(d.id) || d));
    }

    setState(prev => {
      let newState = { ...prev };

      if (!prev.history.some(s => sessionIdsToDelete.has(s.id))) return prev;

      // Filter out history
      newState.history = prev.history.filter(s => !sessionIdsToDelete.has(s.id));

      if (totalCoinsToReverse > 0) {
        newState = processTransaction(newState, 'coins', -totalCoinsToReverse, `Bulk Deleted Sessions`);
        newState.coins = Math.max(0, newState.coins - totalCoinsToReverse);
      }
      
      if (totalXpToReverse > 0) {
        newState = processTransaction(newState, 'xp', -totalXpToReverse, `Bulk Deleted Sessions`);
        
        let newXP = newState.xp - totalXpToReverse;
        let newLevel = newState.level;
        let newTalentPoints = (newState.talentPoints || 0) - totalTalentPointsToReverse;
        let newCoins = newState.coins;

        while (newXP < 0 && newLevel > 1) {
          newLevel--;
          newXP += getXPForLevel(newLevel);
          
          const customReward = newState.levelRewards?.find(r => r.level === newLevel + 1);
          if (customReward) {
            const subRewards = customReward.rewards && customReward.rewards.length > 0
              ? customReward.rewards
              : [{ type: customReward.type, amount: customReward.amount }];
            for (const reward of subRewards) {
              if (!reward) continue; // a blank row left behind by the level editor
              if (reward.type === 'talentPoint') newTalentPoints -= (reward.amount || 0);
              else if (reward.type === 'coins') {
                const coinDeduct = reward.amount || 0;
                newCoins = Math.max(0, newCoins - coinDeduct);
                newState = processTransaction(newState, 'coins', -coinDeduct, `Level ${newLevel + 1} Rollback`);
              }
            }
          } else {
            // Not every level pays a default reward: getDefaultRewardForLevel
            // returns null for all the levels that grant no talent scroll.
            // Reading `.type` off that null is what took the whole app down
            // when deleting a session rolled the level back —
            // "Cannot read properties of null (reading 'type')".
            const defaultReward = getDefaultRewardForLevel(newLevel + 1);
            if (defaultReward?.type === 'talentPoint') newTalentPoints -= defaultReward.amount;
            else if (defaultReward?.type === 'coins') {
               newCoins = Math.max(0, newCoins - defaultReward.amount);
               newState = processTransaction(newState, 'coins', -defaultReward.amount, `Level ${newLevel + 1} Rollback`);
            }
          }
        }
        
        newState.xp = Math.max(0, newXP);
        newState.level = newLevel;
        newState.talentPoints = Math.max(0, newTalentPoints);
        newState.coins = Math.max(0, newCoins);
      } else if (totalTalentPointsToReverse > 0) {
        newState.talentPoints = Math.max(0, (newState.talentPoints || 0) - totalTalentPointsToReverse);
      }
      
      if (newState.pendingRewardChest) {
        newState.pendingRewardChest = newState.pendingRewardChest.filter(c => !sessionIdsToDelete.has(c.session.id));
      }
      
      const now = getNow();
      
      // Calculate properly how much today's dailySessions drops
      const todayStr = getSettlementDay(now, prev.timeSettings);
      let todaySessionsProgressToReverse = 0;

      // Taken from the committed history rather than the list captured above,
      // so an update that arrived in between cannot be counted twice.
      prev.history
        .filter(session => sessionIdsToDelete.has(session.id))
        .forEach(session => {
          const sessionDay = getSettlementDay(new Date(getSessionEndTime(session)), prev.timeSettings);
          if (sessionDay === todayStr) {
            const addedProgress = getAddedProgress(prev.includeRestTimeInTasks, session.focusDuration || session.duration, session.restDuration, prev.standardSessionMinutes, prev.standardRestMinutes);
            todaySessionsProgressToReverse += addedProgress;
          }
        });

      if (todaySessionsProgressToReverse > 0) {
         newState.dailySessions = Math.max(0, newState.dailySessions - todaySessionsProgressToReverse);
      }
      
      const { streak, lastStudyDate } = recalculateStreakAndLastStudyDate(newState.history, prev.timeSettings);
      newState.streak = streak;
      newState.lastStudyDate = lastStudyDate;

      newState = recalculateQuestProgressFromHistory(newState, now);
      
      return newState;
    });
  }, [state, dungeons, majorDungeons, setDungeons, getNow]);

  const bulkUpdateSessions = useCallback((sessionIds: string[], updates: Partial<StudySession> | ((session: StudySession) => Partial<StudySession>)) => {
    if (!sessionIds || sessionIds.length === 0) return;
    const idSet = new Set(sessionIds);
    const affectedBefore = state.history.filter((s) => idSet.has(s.id));
    if (affectedBefore.length === 0) return;

    const now = getNow();
    const todayStr = getSettlementDay(now, state.timeSettings);
    const resetHour = getRoutineResetHour(state.timeSettings);

    const timePerRoom = getSessionUnitMinutes({
      standardSessionMinutes: state.standardSessionMinutes,
      standardRestMinutes: state.standardRestMinutes,
      includeRestTimeInTasks: state.includeRestTimeInTasks,
    });

    const getProgress = (sess: StudySession) =>
      getAddedProgress(
        state.includeRestTimeInTasks,
        sess.focusDuration || sess.duration,
        sess.restDuration,
        state.standardSessionMinutes,
        state.standardRestMinutes
      );

    // Pre-compute updated sessions and all derived deltas outside setState (StrictMode-safe)
    const updatedById = new Map<string, StudySession>();
    const dungeonDeltaMinutes: Record<string, number> = {};
    let dailySessionsDiff = 0;

    affectedBefore.forEach((session) => {
      const rawUpdates = typeof updates === 'function' ? updates(session) : updates;
      const normalizedUpdates: Partial<StudySession> = { ...rawUpdates };

      if (normalizedUpdates.endTime !== undefined && normalizedUpdates.timestamp === undefined) {
        normalizedUpdates.timestamp = normalizedUpdates.endTime;
      } else if (normalizedUpdates.timestamp !== undefined && normalizedUpdates.endTime === undefined) {
        normalizedUpdates.endTime = normalizedUpdates.timestamp;
        if (normalizedUpdates.startTime === undefined) {
          const oldEndMs = new Date(getSessionEndTime(session)).getTime();
          const newEndMs = new Date(normalizedUpdates.timestamp).getTime();
          const oldStartMs = new Date(getSessionStartTime(session)).getTime();
          if (Number.isFinite(oldEndMs) && Number.isFinite(newEndMs) && Number.isFinite(oldStartMs)) {
            normalizedUpdates.startTime = new Date(oldStartMs + (newEndMs - oldEndMs)).toISOString();
          } else {
            normalizedUpdates.startTime = inferSessionStartTime(
              normalizedUpdates.timestamp,
              normalizedUpdates.focusDuration ?? session.focusDuration,
              normalizedUpdates.duration ?? session.duration
            );
          }
        }
      }

      const updated: StudySession = { ...session, ...normalizedUpdates };
      if (normalizedUpdates.focusDuration !== undefined || normalizedUpdates.restDuration !== undefined) {
        const focus = normalizedUpdates.focusDuration !== undefined ? normalizedUpdates.focusDuration : (session.focusDuration || 0);
        const rest = normalizedUpdates.restDuration !== undefined ? normalizedUpdates.restDuration : (session.restDuration || 0);
        updated.duration = focus + rest;
      }

      const oldEndTime = getSessionEndTime(session);
      const newEndTime = getSessionEndTime(updated);
      const oldSessionDay = getSettlementDay(new Date(oldEndTime), state.timeSettings);
      const newSessionDay = getSettlementDay(new Date(newEndTime), state.timeSettings);
      if ((normalizedUpdates.endTime !== undefined || normalizedUpdates.timestamp !== undefined) && oldSessionDay !== newSessionDay) {
        updated.assignedDateStr = newSessionDay;
      }

      if (normalizedUpdates.dungeonId !== undefined && normalizedUpdates.dungeonId !== session.dungeonId) {
        updated.tags = getEffectiveDungeonTagIds(updated.dungeonId || 'free_study', dungeons, majorDungeons);
      }

      updatedById.set(session.id, updated);

      // Accumulate dungeon time deltas
      const oldDuration = getSessionEffectiveMinutes(session, !!state.includeRestTimeInTasks);
      const newDuration = getSessionEffectiveMinutes(updated, !!state.includeRestTimeInTasks);

      if (session.dungeonId && session.dungeonId !== 'free_study') {
        const oldDungeon = dungeons.find((d) => d.id === session.dungeonId);
        if (oldDungeon) {
          const oldSchedule = getEffectiveRoutineSchedule(oldDungeon, dungeons, majorDungeons);
          const wasInPeriod = !oldSchedule || isInCurrentRoutinePeriod(oldSchedule, oldEndTime, resetHour);
          if (wasInPeriod) {
            dungeonDeltaMinutes[oldDungeon.id] = (dungeonDeltaMinutes[oldDungeon.id] || 0) - oldDuration;
          }
        }
      }
      if (updated.dungeonId && updated.dungeonId !== 'free_study') {
        const newDungeon = dungeons.find((d) => d.id === updated.dungeonId);
        if (newDungeon) {
          const newSchedule = getEffectiveRoutineSchedule(newDungeon, dungeons, majorDungeons);
          const nowInPeriod = !newSchedule || isInCurrentRoutinePeriod(newSchedule, newEndTime, resetHour);
          if (nowInPeriod) {
            dungeonDeltaMinutes[newDungeon.id] = (dungeonDeltaMinutes[newDungeon.id] || 0) + newDuration;
          }
        }
      }

      // Accumulate dailySessions diff
      const oldProgress = getProgress(session);
      const newProgress = getProgress(updated);
      if (oldSessionDay === todayStr && newSessionDay === todayStr) {
        dailySessionsDiff += newProgress - oldProgress;
      } else if (oldSessionDay === todayStr && newSessionDay !== todayStr) {
        dailySessionsDiff -= oldProgress;
      } else if (oldSessionDay !== todayStr && newSessionDay === todayStr) {
        dailySessionsDiff += newProgress;
      }
    });

    // Apply dungeon updates once
    const dungeonTargets = new Map<string, Dungeon>();
    dungeons.forEach((d) => {
      const delta = dungeonDeltaMinutes[d.id];
      if (!delta) return;
      const newFocusTime = Math.max(0, (d.totalFocusTime || 0) + delta);
      const targetMinutes = getDungeonTargetMinutes(d, timePerRoom);
      const isCompleted = !d.isOpenEnded && targetMinutes > 0 && newFocusTime >= targetMinutes;
      const nextStatus: Dungeon['status'] = isCompleted
        ? 'completed'
        : d.status === 'completed' && !d.isOpenEnded && newFocusTime < targetMinutes
          ? 'active'
          : d.status;
      if (newFocusTime !== (d.totalFocusTime || 0) || nextStatus !== d.status) {
        dungeonTargets.set(d.id, {
          ...d,
          totalFocusTime: newFocusTime,
          status: nextStatus,
          completedAt: isCompleted && d.status !== 'completed' ? now.toISOString() : d.completedAt,
        });
      }
    });

    if (dungeonTargets.size > 0) {
      setDungeons((prevDungeons) => prevDungeons.map((d) => dungeonTargets.get(d.id) || d));
    }

    setState((prev) => {
      const newHistory = prev.history.map((s) => updatedById.get(s.id) || s);
      let newState: AppState = { ...prev, history: newHistory };

      if (dailySessionsDiff !== 0) {
        newState.dailySessions = Math.max(0, (prev.dailySessions || 0) + dailySessionsDiff);
      }

      const { streak, lastStudyDate } = recalculateStreakAndLastStudyDate(newHistory, prev.timeSettings);
      newState.streak = streak;
      newState.lastStudyDate = lastStudyDate;

      // Keep journal note lines in sync for moved/reassigned/edited sessions
      const nameOf = (dungeonId: string) => resolveDungeonName(dungeonId, dungeons, majorDungeons);
      let logsTouched = false;
      const logs: Record<string, DailyLog> = { ...(prev.dailyLogs || {}) };

      affectedBefore.forEach((session) => {
        const updated = updatedById.get(session.id);
        if (!updated) return;

        const noteChanged = (updated.note || '').trim() !== (session.note || '').trim();
        const lineKeyedBy =
          updated.startTime !== session.startTime ||
          updated.endTime !== session.endTime ||
          updated.timestamp !== session.timestamp ||
          updated.focusDuration !== session.focusDuration ||
          updated.duration !== session.duration ||
          updated.dungeonId !== session.dungeonId;

        if (!noteChanged && !lineKeyedBy) return;
        if (!noteChanged && !(updated.note || '').trim() && !(session.note || '').trim()) return;

        const beforeDay = getSettlementDay(new Date(getSessionEndTime(session)), prev.timeSettings);
        const afterDay = getSettlementDay(new Date(getSessionEndTime(updated)), prev.timeSettings);
        const beforeKey = keyForSession(session, nameOf);
        const afterKey = keyForSession(updated, nameOf);
        const lineMoved =
          beforeDay !== afterDay ||
          beforeKey.timeStr !== afterKey.timeStr ||
          beforeKey.durationMin !== afterKey.durationMin ||
          beforeKey.dungeonName !== afterKey.dungeonName;

        if (lineMoved && logs[beforeDay]) {
          const oldReflection = logs[beforeDay].reflection || '';
          const stripped = removeNoteLine(oldReflection, beforeKey);
          if (stripped !== oldReflection) {
            logs[beforeDay] = { ...logs[beforeDay], reflection: stripped };
            logsTouched = true;
          }
        }

        const targetReflection = logs[afterDay]?.reflection || '';
        const nextReflection = upsertNoteLine(targetReflection, afterKey, updated.note || '');
        if (nextReflection !== targetReflection) {
          logs[afterDay] = {
            rating: 3,
            ...(logs[afterDay] || {}),
            reflection: nextReflection,
          };
          logsTouched = true;
        }
      });

      if (logsTouched) {
        newState.dailyLogs = logs;
      }

      newState = recalculateQuestProgressFromHistory(newState, now);
      return newState;
    });
  }, [state, dungeons, majorDungeons, setDungeons, getNow]);

  return {
    state,
    dungeons,
    setDungeons,
    majorDungeons,
    setMajorDungeons,
    addXP,
    addCoins,
    setActivePool,
    addRewardToHistory,
    toggleRewardRedeemed,
    consumeInventoryItem,
    resetLootPool,
    completeSession,
    selectReward,
    forceCompleteSubDungeon,
    purchaseShopItem,
    drawGacha,
    resetIchibanPool,
    unlockTalent,
    toggleTalent,
    setState,
    reorderMajorDungeon,
    reorderSubDungeon,
    moveDungeonItem,
    finalizeMajorDungeon,
    updateQuests,
    updateSession,
    deleteSession,
    claimDailyTalentReward,
    claimQuestReward,
    claimAllQuestRewards,
    saveDailyLog,
    undoDungeonDrag,
    repairStreak,
    saveDungeonHistory,
    dungeonHistory,
    bulkCreateSessions,
    bulkDeleteSessions,
    bulkUpdateSessions,
    combineShards,
    getNow
  };
}
