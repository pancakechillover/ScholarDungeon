import React, { Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { format, addDays, subDays, parseISO } from 'date-fns';
import {
  Plus,
  Scissors,
  Trash2,
  Upload,
  SlidersHorizontal,
  List,
  BarChart3,
  Columns2,
  BookOpenCheck,
  Sword,
  Pause,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  X,
  Calendar,
  CalendarDays,
  Tag as TagIcon,
  Undo2,
  Search,
  GitMerge,
  Coffee,
  Target,
  AlertTriangle,
  Palette,
  ArrowLeft,
  ArrowUp,
  ArrowDown,
} from 'lucide-react';
import { TimelineIcon } from '../icons/TimelineIcon';
import type {
  AppState,
  Dungeon,
  LedgerCategory,
  LedgerEntry,
  MajorDungeon,
  StudySession,
  Tag,
  TagColor,
} from '../../types';
import { DatePicker } from '../common/DatePicker';
import { PopoverPortal } from '../common/PopoverPortal';
import { CategoryTagCascaderPopover } from '../common/CategoryTagCascaderPopover';
import { ExpeditionSelect } from '../common/ExpeditionSelect';
import { DurationText } from '../common/DurationText';
import { TAG_COLOR_STYLES } from '../../lib/tags';
import { computeTagUsage, createTagRegistryMigrator } from '../../lib/tagRegistry';
import { useTimerStore } from '../../hooks/useTimerStore';
import { useScrollLock } from '../../hooks/useScrollLock';
import {
  applyRematchUnclassifiedLedgerEntries,
  buildLedgerListRowsForDay,
  buildListPointIso,
  buildLiveTimerLedgerEntries,
  buildPointIso,
  computeDayLedgerStats,
  detectLedgerDayAnomalies,
  detectLedgerListRowAnomalies,
  formatIsoToHHMM,
  formatMinutesCompact,
  getActiveLedgerCategories,
  getEntryDurationMinutes,
  getFreeActivityAutoTagPatch,
  getLedgerEntrySettlementDate,
  getOpenLedgerEntryCutoffMs,
  getSettlementDayStartHour,
  getTrailingEndAnchor,
  inferCategoryAndTagFromEvent,
  insertPointEntry,
  isLiveTimerLedgerEntry,
  isOpenLedgerEntryLive,
  isSleepCategoryId,
  parseClockInput,
  resolveCategoryFromTag,
  resolveSleepStartIsoBeforeEnd,
  resolveTagAndCategoryFromDungeon,
  sortLedgerEntries,
  splitLedgerEntryIntoParts,
  updateEntryEndTime,
  updatePointStartTime,
  type LedgerChainAnomaly,
  type LedgerListRowRole,
  type LedgerNavigationRequest,
} from '../../lib/ledgerUtils';
import { cn, getSettlementDay, getSessionUnitMinutes } from '../../lib/utils';
import {
  buildLedgerEntryKindPatch,
  getLedgerEntryKind,
  isLedgerEntryBindingAllowed,
  type LedgerEntryKind,
} from '../../lib/ledgerRewards';
import {
  createCalendarIntervalEntry,
  duplicateCalendarEntry,
  formatCalendarRangeTitle,
  getCalendarDays,
  getCalendarTone,
  mergeLedgerEntries,
  moveCalendarEntry,
  shiftCalendarAnchor,
  updateCalendarEntryRange,
  type CalendarRangeMode,
} from '../../lib/ledgerCalendar';
import { LiveTimerControlPopover } from './LiveTimerControlPopover';
import { LedgerListRow, type LedgerListRowActions } from './LedgerListRow';
import type { AnalyticsRangeKey } from './LedgerAnalyticsPanel';
import {
  LEDGER_PALETTE_OPTIONS,
  useLedgerPalette,
} from '../../lib/ledgerPalette';
import { createPreloadedComponent } from '../../lib/preloaded';

const LedgerCalendarView = createPreloadedComponent<any>(() =>
  import('./LedgerCalendarView').then((m) => ({ default: m.LedgerCalendarView }))
);
const TagRegistryModal = createPreloadedComponent<any>(() =>
  import('../common/TagRegistryModal').then((m) => ({ default: m.TagRegistryModal }))
);
const LedgerImportModal = createPreloadedComponent<any>(() =>
  import('./LedgerImportModal').then((m) => ({ default: m.LedgerImportModal }))
);
const LedgerAnalyticsPanel = createPreloadedComponent<any>(() =>
  import('./LedgerAnalyticsPanel').then((m) => ({ default: m.LedgerAnalyticsPanel }))
);

const ANALYTICS_RANGE_OPTIONS: [AnalyticsRangeKey, string][] = [
  ['day', 'Selected Day'],
  ['this_week', 'This Week'],
  ['last_week', 'Last Week'],
  ['7d', 'Last 7 Days'],
  ['14d', 'Last 14 Days'],
  ['30d', 'Last 30 Days'],
  ['all', 'All Time'],
];

const LEDGER_PAGE_STATE_KEY = 'scholars_ledger_page_state_v1';
const LEDGER_BACK_STACK_KEY = 'sd_ledger_back_stack_v1';
const MAX_LEDGER_BACK_STACK = 30;
type LedgerSubView = 'calendar' | 'entries' | 'analytics' | 'split';

interface LedgerNavSnapshot {
  subView: LedgerSubView;
  selectedDate: string;
  calendarRange: CalendarRangeMode;
  analyticsRange: AnalyticsRangeKey;
  listFilterCat: string;
  windowScrollY: number;
  calendarScrollTop: number;
  calendarScrollLeft: number;
  splitListScrollTop: number;
  splitOuterScrollTop: number;
}

const SUBVIEW_LABELS: Record<LedgerSubView, string> = {
  calendar: 'Calendar',
  entries: 'List',
  analytics: 'Analytics',
  split: 'Split View',
};

function readLedgerBackStack(): LedgerNavSnapshot[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = sessionStorage.getItem(LEDGER_BACK_STACK_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (item): item is LedgerNavSnapshot =>
          Boolean(item) &&
          (item.subView === 'calendar' ||
            item.subView === 'entries' ||
            item.subView === 'analytics' ||
            item.subView === 'split') &&
          isValidDateStr(item.selectedDate)
      )
      .slice(-MAX_LEDGER_BACK_STACK);
  } catch {
    return [];
  }
}

interface LedgerPageState {
  selectedDate: string;
  subView: LedgerSubView;
  calendarRange: CalendarRangeMode;
  analyticsRange: AnalyticsRangeKey;
  listFilterCat: string;
}

const isValidDateStr = (value: unknown): value is string => {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  return !Number.isNaN(parseISO(value).getTime());
};

const getDefaultCalendarRange = (): CalendarRangeMode =>
  typeof window !== 'undefined' && window.innerWidth < 1024 ? '3d' : '7d';

function readLedgerPageState(todayStr: string): LedgerPageState {
  const fallback: LedgerPageState = {
    selectedDate: todayStr,
    subView: 'calendar',
    calendarRange: getDefaultCalendarRange(),
    analyticsRange: 'this_week',
    listFilterCat: 'all',
  };
  if (typeof window === 'undefined') return fallback;
  try {
    const raw = localStorage.getItem(LEDGER_PAGE_STATE_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<LedgerPageState> & { todayAnchor?: unknown };
    const subView: LedgerSubView =
      parsed.subView === 'calendar' ||
      parsed.subView === 'entries' ||
      parsed.subView === 'analytics' ||
      parsed.subView === 'split'
        ? parsed.subView
        : fallback.subView;
    const calendarRange: CalendarRangeMode =
      parsed.calendarRange === '1d' ||
      parsed.calendarRange === '3d' ||
      parsed.calendarRange === '7d' ||
      parsed.calendarRange === 'last_7d'
        ? parsed.calendarRange
        : fallback.calendarRange;
    const analyticsRange: AnalyticsRangeKey = ANALYTICS_RANGE_OPTIONS.some(
      ([key]) => key === parsed.analyticsRange
    )
      ? (parsed.analyticsRange as AnalyticsRangeKey)
      : fallback.analyticsRange;
    const listFilterCat =
      typeof parsed.listFilterCat === 'string' && parsed.listFilterCat
        ? parsed.listFilterCat
        : fallback.listFilterCat;
    let selectedDate = fallback.selectedDate;
    if (isValidDateStr(parsed.selectedDate)) {
      // If the saved date was "today" when saved, keep following today across day changes.
      selectedDate =
        isValidDateStr(parsed.todayAnchor) && parsed.selectedDate === parsed.todayAnchor
          ? todayStr
          : parsed.selectedDate;
    }
    return { selectedDate, subView, calendarRange, analyticsRange, listFilterCat };
  } catch {
    return fallback;
  }
}

interface LedgerViewProps {
  state: AppState;
  setState: React.Dispatch<React.SetStateAction<AppState>>;
  dungeons: Dungeon[];
  majorDungeons: MajorDungeon[];
  setDungeons?: React.Dispatch<React.SetStateAction<Dungeon[]>>;
  setMajorDungeons?: React.Dispatch<React.SetStateAction<MajorDungeon[]>>;
  isTimerActive?: boolean;
  isResting?: boolean;
  isRestOvertime?: boolean;
  activeRestStartMs?: number | null;
  willStopwatchRestContinue?: boolean;
  onPauseStopwatch?: () => void;
  onResumeStopwatch?: () => void;
  onStopStopwatch?: () => void;
  onStopwatchRestEnd?: () => void;
  onToggleCountdown?: () => void;
  onResumeEntry?: (entry: {
    event: string;
    categoryId: string | null;
    tagId?: string;
    dungeonId?: string;
  }) => void;
  onImportLedgerEntries?: (nextEntries: LedgerEntry[]) => void;
  onRestoreUndoSnapshot?: (prevEntries: LedgerEntry[], prevHistory?: StudySession[]) => void;
  navigationRequest?: LedgerNavigationRequest | null;
  onViewportLockChange?: (locked: boolean) => void;
}

interface SplitDraftSegment {
  id: string;
  event: string;
  categoryId: string | null;
  tagId?: string;
  durationMin: number;
}

let splitSegmentSeq = 0;
const nextSplitSegmentId = () => `split-seg-${++splitSegmentSeq}`;

interface UndoSnapshot {
  id: number;
  label: string;
  prevEntries: LedgerEntry[];
  prevHistory: StudySession[];
}

type EditableListCell = 'time' | 'event' | 'note' | 'output';
let undoSnapshotSeq = 0;

export const LedgerView: React.FC<LedgerViewProps> = ({
  state,
  setState,
  dungeons,
  majorDungeons,
  setDungeons,
  setMajorDungeons,
  isTimerActive = false,
  isResting = false,
  isRestOvertime = false,
  activeRestStartMs = null,
  willStopwatchRestContinue = false,
  onPauseStopwatch,
  onResumeStopwatch,
  onStopStopwatch,
  onStopwatchRestEnd,
  onToggleCountdown,
  onResumeEntry,
  onImportLedgerEntries,
  onRestoreUndoSnapshot,
  navigationRequest,
  onViewportLockChange,
}) => {

  const todayStr = useMemo(
    () => getSettlementDay(new Date(), state.timeSettings),
    [state.timeSettings]
  );
  const dayStartHour = getSettlementDayStartHour(state.timeSettings);

  const [initialPageState] = useState<LedgerPageState>(() => readLedgerPageState(todayStr));
  const [selectedDate, setSelectedDate] = useState<string>(initialPageState.selectedDate);
  const [paletteMode, setPaletteMode] = useLedgerPalette();
  const [paletteMenuOpen, setPaletteMenuOpen] = useState(false);
  const paletteBtnRef = useRef<HTMLButtonElement | null>(null);
  const [subView, setSubView] = useState<LedgerSubView>(initialPageState.subView);
  const wantsViewportLock = subView === 'calendar' || subView === 'split';
  useEffect(() => {
    onViewportLockChange?.(wantsViewportLock);
    return () => onViewportLockChange?.(false);
  }, [onViewportLockChange, wantsViewportLock]);
  const [calendarRange, setCalendarRange] = useState<CalendarRangeMode>(
    initialPageState.calendarRange
  );
  const [calendarRangeMenuOpen, setCalendarRangeMenuOpen] = useState(false);
  const calendarRangeBtnRef = useRef<HTMLButtonElement | null>(null);
  const [analyticsRange, setAnalyticsRange] = useState<AnalyticsRangeKey>(
    initialPageState.analyticsRange
  );
  const [analyticsRangeMenuOpen, setAnalyticsRangeMenuOpen] = useState(false);
  const analyticsRangeBtnRef = useRef<HTMLButtonElement | null>(null);
  // List view category filter
  const [listFilterCat, setListFilterCat] = useState<'all' | 'untagged' | string>(
    initialPageState.listFilterCat
  );

  // Remember the Ledger view state across tab switches, reloads and sessions.
  useEffect(() => {
    try {
      const payload: LedgerPageState & { todayAnchor: string } = {
        selectedDate,
        todayAnchor: todayStr,
        subView,
        calendarRange,
        analyticsRange,
        listFilterCat,
      };
      localStorage.setItem(LEDGER_PAGE_STATE_KEY, JSON.stringify(payload));
    } catch {
      // Storage unavailable / quota exceeded: restoring defaults still works.
    }
  }, [selectedDate, todayStr, subView, calendarRange, analyticsRange, listFilterCat]);

  // Navigation history stack (sub-view, date, range & scroll positions) for the Ledger Back button
  const [backStack, setBackStack] = useState<LedgerNavSnapshot[]>(() => readLedgerBackStack());
  const backStackRef = useRef<LedgerNavSnapshot[]>(backStack);
  backStackRef.current = backStack;
  useEffect(() => {
    try {
      sessionStorage.setItem(LEDGER_BACK_STACK_KEY, JSON.stringify(backStack));
    } catch {
      // Storage unavailable / quota exceeded: in-memory stack still works.
    }
  }, [backStack]);

  const restoreScrollNonceRef = useRef(0);
  const [calendarRestoreScroll, setCalendarRestoreScroll] = useState<{
    nonce: number;
    top: number;
    left: number;
  } | null>(null);
  const [pendingScrollRestore, setPendingScrollRestore] = useState<{
    nonce: number;
    windowScrollY: number;
    splitListScrollTop: number;
    splitOuterScrollTop: number;
  } | null>(null);

  const captureCurrentSnapshot = (): LedgerNavSnapshot => {
    const calEl = document.querySelector<HTMLElement>('[data-ledger-scroll="calendar"]');
    const splitListEl = document.querySelector<HTMLElement>('[data-ledger-scroll="split-list"]');
    const splitOuterEl = document.querySelector<HTMLElement>('[data-ledger-scroll="split-outer"]');
    return {
      subView,
      selectedDate,
      calendarRange,
      analyticsRange,
      listFilterCat,
      windowScrollY: Math.max(0, Math.round(window.scrollY || document.documentElement.scrollTop || 0)),
      calendarScrollTop: calEl ? Math.max(0, Math.round(calEl.scrollTop)) : 0,
      calendarScrollLeft: calEl ? Math.max(0, Math.round(calEl.scrollLeft)) : 0,
      splitListScrollTop: splitListEl ? Math.max(0, Math.round(splitListEl.scrollTop)) : 0,
      splitOuterScrollTop: splitOuterEl ? Math.max(0, Math.round(splitOuterEl.scrollTop)) : 0,
    };
  };

  const pushBackSnapshot = () => {
    const snap = captureCurrentSnapshot();
    const prev = backStackRef.current;
    const top = prev[prev.length - 1];
    if (
      top &&
      top.subView === snap.subView &&
      top.selectedDate === snap.selectedDate &&
      top.calendarRange === snap.calendarRange &&
      top.analyticsRange === snap.analyticsRange &&
      top.listFilterCat === snap.listFilterCat
    ) {
      const updated = [...prev.slice(0, -1), snap];
      backStackRef.current = updated;
      setBackStack(updated);
      return;
    }
    const next = [...prev, snap].slice(-MAX_LEDGER_BACK_STACK);
    backStackRef.current = next;
    setBackStack(next);
  };

  const navigateSubView = (nextView: LedgerSubView) => {
    if (nextView === subView) return;
    pushBackSnapshot();
    setCalendarRestoreScroll(null);
    setPendingScrollRestore(null);
    setSubView(nextView);
  };

  const navigateDate = (next: string | ((cur: string) => string)) => {
    const resolved = typeof next === 'function' ? next(selectedDate) : next;
    if (!resolved || resolved === selectedDate) return;
    pushBackSnapshot();
    setCalendarRestoreScroll(null);
    setPendingScrollRestore(null);
    setSelectedDate(resolved);
  };

  const navigateDateAndSubView = (nextDate: string, nextView: LedgerSubView) => {
    if (nextDate === selectedDate && nextView === subView) return;
    pushBackSnapshot();
    setCalendarRestoreScroll(null);
    setPendingScrollRestore(null);
    setSelectedDate(nextDate);
    setSubView(nextView);
  };

  const handleGoBack = () => {
    const cur = backStackRef.current;
    if (cur.length === 0) return;
    const target = cur[cur.length - 1];
    const nextStack = cur.slice(0, -1);
    backStackRef.current = nextStack;
    setBackStack(nextStack);

    // Cancel any entry highlight auto-scroll so restored scroll position wins.
    setHighlightedEntryId(null);

    const nonce = ++restoreScrollNonceRef.current;
    setSelectedDate(target.selectedDate);
    setSubView(target.subView);
    setCalendarRange(target.calendarRange);
    setAnalyticsRange(target.analyticsRange);
    setListFilterCat(target.listFilterCat);

    if (target.subView === 'calendar' || target.subView === 'split') {
      setCalendarRestoreScroll({
        nonce,
        top: target.calendarScrollTop,
        left: target.calendarScrollLeft,
      });
    } else {
      setCalendarRestoreScroll(null);
    }

    setPendingScrollRestore({
      nonce,
      windowScrollY: target.windowScrollY,
      splitListScrollTop: target.splitListScrollTop,
      splitOuterScrollTop: target.splitOuterScrollTop,
    });
  };

  useEffect(() => {
    if (!pendingScrollRestore) return;
    const { nonce, windowScrollY, splitListScrollTop, splitOuterScrollTop } = pendingScrollRestore;
    let cancelled = false;
    let frame = 0;
    let rafId = 0;
    const cancel = () => {
      cancelled = true;
      if (rafId) window.cancelAnimationFrame(rafId);
      setPendingScrollRestore((cur) => (cur?.nonce === nonce ? null : cur));
    };
    const cleanup = () => {
      window.removeEventListener('wheel', cancel);
      window.removeEventListener('touchstart', cancel);
      window.removeEventListener('pointerdown', cancel);
    };
    const apply = () => {
      if (cancelled) return;
      const splitListEl = document.querySelector<HTMLElement>('[data-ledger-scroll="split-list"]');
      const splitOuterEl = document.querySelector<HTMLElement>('[data-ledger-scroll="split-outer"]');

      let done = true;
      if (windowScrollY > 0 || Math.abs((window.scrollY || 0) - windowScrollY) > 2) {
        window.scrollTo({ top: windowScrollY, behavior: 'auto' });
        const maxWin = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
        if (maxWin < windowScrollY || Math.abs(window.scrollY - windowScrollY) > 2) {
          done = false;
        }
      }
      if (splitOuterEl) {
        splitOuterEl.scrollTop = splitOuterScrollTop;
        const maxOuter = Math.max(0, splitOuterEl.scrollHeight - splitOuterEl.clientHeight);
        if (maxOuter < splitOuterScrollTop || Math.abs(splitOuterEl.scrollTop - splitOuterScrollTop) > 2) {
          done = false;
        }
      }
      if (splitListEl) {
        splitListEl.scrollTop = splitListScrollTop;
        const maxList = Math.max(0, splitListEl.scrollHeight - splitListEl.clientHeight);
        if (maxList < splitListScrollTop || Math.abs(splitListEl.scrollTop - splitListScrollTop) > 2) {
          done = false;
        }
      }

      frame += 1;
      if (frame < 24 && (!done || frame < 3)) {
        rafId = window.requestAnimationFrame(apply);
      } else {
        cleanup();
        setPendingScrollRestore((cur) => (cur?.nonce === nonce ? null : cur));
      }
    };
    window.addEventListener('wheel', cancel, { passive: true });
    window.addEventListener('touchstart', cancel, { passive: true });
    window.addEventListener('pointerdown', cancel, { passive: true });
    rafId = window.requestAnimationFrame(apply);
    return () => {
      cancelled = true;
      if (rafId) window.cancelAnimationFrame(rafId);
      cleanup();
    };
  }, [pendingScrollRestore]);

  const previousSnapshot = backStack.length > 0 ? backStack[backStack.length - 1] : null;
  const backButtonTitle = useMemo(() => {
    if (!previousSnapshot) return 'Back (no previous view yet)';
    const viewLabel = SUBVIEW_LABELS[previousSnapshot.subView];
    const dateLabel =
      previousSnapshot.selectedDate === todayStr
        ? 'Today'
        : (() => {
            const p = parseISO(previousSnapshot.selectedDate);
            return Number.isNaN(p.getTime()) ? previousSnapshot.selectedDate : format(p, 'MMM d');
          })();
    return `Back to ${viewLabel} (${dateLabel})`;
  }, [previousSnapshot, todayStr]);
  const [showCatManager, setShowCatManager] = useState(false);
  const [showImportModal, setShowImportModal] = useState(false);
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  // Undo safety net (Ledger-scoped)
  const [undoStack, setUndoStack] = useState<UndoSnapshot[]>([]);
  const [activeUndoId, setActiveUndoId] = useState<number | null>(null);
  const undoTimerRef = useRef<number | null>(null);

  // List review search, missing-field toggles, bulk selection & cross-view highlight
  const [listSearch, setListSearch] = useState('');
  const [listOnlyMissingOutput, setListOnlyMissingOutput] = useState(false);
  const [listOnlyUnbound, setListOnlyUnbound] = useState(false);
  const [selectedRowIds, setSelectedRowIds] = useState<Set<string>>(() => new Set());
  const lastSelectedRowIdRef = useRef<string | null>(null);
  const [bulkCatAnchor, setBulkCatAnchor] = useState<HTMLElement | null>(null);
  const [highlightedEntryId, setHighlightedEntryId] = useState<string | null>(null);
  const [calendarQuickCreateNonce, setCalendarQuickCreateNonce] = useState(0);

  // Quick-add point state
  const [newTimeInput, setNewTimeInput] = useState<string>(() => format(new Date(), 'HH:mm'));
  const [newEventInput, setNewEventInput] = useState<string>('');
  const newTimeInputRef = useRef<HTMLInputElement | null>(null);
  const newEventInputRef = useRef<HTMLInputElement | null>(null);
  const trailingEventInputRef = useRef<HTMLInputElement | null>(null);
  const [newCatId, setNewCatId] = useState<string | null>(null);
  const [newTagId, setNewTagId] = useState<string | undefined>(undefined);
  const [newTagAutoAssigned, setNewTagAutoAssigned] = useState<boolean>(false);
  const [newOutputInput, setNewOutputInput] = useState<string>('');
  const [newExpeditionId, setNewExpeditionId] = useState<string>('');
  const [newEntryKind, setNewEntryKind] = useState<LedgerEntryKind>('focus');
  const [showNewOutputInput, setShowNewOutputInput] = useState(false);
  const [showNewCatPicker, setShowNewCatPicker] = useState(false);
  const [showNewKindPicker, setShowNewKindPicker] = useState(false);
  const newCatBtnRef = useRef<HTMLButtonElement | null>(null);
  const newKindBtnRef = useRef<HTMLButtonElement | null>(null);

  // Inline editing & row tag/category/mode popovers
  const [editingTimeRowId, setEditingTimeRowId] = useState<string | null>(null);
  const [editingTimeVal, setEditingTimeVal] = useState<string>('');
  const [editingEventRowId, setEditingEventRowId] = useState<string | null>(null);
  const [editingEventVal, setEditingEventVal] = useState<string>('');
  const [editingNoteRowId, setEditingNoteRowId] = useState<string | null>(null);
  const [editingNoteVal, setEditingNoteVal] = useState<string>('');
  const [editingOutputRowId, setEditingOutputRowId] = useState<string | null>(null);
  const [editingOutputVal, setEditingOutputVal] = useState<string>('');
  const [editingTrailingCell, setEditingTrailingCell] = useState<'time' | 'event' | null>(null);
  const [editingTrailingTimeVal, setEditingTrailingTimeVal] = useState<string>('');
  const [editingTrailingEventVal, setEditingTrailingEventVal] = useState<string>('');
  const [fillingGapAfterId, setFillingGapAfterId] = useState<string | null>(null);
  const [fillingGapVal, setFillingGapVal] = useState<string>('');
  const pendingFillGapAfterIdRef = useRef<string | null>(null);
  const lastHandledNavNonceRef = useRef<number | null>(null);
  const skipInlineBlurRef = useRef(false);
  const [rowPicker, setRowPicker] = useState<{ entryId: string; anchor: HTMLElement } | null>(null);
  const [rowKindPicker, setRowKindPicker] = useState<{ entryId: string; anchor: HTMLElement } | null>(null);
  const [liveControlAnchor, setLiveControlAnchor] = useState<HTMLElement | null>(null);

  // Split modal
  const [splitTarget, setSplitTarget] = useState<LedgerEntry | null>(null);
  const [splitSegments, setSplitSegments] = useState<SplitDraftSegment[]>([]);
  const [splitBoundaryDraft, setSplitBoundaryDraft] = useState<{
    segmentId: string;
    value: string;
  } | null>(null);
  const [splitPicker, setSplitPicker] = useState<{ segmentId: string; anchor: HTMLElement } | null>(
    null
  );
  useScrollLock(!!splitTarget);

  // Day ribbon hover label
  const [hoveredRibbonSeg, setHoveredRibbonSeg] = useState<{
    span: string;
    event: string;
    mins: number;
    catName: string;
  } | null>(null);
  const [hoveredGapMerge, setHoveredGapMerge] = useState<{
    rowKey: string;
    dir: 'up' | 'down';
  } | null>(null);

  const categories = useMemo(() => getActiveLedgerCategories(state), [state.ledgerCategories]);
  const activeCategories = useMemo(() => categories.filter((c) => !c.archived), [categories]);

  // Drop a restored category filter that no longer exists in Ledger categories.
  useEffect(() => {
    if (listFilterCat === 'all' || listFilterCat === 'untagged') return;
    if (!categories.some((c) => c.id === listFilterCat)) setListFilterCat('all');
  }, [categories, listFilterCat]);
  const tags = useMemo(() => (state.tags || []).filter((t) => !t.archived), [state.tags]);
  const entries = useMemo(() => state.ledgerEntries || [], [state.ledgerEntries]);

  const timerMode = useTimerStore((s) => s.timerMode);
  const stopwatch = useTimerStore((s) => s.stopwatch);
  const pausedAt = useTimerStore((s) => s.pausedAt);
  const runStartTime = useTimerStore((s) => s.runStartTime);
  const studyNote = useTimerStore((s) => s.studyNote);
  const pauseReason = useTimerStore((s) => s.pauseReason);
  const sessionNotes = useTimerStore((s) => s.sessionNotes);

  const hasActiveTimer =
    isResting ||
    isRestOvertime ||
    (timerMode === 'stopwatch' && stopwatch.isRunning) ||
    (timerMode === 'countdown' && (isTimerActive || pausedAt !== null) && runStartTime !== null);

  const [liveNowMs, setLiveNowMs] = useState<number>(() => Date.now());
  useEffect(() => {
    if (!hasActiveTimer) return;
    setLiveNowMs(Date.now());
    const id = window.setInterval(() => setLiveNowMs(Date.now()), 10_000);
    return () => window.clearInterval(id);
  }, [
    hasActiveTimer,
    isResting,
    isRestOvertime,
    activeRestStartMs,
    timerMode,
    stopwatch.isRunning,
    stopwatch.isPaused,
    stopwatch.segmentStartMs,
    stopwatch.pauseStartMs,
    isTimerActive,
    pausedAt,
    runStartTime,
  ]);

  const liveTimerEntries = useMemo(
    () =>
      buildLiveTimerLedgerEntries({
        timerMode,
        isTimerActive,
        isResting,
        isRestOvertime,
        activeRestStartMs,
        stopwatch,
        runStartTime,
        pausedAt,
        currentDungeonId: state.currentDungeonId,
        studyNote,
        pauseReason,
        sessionNotes,
        dungeons,
        majorDungeons,
        tags,
        categories,
        timeSettings: state.timeSettings,
        nowMs: liveNowMs,
      }),
    [
      timerMode,
      isTimerActive,
      isResting,
      isRestOvertime,
      activeRestStartMs,
      stopwatch,
      runStartTime,
      pausedAt,
      state.currentDungeonId,
      studyNote,
      pauseReason,
      sessionNotes,
      dungeons,
      majorDungeons,
      tags,
      categories,
      state.timeSettings,
      liveNowMs,
    ]
  );

  const displayEntries = useMemo(
    () =>
      liveTimerEntries.length > 0
        ? sortLedgerEntries([...entries, ...liveTimerEntries])
        : entries,
    [entries, liveTimerEntries]
  );

  const catMap = useMemo(() => new Map(categories.map((c) => [c.id, c])), [categories]);
  const tagMap = useMemo(() => new Map(tags.map((t) => [t.id, t])), [tags]);

  const tagRegistryUsage = useMemo(
    () =>
      showCatManager
        ? computeTagUsage({
            majorDungeons,
            dungeons,
            todayTodos: state.todayTodos,
            history: state.history,
            ledgerEntries: state.ledgerEntries,
            ledgerFavorites: state.ledgerFavorites,
          })
        : {},
    [
      showCatManager,
      majorDungeons,
      dungeons,
      state.todayTodos,
      state.history,
      state.ledgerEntries,
      state.ledgerFavorites,
    ]
  );
  const dungeonNameMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const d of dungeons) map.set(d.id, d.name);
    for (const m of majorDungeons) map.set(m.id, m.name);
    return map;
  }, [dungeons, majorDungeons]);
  const resolvedAnalyticsEntries = useMemo(
    () =>
      subView === 'analytics'
        ? entries.map((e) => {
            const boundName = e.dungeonId ? dungeonNameMap.get(e.dungeonId) : undefined;
            return boundName ? { ...e, event: boundName } : e;
          })
        : [],
    [subView, entries, dungeonNameMap]
  );

  const dayEntries = useMemo(
    () =>
      sortLedgerEntries(
        displayEntries.filter((e) => {
          const effectiveDay =
            e.settlementDate ||
            (e.startedAt ? getSettlementDay(new Date(e.startedAt), state.timeSettings) : '');
          return effectiveDay === selectedDate;
        })
      ),
    [displayEntries, selectedDate, state.timeSettings]
  );

  // List-only chronological projection: adds Fell asleep (at bedtime on start day)
  // and Wake up (at wake time on wake-up day) bookends for overnight/primary sleep.
  const dayListRows = useMemo(
    () => buildLedgerListRowsForDay(displayEntries, selectedDate, categories, state.timeSettings),
    [displayEntries, selectedDate, categories, state.timeSettings]
  );

  // Apply external jump requests (e.g. from End of the Day gap audit or Stats)
  useEffect(() => {
    if (!navigationRequest || navigationRequest.nonce === lastHandledNavNonceRef.current) return;
    lastHandledNavNonceRef.current = navigationRequest.nonce;
    const targetSubView: LedgerSubView = navigationRequest.subView || 'entries';
    const nextDate = isValidDateStr(navigationRequest.dateStr)
      ? navigationRequest.dateStr
      : selectedDate;
    if (nextDate !== selectedDate || targetSubView !== subView) {
      pushBackSnapshot();
      setCalendarRestoreScroll(null);
      setPendingScrollRestore(null);
    }
    if (isValidDateStr(navigationRequest.dateStr)) {
      setSelectedDate(navigationRequest.dateStr);
    }
    setSubView(targetSubView);
    if (navigationRequest.highlightEntryId || navigationRequest.openFillGapForEntryId) {
      setListFilterCat('all');
      setListSearch('');
      setListOnlyMissingOutput(false);
      setListOnlyUnbound(false);
    }
    if (navigationRequest.openFillGapForEntryId && targetSubView === 'entries') {
      pendingFillGapAfterIdRef.current = navigationRequest.openFillGapForEntryId;
      setFillingGapAfterId(navigationRequest.openFillGapForEntryId);
      setFillingGapVal('');
    }
    if (navigationRequest.highlightEntryId && targetSubView === 'entries') {
      const targetId = navigationRequest.highlightEntryId;
      setHighlightedEntryId(targetId);
      window.setTimeout(() => {
        setHighlightedEntryId((cur) => (cur === targetId ? null : cur));
      }, 2800);
    }
  }, [navigationRequest]);

  // Clear row selection and inline editors when switching days or leaving list view
  useEffect(() => {
    setSelectedRowIds(new Set());
    lastSelectedRowIdRef.current = null;
    setBulkCatAnchor(null);
    setRowKindPicker(null);
    setEditingTrailingCell(null);
    if (pendingFillGapAfterIdRef.current && (subView === 'entries' || subView === 'split')) {
      setFillingGapAfterId(pendingFillGapAfterIdRef.current);
      setFillingGapVal('');
      pendingFillGapAfterIdRef.current = null;
    } else {
      setFillingGapAfterId(null);
    }
  }, [selectedDate, subView]);

  const normalizedListSearch = listSearch.trim().toLowerCase();

  const filteredDayListRows = useMemo(() => {
    return dayListRows.filter((row) => {
      const e = row.entry;
      if (listFilterCat === 'untagged') {
        if (e.categoryId || e.isPause) return false;
      } else if (listFilterCat !== 'all') {
        if (e.categoryId !== listFilterCat) return false;
      }
      if (listOnlyMissingOutput) {
        if (e.isPause || (e.output && e.output.trim())) return false;
      }
      if (listOnlyUnbound) {
        if (e.isPause || e.dungeonId || !isLedgerEntryBindingAllowed(e, categories)) return false;
      }
      if (normalizedListSearch) {
        const boundName = e.dungeonId ? dungeonNameMap.get(e.dungeonId) || '' : '';
        const catName = e.categoryId ? catMap.get(e.categoryId)?.name || '' : '';
        const tagName = e.tagId ? tagMap.get(e.tagId)?.name || '' : '';
        const kindLabel = getLedgerEntryKind(e);
        const roleLabel =
          row.role === 'sleep-end' ? 'wake up' : row.role === 'sleep-start' ? 'fell asleep sleep' : '';
        const haystack = `${e.event} ${boundName} ${e.note || ''} ${e.output || ''} ${catName} ${tagName} ${kindLabel} ${roleLabel}`.toLowerCase();
        if (!haystack.includes(normalizedListSearch)) return false;
      }
      return true;
    });
  }, [
    dayListRows,
    listFilterCat,
    listOnlyMissingOutput,
    listOnlyUnbound,
    normalizedListSearch,
    categories,
    dungeonNameMap,
    catMap,
    tagMap,
  ]);

  const filteredDayEntries = useMemo(
    () => filteredDayListRows.map((r) => r.entry),
    [filteredDayListRows]
  );

  const dayCategoryCounts = useMemo(() => {
    const counts = new Map<string, number>();
    let untagged = 0;
    let missingOutput = 0;
    let unbound = 0;
    for (const e of dayEntries) {
      if (e.isPause) continue;
      if (!e.categoryId) {
        untagged += 1;
      } else {
        counts.set(e.categoryId, (counts.get(e.categoryId) || 0) + 1);
      }
      if (!e.output || !e.output.trim()) missingOutput += 1;
      if (!e.dungeonId && isLedgerEntryBindingAllowed(e, categories)) unbound += 1;
    }
    return { counts, untagged, missingOutput, unbound };
  }, [dayEntries, categories]);

  const effectiveNowMs = hasActiveTimer ? liveNowMs : Date.now();

  const nextDayFirstStartMs = useMemo(() => {
    const parsed = parseISO(selectedDate);
    if (Number.isNaN(parsed.getTime())) return null;
    const nextDayStr = format(addDays(parsed, 1), 'yyyy-MM-dd');
    let earliest: number | null = null;
    for (const e of displayEntries) {
      const effectiveDay =
        e.settlementDate ||
        (e.startedAt ? getSettlementDay(new Date(e.startedAt), state.timeSettings) : '');
      if (effectiveDay !== nextDayStr) continue;
      const ms = new Date(e.startedAt).getTime();
      if (Number.isFinite(ms) && (earliest === null || ms < earliest)) {
        earliest = ms;
      }
    }
    return earliest;
  }, [displayEntries, selectedDate, state.timeSettings]);

  const trailingEndAnchor = useMemo(
    () =>
      getTrailingEndAnchor(dayEntries, selectedDate, {
        timeSettings: state.timeSettings,
        categories,
        nextDayFirstStartMs,
      }),
    [dayEntries, selectedDate, state.timeSettings, categories, nextDayFirstStartMs]
  );

  const lastDayListRow = dayListRows.length > 0 ? dayListRows[dayListRows.length - 1] : null;
  const lastFilteredListRow =
    filteredDayListRows.length > 0 ? filteredDayListRows[filteredDayListRows.length - 1] : null;
  const showTrailingEndAnchor = Boolean(
    trailingEndAnchor &&
      lastDayListRow?.role !== 'sleep-start' &&
      lastFilteredListRow &&
      lastFilteredListRow.role === 'normal' &&
      lastFilteredListRow.entry.id === trailingEndAnchor.sourceEntryId
  );

  const dayListRowAnomalies = useMemo(
    () => detectLedgerListRowAnomalies(dayListRows, effectiveNowMs, state.timeSettings),
    [dayListRows, effectiveNowMs, state.timeSettings]
  );

  const dayAnomalies = useMemo(
    () => detectLedgerDayAnomalies(dayEntries, effectiveNowMs, state.timeSettings),
    [dayEntries, effectiveNowMs, state.timeSettings]
  );

  const dayGapSummary = useMemo(() => {
    let gapCount = 0;
    let totalGapMinutes = 0;
    let overlapCount = 0;
    let firstGapEntryId: string | null = null;
    for (const anomaly of dayAnomalies.values()) {
      if (anomaly.kind === 'gap') {
        gapCount += 1;
        totalGapMinutes += anomaly.diffMinutes;
        if (!firstGapEntryId) firstGapEntryId = anomaly.afterEntryId;
      } else {
        overlapCount += 1;
        if (!firstGapEntryId) firstGapEntryId = anomaly.afterEntryId;
      }
    }
    return { gapCount, totalGapMinutes, overlapCount, firstGapEntryId };
  }, [dayAnomalies]);

  const dayStats = useMemo(
    () =>
      computeDayLedgerStats(
        displayEntries,
        categories,
        selectedDate,
        effectiveNowMs,
        state.timeSettings
      ),
    [displayEntries, categories, selectedDate, effectiveNowMs, state.timeSettings]
  );

  const dateIndicators = useMemo(() => {
    const map: Record<string, { highlight?: boolean; star?: boolean }> = {};
    for (const e of entries) {
      if (!map[e.settlementDate]) {
        map[e.settlementDate] = { highlight: true };
      }
      if (e.output && e.output.trim()) {
        map[e.settlementDate] = { highlight: true, star: true };
      }
    }
    return map;
  }, [entries]);

  const dayRibbonSegments = useMemo(() => {
    if (dayEntries.length === 0) return [];
    const [y, m, d] = selectedDate.split('-').map(Number);
    const dayStartMs = new Date(y, m - 1, d, dayStartHour, 0, 0, 0).getTime();

    const segments: Array<{
      id: string;
      leftPct: number;
      widthPct: number;
      hex: string;
      dimmed: boolean;
      span: string;
      event: string;
      mins: number;
      catName: string;
    }> = [];

    for (const e of dayEntries) {
      const sMs = new Date(e.startedAt).getTime();
      const mins = getEntryDurationMinutes(e, effectiveNowMs, state.timeSettings);
      if (mins <= 0) continue;
      const rawStart = (sMs - dayStartMs) / 60_000;
      const rawEnd = rawStart + mins;
      const visStart = Math.max(0, rawStart);
      const visEnd = Math.min(1440, rawEnd);
      if (visEnd <= visStart) continue;

      const cat = e.categoryId ? catMap.get(e.categoryId) : undefined;
      const hex = getCalendarTone(cat?.color).bar;
      const dimmed =
        listFilterCat !== 'all' &&
        (listFilterCat === 'untagged' ? Boolean(e.categoryId) : e.categoryId !== listFilterCat);
      const boundName = e.dungeonId ? dungeonNameMap.get(e.dungeonId) : undefined;
      const span = `${formatIsoToHHMM(e.startedAt)}–${formatIsoToHHMM(e.endedAt)}`;
      const eventName = boundName || e.event;
      const catName = cat ? cat.name : 'Uncategorized';

      segments.push({
        id: e.id,
        leftPct: (visStart / 1440) * 100,
        widthPct: Math.max(0.45, ((visEnd - visStart) / 1440) * 100),
        hex,
        dimmed,
        span,
        event: eventName,
        mins,
        catName,
      });
    }

    return segments;
  }, [dayEntries, selectedDate, dayStartHour, catMap, dungeonNameMap, listFilterCat, state.timeSettings, effectiveNowMs, paletteMode]);

  const ribbonTicks = useMemo(() => {
    const fmt = (offsetH: number) => {
      const totalH = dayStartHour + offsetH;
      if (dayStartHour === 0 && offsetH === 24) return '24:00';
      const hh = String(totalH % 24).padStart(2, '0');
      return totalH >= 24 ? `${hh}:00+1` : `${hh}:00`;
    };
    return [0, 6, 12, 18, 24].map(fmt);
  }, [dayStartHour]);

  const ribbonMidnightPct = dayStartHour > 0 ? ((24 - dayStartHour) / 24) * 100 : null;
  const newTimeIsNextDay = useMemo(() => {
    const ts = state.timeSettings;
    if (!ts || !(ts.night.start > ts.night.end)) return false;
    const trimmed = newTimeInput.trim();
    if (!trimmed) return false;
    const head = trimmed.split(/\s*[-–—~]\s*/)[0];
    const parsed = parseClockInput(head);
    if (!parsed) return false;
    const h = Number(parsed.split(':')[0]);
    return Number.isFinite(h) && h < ts.night.end;
  }, [newTimeInput, state.timeSettings]);

  const showToast = (msg: string) => {
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    setToastMsg(msg);
    toastTimerRef.current = window.setTimeout(() => {
      setToastMsg((cur) => (cur === msg ? null : cur));
    }, 3200);
  };

  const openLiveEntryControl = (anchor?: HTMLElement | null) => {
    if (anchor) {
      setLiveControlAnchor(anchor);
      return;
    }
    showToast('Active timer entry — edit or stop it in the top timer bar.');
  };

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
      if (undoTimerRef.current) window.clearTimeout(undoTimerRef.current);
    };
  }, []);

  const entriesRef = useRef<LedgerEntry[]>(entries);
  entriesRef.current = entries;
  const historyRef = useRef<StudySession[]>(state.history || []);
  historyRef.current = state.history || [];

  const commitEntriesWithUndo = (
    label: string,
    updater: (prev: LedgerEntry[]) => LedgerEntry[]
  ) => {
    const prevEntries = entriesRef.current;
    const prevHistory = historyRef.current;
    const nextEntries = updater(prevEntries);
    if (nextEntries === prevEntries) return;
    entriesRef.current = nextEntries;
    const snapId = ++undoSnapshotSeq;
    setUndoStack((prev) => [...prev.slice(-19), { id: snapId, label, prevEntries, prevHistory }]);
    setActiveUndoId(snapId);
    setToastMsg(null);
    if (undoTimerRef.current) window.clearTimeout(undoTimerRef.current);
    undoTimerRef.current = window.setTimeout(() => {
      setActiveUndoId((cur) => (cur === snapId ? null : cur));
    }, 6000);
    setState((prev) => ({
      ...prev,
      ledgerEntries: nextEntries,
      lastUpdated: new Date().toISOString(),
    }));
  };

  const handleUndo = () => {
    if (undoStack.length === 0) return;
    const top = undoStack[undoStack.length - 1];
    setUndoStack((prev) => prev.slice(0, -1));
    setActiveUndoId(null);
    if (undoTimerRef.current) window.clearTimeout(undoTimerRef.current);
    entriesRef.current = top.prevEntries;
    if (onRestoreUndoSnapshot) {
      onRestoreUndoSnapshot(top.prevEntries, top.prevHistory);
    } else {
      setState((prev) => ({
        ...prev,
        ledgerEntries: top.prevEntries,
        lastUpdated: new Date().toISOString(),
      }));
    }
    showToast(`Undid: ${top.label}`);
  };

  const handleCreateTagInline = (
    name: string,
    color: TagColor,
    categoryId?: string | null
  ): Tag | null => {
    const trimmed = name.trim();
    if (!trimmed) return null;
    const existing = (state.tags || []).find(
      (t) => !t.archived && t.name.trim().toLowerCase() === trimmed.toLowerCase()
    );
    if (existing) return existing;
    const created: Tag = {
      id: `tag_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      name: trimmed,
      color,
      categoryId: categoryId || undefined,
    };
    setState((prev) => ({
      ...prev,
      tags: [...(prev.tags || []), created],
      lastUpdated: new Date().toISOString(),
    }));
    return created;
  };

  const handleSaveTagRegistry = (nextTags: Tag[], nextCategories: LedgerCategory[]) => {
    const prevTags = (state.tags || []).filter(
      (t): t is Tag => Boolean(t && typeof t === 'object' && typeof t.id === 'string' && typeof t.name === 'string')
    );
    const migrator = createTagRegistryMigrator({
      prevTags,
      prevCategories: categories,
      nextTags,
      nextCategories,
    });

    setMajorDungeons?.((prev) => migrator.migrateMajorDungeons(prev));
    setDungeons?.((prev) => migrator.migrateDungeons(prev));
    setState((prev) => ({
      ...prev,
      tags: nextTags,
      ledgerCategories: nextCategories,
      todayTodos: migrator.migrateTodayTodos(prev.todayTodos || []),
      history: migrator.migrateHistory(prev.history || []),
      ledgerEntries: migrator.migrateLedgerEntries(prev.ledgerEntries || []),
      ledgerFavorites: migrator.migrateLedgerFavorites(prev.ledgerFavorites || []),
      lastUpdated: new Date().toISOString(),
    }));

    const store = useTimerStore.getState();
    const sw = store.stopwatch;
    const migratedStopwatch = migrator.migrateStopwatch({
      categoryId: sw.categoryId ?? null,
      tagId: sw.tagId,
    });
    if (
      migratedStopwatch.categoryId !== (sw.categoryId ?? null) ||
      migratedStopwatch.tagId !== sw.tagId
    ) {
      store.patchStopwatch({
        categoryId: migratedStopwatch.categoryId,
        tagId: migratedStopwatch.tagId,
      });
    }
    showToast('Saved tag registry.');
  };

  const updateEntries = (updater: (prev: LedgerEntry[]) => LedgerEntry[]) => {
    const nextEntries = updater(entriesRef.current);
    if (nextEntries === entriesRef.current) return;
    entriesRef.current = nextEntries;
    setState((prev) => ({
      ...prev,
      ledgerEntries: nextEntries,
      lastUpdated: new Date().toISOString(),
    }));
  };

  const calendarDays = useMemo(
    () => getCalendarDays(selectedDate, calendarRange),
    [selectedDate, calendarRange]
  );

  const handleShiftDate = (delta: number) => {
    if (subView === 'calendar' || subView === 'split') {
      navigateDate((cur) => shiftCalendarAnchor(cur, calendarRange, delta > 0 ? 1 : -1));
      return;
    }
    if (subView === 'analytics' && (analyticsRange === 'this_week' || analyticsRange === 'last_week')) {
      navigateDate((cur) => shiftCalendarAnchor(cur, '7d', delta > 0 ? 1 : -1));
      return;
    }
    const base = parseISO(selectedDate);
    const next = delta > 0 ? addDays(base, delta) : subDays(base, Math.abs(delta));
    navigateDate(format(next, 'yyyy-MM-dd'));
  };

  const handleSaveCalendarBlockEdit = (
    entryId: string,
    patch: Partial<LedgerEntry>,
    range?: { startMs: number; endMs: number | undefined }
  ) => {
    commitEntriesWithUndo('Edited time block', (prev) => {
      const patched = prev.map((e) => {
        if (e.id !== entryId) return e;
        const nextEntry: LedgerEntry = { ...e, ...patch };
        if ('categoryId' in patch && nextEntry.endedAt) {
          nextEntry.settlementDate = getLedgerEntrySettlementDate(
            nextEntry,
            categories,
            state.timeSettings
          );
        }
        return nextEntry;
      });
      if (!range) return patched;
      return updateCalendarEntryRange(
        patched,
        entryId,
        range.startMs,
        range.endMs,
        state.timeSettings,
        categories
      );
    });
  };

  const handleResizeCalendarEntry = (
    entryId: string,
    newStartMs: number,
    newEndMs: number | undefined
  ) => {
    commitEntriesWithUndo('Resized time block', (prev) =>
      updateCalendarEntryRange(prev, entryId, newStartMs, newEndMs, state.timeSettings, categories)
    );
  };

  const handleMoveCalendarEntry = (entryId: string, newStartMs: number) => {
    commitEntriesWithUndo('Moved time block', (prev) =>
      moveCalendarEntry(prev, entryId, newStartMs, state.timeSettings, categories)
    );
  };

  const handleCreateCalendarInterval = (draft: {
    startMs: number;
    endMs: number;
    event: string;
    categoryId: string | null;
    tagId?: string;
    dungeonId?: string;
    output?: string;
    note?: string;
    entryKind?: LedgerEntryKind;
  }) => {
    commitEntriesWithUndo('Added time block', (prev) =>
      createCalendarIntervalEntry(prev, {
        ...draft,
        timeSettings: state.timeSettings,
        categories,
      }).entries
    );
  };

  const handleDuplicateEntry = (entryId: string) => {
    commitEntriesWithUndo('Duplicated time block', (prev) => {
      const res = duplicateCalendarEntry(prev, entryId, Date.now(), state.timeSettings, categories);
      return res.created ? res.entries : prev;
    });
  };

  const handleMergeEntries = (
    targetIds: string[],
    options?: { preferredPrimaryId?: string; label?: string }
  ) => {
    if (targetIds.length < 2) return;
    const count = targetIds.length;
    commitEntriesWithUndo(options?.label || `Merged ${count} blocks`, (prev) => {
      const res = mergeLedgerEntries(prev, targetIds, state.timeSettings, categories, {
        preferredPrimaryId: options?.preferredPrimaryId,
      });
      return res.merged ? res.entries : prev;
    });
    setSelectedRowIds(new Set());
  };

  const handleBulkDelete = () => {
    if (selectedRowIds.size === 0) return;
    const ids = new Set(selectedRowIds);
    const count = ids.size;
    commitEntriesWithUndo(
      `Deleted ${count} ${count === 1 ? 'entry' : 'entries'}`,
      (prev) => prev.filter((e) => !ids.has(e.id))
    );
    setSelectedRowIds(new Set());
  };

  const handleBulkClassify = (next: { categoryId: string | null; tagId?: string }) => {
    if (selectedRowIds.size === 0) return;
    const ids = new Set(selectedRowIds);
    const count = ids.size;
    commitEntriesWithUndo(
      `Classified ${count} ${count === 1 ? 'entry' : 'entries'}`,
      (prev) =>
        prev.map((e) => {
          if (!ids.has(e.id)) return e;
          const updated: LedgerEntry = { ...e, categoryId: next.categoryId, tagId: next.tagId };
          if (updated.endedAt) {
            updated.settlementDate = getLedgerEntrySettlementDate(
              updated,
              categories,
              state.timeSettings
            );
          }
          return updated;
        })
    );
    setBulkCatAnchor(null);
  };

  const handleSetEntryKind = (entryId: string, nextKind: LedgerEntryKind) => {
    const label = nextKind === 'focus' ? 'Focus' : nextKind === 'rest' ? 'Rest' : 'Pause';
    commitEntriesWithUndo(`Marked as ${label}`, (prev) =>
      prev.map((e) => (e.id === entryId ? { ...e, ...buildLedgerEntryKindPatch(e, nextKind) } : e))
    );
  };

  const handleBulkSetKind = (nextKind: LedgerEntryKind) => {
    if (selectedRowIds.size === 0) return;
    const ids = new Set(selectedRowIds);
    const count = ids.size;
    const label = nextKind === 'focus' ? 'Focus' : nextKind === 'rest' ? 'Rest' : 'Pause';
    commitEntriesWithUndo(
      `Marked ${count} ${count === 1 ? 'entry' : 'entries'} as ${label}`,
      (prev) =>
        prev.map((e) => (ids.has(e.id) ? { ...e, ...buildLedgerEntryKindPatch(e, nextKind) } : e))
    );
  };

  const handleBulkBindExpedition = (selection: { id: string; name: string }) => {
    if (selectedRowIds.size === 0) return;
    const ids = new Set(selectedRowIds);
    const count = ids.size;
    commitEntriesWithUndo(
      selection.id
        ? `Bound ${count} ${count === 1 ? 'entry' : 'entries'} to ${selection.name}`
        : `Cleared expedition on ${count} ${count === 1 ? 'entry' : 'entries'}`,
      (prev) =>
        prev.map((e) => {
          if (!ids.has(e.id) || e.isPause) return e;
          if (!selection.id) return { ...e, dungeonId: undefined };
          if (!isLedgerEntryBindingAllowed(e, categories)) return e;
          return { ...e, dungeonId: selection.id, event: selection.name };
        })
    );
  };

  const toggleRowSelection = (entryId: string, shiftKey: boolean) => {
    if (isLiveTimerLedgerEntry(entryId)) return;
    setSelectedRowIds((prev) => {
      const next = new Set(prev);
      if (shiftKey && lastSelectedRowIdRef.current) {
        const startIdx = filteredDayEntries.findIndex((e) => e.id === lastSelectedRowIdRef.current);
        const endIdx = filteredDayEntries.findIndex((e) => e.id === entryId);
        if (startIdx >= 0 && endIdx >= 0) {
          const [lo, hi] = startIdx < endIdx ? [startIdx, endIdx] : [endIdx, startIdx];
          for (let i = lo; i <= hi; i++) {
            if (!isLiveTimerLedgerEntry(filteredDayEntries[i])) {
              next.add(filteredDayEntries[i].id);
            }
          }
          lastSelectedRowIdRef.current = entryId;
          return next;
        }
      }
      if (next.has(entryId)) next.delete(entryId);
      else next.add(entryId);
      lastSelectedRowIdRef.current = entryId;
      return next;
    });
  };

  const focusListCell = (
    entry: LedgerEntry,
    cell: EditableListCell,
    anchor?: HTMLElement | null,
    opts?: { rowKey?: string; role?: LedgerListRowRole; anchorIso?: string }
  ) => {
    if (isLiveTimerLedgerEntry(entry)) {
      openLiveEntryControl(anchor);
      return;
    }
    const targetKey = opts?.rowKey || entry.id;
    skipInlineBlurRef.current = false;
    setEditingTrailingCell(null);
    setEditingTimeRowId(cell === 'time' ? targetKey : null);
    if (cell === 'time') {
      const iso =
        opts?.anchorIso ||
        (opts?.role === 'sleep-end' ? entry.endedAt || entry.startedAt : entry.startedAt);
      setEditingTimeVal(formatIsoToHHMM(iso));
    }
    setEditingEventRowId(cell === 'event' ? entry.id : null);
    if (cell === 'event') setEditingEventVal(entry.event);
    setEditingNoteRowId(cell === 'note' ? entry.id : null);
    if (cell === 'note') setEditingNoteVal(entry.note || '');
    setEditingOutputRowId(cell === 'output' ? entry.id : null);
    if (cell === 'output') setEditingOutputVal(entry.output || '');
  };

  const clearListCellEditing = () => {
    setEditingTimeRowId(null);
    setEditingEventRowId(null);
    setEditingNoteRowId(null);
    setEditingOutputRowId(null);
    setEditingTrailingCell(null);
  };

  const commitInlineTextEdit = (
    entry: LedgerEntry,
    cell: 'event' | 'note' | 'output',
    rawVal: string
  ) => {
    if (cell === 'event') {
      setEditingEventRowId((cur) => (cur === entry.id ? null : cur));
      const nextEvent = rawVal.trim();
      if (nextEvent === entry.event) return;
      commitEntriesWithUndo('Renamed entry', (prev) =>
        prev.map((e) => (e.id === entry.id ? { ...e, event: nextEvent } : e))
      );
      return;
    }
    if (cell === 'note') {
      setEditingNoteRowId((cur) => (cur === entry.id ? null : cur));
      const nextNote = rawVal.trim() || undefined;
      if ((entry.note || undefined) === nextNote) return;
      commitEntriesWithUndo('Edited note', (prev) =>
        prev.map((e) => (e.id === entry.id ? { ...e, note: nextNote } : e))
      );
      return;
    }
    setEditingOutputRowId((cur) => (cur === entry.id ? null : cur));
    const nextOutput = rawVal.trim() || undefined;
    if ((entry.output || undefined) === nextOutput) return;
    commitEntriesWithUndo('Edited output', (prev) =>
      prev.map((e) => (e.id === entry.id ? { ...e, output: nextOutput } : e))
    );
  };

  const stepListCell = (entryId: string, currentCell: EditableListCell, dir: 1 | -1) => {
    const order: EditableListCell[] = ['time', 'event', 'note', 'output'];
    const rowIdx = filteredDayEntries.findIndex((e) => e.id === entryId);
    if (rowIdx < 0) {
      clearListCellEditing();
      return;
    }
    let r = rowIdx;
    let c = order.indexOf(currentCell) + dir;
    while (r >= 0 && r < filteredDayEntries.length) {
      if (c >= order.length) {
        r += 1;
        c = 0;
        continue;
      }
      if (c < 0) {
        r -= 1;
        c = order.length - 1;
        continue;
      }
      const targetEntry = filteredDayEntries[r];
      if (isLiveTimerLedgerEntry(targetEntry)) {
        r += dir;
        c = dir > 0 ? 0 : order.length - 1;
        continue;
      }
      const targetCell = order[c];
      const isBound = Boolean(targetEntry.dungeonId && dungeonNameMap.get(targetEntry.dungeonId));
      if (targetCell === 'event' && isBound) {
        c += dir;
        continue;
      }
      focusListCell(targetEntry, targetCell);
      return;
    }
    if (dir > 0 && showTrailingEndAnchor && trailingEndAnchor) {
      clearListCellEditing();
      skipInlineBlurRef.current = false;
      setEditingTrailingCell('time');
      setEditingTrailingTimeVal(formatIsoToHHMM(trailingEndAnchor.endedAtIso));
      return;
    }
    clearListCellEditing();
  };

  const stepListRowSameCell = (entryId: string, cell: 'note' | 'output') => {
    const rowIdx = filteredDayEntries.findIndex((e) => e.id === entryId);
    if (rowIdx >= 0) {
      for (let i = rowIdx + 1; i < filteredDayEntries.length; i++) {
        if (!isLiveTimerLedgerEntry(filteredDayEntries[i])) {
          focusListCell(filteredDayEntries[i], cell);
          return;
        }
      }
    }
    clearListCellEditing();
  };

  const jumpToListEntry = (dateStr: string, entryId?: string) => {
    if (entryId) {
      const targetView: LedgerSubView = subView === 'split' ? 'split' : 'entries';
      navigateDateAndSubView(dateStr, targetView);
      setListFilterCat('all');
      setListSearch('');
      setListOnlyMissingOutput(false);
      setListOnlyUnbound(false);
      setHighlightedEntryId(entryId);
      window.setTimeout(() => {
        setHighlightedEntryId((cur) => (cur === entryId ? null : cur));
      }, 2400);
    } else if (subView !== 'split') {
      navigateDateAndSubView(dateStr, 'calendar');
    } else {
      navigateDate(dateStr);
    }
  };

  useEffect(() => {
    if ((subView !== 'entries' && subView !== 'split') || !highlightedEntryId) return;
    let raf2 = 0;
    const raf1 = window.requestAnimationFrame(() => {
      raf2 = window.requestAnimationFrame(() => {
        const nodes = document.querySelectorAll<HTMLElement>('[data-ledger-entry-id]');
        for (const el of nodes) {
          if (el.getAttribute('data-ledger-entry-id') === highlightedEntryId) {
            el.scrollIntoView({ behavior: 'smooth', block: 'center' });
            break;
          }
        }
      });
    });
    return () => {
      window.cancelAnimationFrame(raf1);
      if (raf2) window.cancelAnimationFrame(raf2);
    };
  }, [subView, highlightedEntryId, selectedDate]);

  const parseTimeOrRangeInput = (
    raw: string
  ): { kind: 'range'; start: string; end: string } | { kind: 'point'; start: string } | null => {
    const trimmed = raw.trim();
    if (!trimmed) return null;
    const rangeMatch = trimmed.match(/^(.+?)\s*[-–—~]\s*(.+)$/);
    if (rangeMatch) {
      const start = parseClockInput(rangeMatch[1]);
      const end = parseClockInput(rangeMatch[2]);
      if (start && end) return { kind: 'range', start, end };
    }
    const single = parseClockInput(trimmed);
    return single ? { kind: 'point', start: single } : null;
  };

  const focusNewTimeInput = () => {
    window.requestAnimationFrame(() => {
      const el = newTimeInputRef.current;
      if (!el) return;
      el.focus();
      el.select();
      el.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    });
  };

  const focusTrailingEventInput = () => {
    skipInlineBlurRef.current = false;
    setEditingTrailingCell('event');
    setEditingTrailingEventVal('');
    window.requestAnimationFrame(() => {
      window.requestAnimationFrame(() => {
        const el = trailingEventInputRef.current;
        if (!el) return;
        el.focus();
        el.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      });
    });
  };

  const handleAddPoint = (options?: { continueKeyboardFlow?: boolean }) => {
    const selectedExpeditionName = newExpeditionId ? dungeonNameMap.get(newExpeditionId) || '' : '';
    const eventText = newEventInput.trim() || selectedExpeditionName;

    const rawTime = newTimeInput.trim();
    const parsedInput = rawTime
      ? parseTimeOrRangeInput(rawTime)
      : { kind: 'point' as const, start: format(new Date(), 'HH:mm') };
    if (!parsedInput) {
      showToast('Invalid time format. Use HH:mm or HH:mm–HH:mm.');
      return;
    }

    // Blank task name + valid single time closes an open non-live trailing entry
    if (!eventText) {
      if (parsedInput.kind === 'point' && dayEntries.length > 0) {
        const lastOnDay = dayEntries[dayEntries.length - 1];
        if (!lastOnDay.endedAt && !isLiveTimerLedgerEntry(lastOnDay)) {
          let closeIso = buildListPointIso(selectedDate, parsedInput.start, {
            timeSettings: state.timeSettings,
            existingDayEntries: dayEntries,
            referenceStartedAtIso: lastOnDay.startedAt,
          });
          const lastStartMs = new Date(lastOnDay.startedAt).getTime();
          if (new Date(closeIso).getTime() <= lastStartMs) {
            closeIso = buildPointIso(selectedDate, parsedInput.start, lastOnDay.startedAt, dayStartHour);
          }
          if (new Date(closeIso).getTime() <= lastStartMs) {
            showToast('End time must be after the previous entry start time.');
            return;
          }
          commitEntriesWithUndo('Closed open entry', (prev) =>
            updateEntryEndTime(prev, lastOnDay.id, closeIso, {
              categories,
              timeSettings: state.timeSettings,
            })
          );
          setNewTimeInput(format(new Date(), 'HH:mm'));
          if (options?.continueKeyboardFlow) {
            focusTrailingEventInput();
          }
          return;
        }
      }
      return;
    }

    let resolvedCatId: string | null = newCatId;
    let resolvedTagId: string | undefined = newTagId;
    if (resolvedTagId && !resolvedCatId) {
      resolvedCatId = resolveCategoryFromTag(resolvedTagId, tags);
    }
    if (!resolvedCatId && !resolvedTagId) {
      const guessed = inferCategoryAndTagFromEvent(eventText, activeCategories, tags);
      resolvedCatId = guessed.categoryId;
      resolvedTagId = guessed.tagId;
    }

    if (parsedInput.kind === 'range') {
      const startIso = buildListPointIso(selectedDate, parsedInput.start, {
        timeSettings: state.timeSettings,
        existingDayEntries: dayEntries,
      });
      const endIso = buildPointIso(selectedDate, parsedInput.end, startIso, dayStartHour);
      const startMs = new Date(startIso).getTime();
      let endMs = new Date(endIso).getTime();
      if (endMs <= startMs) endMs += 24 * 60 * 60_000;

      const nowCheck = Date.now();
      const conflict = entries.find((e) => {
        const s = new Date(e.startedAt).getTime();
        if (!Number.isFinite(s)) return false;
        const eEnd = e.endedAt
          ? new Date(e.endedAt).getTime()
          : getOpenLedgerEntryCutoffMs(e, nowCheck, state.timeSettings);
        if (!Number.isFinite(eEnd) || eEnd <= s) return false;
        return s < endMs && eEnd > startMs;
      });
      if (conflict) {
        const conflictEndMs = conflict.endedAt
          ? new Date(conflict.endedAt).getTime()
          : getOpenLedgerEntryCutoffMs(conflict, nowCheck, state.timeSettings);
        showToast(
          `Time range overlaps "${conflict.event}" (${formatIsoToHHMM(conflict.startedAt)}–${formatIsoToHHMM(new Date(conflictEndMs).toISOString())}).`
        );
        return;
      }

      commitEntriesWithUndo('Added time interval', (prev) =>
        createCalendarIntervalEntry(prev, {
          startMs,
          endMs,
          event: eventText,
          categoryId: resolvedCatId,
          tagId: resolvedTagId,
          dungeonId: newEntryKind === 'focus' ? newExpeditionId || undefined : undefined,
          output: newOutputInput.trim() || undefined,
          entryKind: newEntryKind,
          timeSettings: state.timeSettings,
          categories,
        }).entries
      );
      showToast(`Added interval ${parsedInput.start}–${parsedInput.end}`);
    } else {
      const startedAt = buildListPointIso(selectedDate, parsedInput.start, {
        timeSettings: state.timeSettings,
        existingDayEntries: dayEntries,
      });
      const kindPatch = buildLedgerEntryKindPatch(
        { source: 'point', isPause: undefined, dungeonId: newExpeditionId || undefined },
        newEntryKind
      );
      commitEntriesWithUndo('Added time point', (prev) =>
        insertPointEntry(
          prev,
          {
            settlementDate: selectedDate,
            startedAt,
            event: eventText,
            categoryId: resolvedCatId,
            tagId: resolvedTagId,
            dungeonId: newEntryKind === 'focus' ? newExpeditionId || undefined : undefined,
            output: newOutputInput.trim() || undefined,
            source: 'point',
            ...kindPatch,
          },
          state.timeSettings,
          categories
        ).entries
      );
    }

    setNewEventInput('');
    setNewOutputInput('');
    setNewExpeditionId('');
    setNewEntryKind('focus');
    setShowNewKindPicker(false);
    setShowNewOutputInput(false);
    setNewCatId(null);
    setNewTagId(undefined);
    setNewTagAutoAssigned(false);
    setShowNewCatPicker(false);
    setNewTimeInput(
      parsedInput.kind === 'range' ? parsedInput.end : format(new Date(), 'HH:mm')
    );

    if (options?.continueKeyboardFlow) {
      if (parsedInput.kind === 'range') {
        focusTrailingEventInput();
      } else {
        focusNewTimeInput();
      }
    }
  };

  const handleCommitTimeEdit = (entry: LedgerEntry, role: LedgerListRowRole = 'normal') => {
    const parsed = parseClockInput(editingTimeVal);
    setEditingTimeRowId(null);
    if (!parsed) return;
    if (role === 'sleep-end' && entry.endedAt) {
      const startMs = new Date(entry.startedAt).getTime();
      let nextEndIso = buildListPointIso(selectedDate, parsed, {
        timeSettings: state.timeSettings,
        existingDayEntries: dayEntries,
        referenceStartedAtIso: entry.endedAt,
      });
      if (new Date(nextEndIso).getTime() <= startMs) {
        nextEndIso = buildPointIso(selectedDate, parsed, entry.startedAt, dayStartHour);
      }
      if (new Date(nextEndIso).getTime() <= startMs) {
        showToast('Wake-up time must be after bedtime.');
        return;
      }
      if (nextEndIso === entry.endedAt) return;
      commitEntriesWithUndo('Edited wake-up time', (prev) =>
        updateEntryEndTime(prev, entry.id, nextEndIso, {
          categories,
          timeSettings: state.timeSettings,
        })
      );
      return;
    }
    const isClosedSleep = Boolean(entry.endedAt && isSleepCategoryId(entry.categoryId, categories));
    const nextIso =
      (isClosedSleep && entry.endedAt
        ? resolveSleepStartIsoBeforeEnd(parsed, entry.endedAt)
        : null) ||
      buildListPointIso(
        role === 'sleep-start' ? selectedDate : entry.settlementDate,
        parsed,
        {
          timeSettings: state.timeSettings,
          existingDayEntries: dayEntries,
          referenceStartedAtIso: entry.startedAt,
        }
      );
    if (nextIso === entry.startedAt) return;
    commitEntriesWithUndo(isClosedSleep ? 'Edited bedtime' : 'Edited start time', (prev) =>
      updatePointStartTime(prev, entry.id, nextIso, state.timeSettings, {
        preserveSettlementDate: role !== 'sleep-start',
        categories,
      })
    );
  };

  const handleCommitTrailingTimeEdit = () => {
    const anchor = trailingEndAnchor;
    setEditingTrailingCell((cur) => (cur === 'time' ? null : cur));
    if (!anchor) return;
    const parsed = parseClockInput(editingTrailingTimeVal);
    if (!parsed) return;
    const sourceEntry = entries.find((e) => e.id === anchor.sourceEntryId);
    if (!sourceEntry) return;
    const sourceStartMs = new Date(sourceEntry.startedAt).getTime();
    let nextEndIso = buildListPointIso(selectedDate, parsed, {
      timeSettings: state.timeSettings,
      existingDayEntries: dayEntries,
      referenceStartedAtIso: anchor.endedAtIso,
    });
    if (new Date(nextEndIso).getTime() <= sourceStartMs) {
      nextEndIso = buildPointIso(selectedDate, parsed, sourceEntry.startedAt, dayStartHour);
    }
    if (new Date(nextEndIso).getTime() <= sourceStartMs) {
      showToast('End time must be after the previous entry start time.');
      return;
    }
    if (nextEndIso === sourceEntry.endedAt) return;
    commitEntriesWithUndo('Edited end time', (prev) =>
      updateEntryEndTime(prev, sourceEntry.id, nextEndIso, {
        categories,
        timeSettings: state.timeSettings,
      })
    );
  };

  const handleCommitTrailingEvent = (
    rawVal: string,
    options?: { continueKeyboardFlow?: boolean }
  ) => {
    const anchor = trailingEndAnchor;
    setEditingTrailingCell((cur) => (cur === 'event' ? null : cur));
    setEditingTrailingEventVal('');
    const eventText = rawVal.trim();
    if (!anchor || !eventText) return;
    const guessed = inferCategoryAndTagFromEvent(eventText, activeCategories, tags);
    commitEntriesWithUndo('Added entry', (prev) =>
      insertPointEntry(
        prev,
        {
          settlementDate: selectedDate,
          startedAt: anchor.endedAtIso,
          event: eventText,
          categoryId: guessed.categoryId,
          tagId: guessed.tagId,
          source: 'point',
        },
        state.timeSettings,
        categories
      ).entries
    );
    if (options?.continueKeyboardFlow) {
      focusNewTimeInput();
    }
  };

  const handleFillGap = (anomaly: LedgerChainAnomaly, rawEvent: string) => {
    const eventText = rawEvent.trim();
    setFillingGapAfterId(null);
    setFillingGapVal('');
    if (!eventText) return;
    const startMs = new Date(anomaly.gapStartIso).getTime();
    const endMs = new Date(anomaly.gapEndIso).getTime();
    if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) return;
    const guessed = inferCategoryAndTagFromEvent(eventText, activeCategories, tags);
    commitEntriesWithUndo('Filled unlogged gap', (prev) =>
      createCalendarIntervalEntry(prev, {
        startMs,
        endMs,
        event: eventText,
        categoryId: guessed.categoryId,
        tagId: guessed.tagId,
        entryKind: 'focus',
        timeSettings: state.timeSettings,
        categories,
        settlementDate: selectedDate,
      }).entries
    );
    showToast(
      `Filled ${formatMinutesCompact(anomaly.diffMinutes)} gap (${formatIsoToHHMM(anomaly.gapStartIso)}–${formatIsoToHHMM(anomaly.gapEndIso)}).`
    );
  };

  const handleExtendPrevAcrossGap = (anomaly: LedgerChainAnomaly) => {
    if (isLiveTimerLedgerEntry(anomaly.afterEntryId)) return;
    setHoveredGapMerge(null);
    commitEntriesWithUndo('Merged gap into previous entry', (prev) =>
      updateEntryEndTime(prev, anomaly.afterEntryId, anomaly.gapEndIso, {
        categories,
        timeSettings: state.timeSettings,
      })
    );
    showToast(`Merged gap into previous entry (ends ${formatIsoToHHMM(anomaly.gapEndIso)}).`);
  };

  const handleExtendNextAcrossGap = (anomaly: LedgerChainAnomaly) => {
    if (isLiveTimerLedgerEntry(anomaly.beforeEntryId)) return;
    const startMs = new Date(anomaly.gapStartIso).getTime();
    if (!Number.isFinite(startMs)) return;
    setHoveredGapMerge(null);
    commitEntriesWithUndo('Merged gap into next entry', (prev) => {
      const target = prev.find((e) => e.id === anomaly.beforeEntryId);
      if (!target) return prev;
      const endMs = target.endedAt ? new Date(target.endedAt).getTime() : undefined;
      if (endMs !== undefined && (!Number.isFinite(endMs) || endMs <= startMs)) return prev;
      const updated = updateCalendarEntryRange(
        prev,
        target.id,
        startMs,
        endMs,
        state.timeSettings,
        categories
      );
      if (isSleepCategoryId(target.categoryId, categories)) return updated;
      return updated.map((e) =>
        e.id === target.id ? { ...e, settlementDate: target.settlementDate } : e
      );
    });
    showToast(`Merged gap into next entry (starts ${formatIsoToHHMM(anomaly.gapStartIso)}).`);
  };

  const handleTrimOverlap = (anomaly: LedgerChainAnomaly) => {
    if (isLiveTimerLedgerEntry(anomaly.afterEntryId)) return;
    commitEntriesWithUndo('Trimmed overlapping entry', (prev) =>
      updateEntryEndTime(prev, anomaly.afterEntryId, anomaly.gapStartIso, {
        categories,
        timeSettings: state.timeSettings,
      })
    );
    showToast(`Trimmed entry end to ${formatIsoToHHMM(anomaly.gapStartIso)}.`);
  };

  const handlePatchEntry = (entryId: string, patch: Partial<LedgerEntry>) => {
    updateEntries((prev) =>
      prev.map((e) => {
        if (e.id !== entryId) return e;
        const nextEntry: LedgerEntry = { ...e, ...patch };
        if ('categoryId' in patch && nextEntry.endedAt) {
          nextEntry.settlementDate = getLedgerEntrySettlementDate(
            nextEntry,
            categories,
            state.timeSettings
          );
        }
        return nextEntry;
      })
    );
  };

  const handleBindEntryExpedition = (
    entry: LedgerEntry,
    selection: { id: string; name: string }
  ) => {
    if (!selection.id) {
      handlePatchEntry(entry.id, { dungeonId: undefined });
      return;
    }
    handlePatchEntry(entry.id, { dungeonId: selection.id, event: selection.name });
  };

  const handleDeleteEntry = (entryId: string) => {
    commitEntriesWithUndo('Deleted time block', (prev) => prev.filter((e) => e.id !== entryId));
    setSelectedRowIds((prev) => {
      if (!prev.has(entryId)) return prev;
      const next = new Set(prev);
      next.delete(entryId);
      return next;
    });
  };

  const openSplitModal = (entry: LedgerEntry) => {
    const mins = getEntryDurationMinutes(entry, Date.now(), state.timeSettings);
    if (mins < 2) {
      showToast('Entry must be at least 2 minutes long to split.');
      return;
    }
    const firstDur = Math.floor(mins / 2);
    const base = {
      event: entry.event,
      categoryId: entry.categoryId,
      tagId: entry.tagId,
    };
    setSplitTarget(entry);
    setSplitSegments([
      { id: nextSplitSegmentId(), ...base, durationMin: firstDur },
      { id: nextSplitSegmentId(), ...base, durationMin: mins - firstDur },
    ]);
    setSplitBoundaryDraft(null);
    setSplitPicker(null);
  };

  const closeSplitModal = () => {
    setSplitTarget(null);
    setSplitSegments([]);
    setSplitBoundaryDraft(null);
    setSplitPicker(null);
  };

  const handleSplitSegment = (segmentId: string) => {
    const seg = splitSegments.find((item) => item.id === segmentId);
    if (!seg) return;
    if (seg.durationMin < 2) {
      showToast('A part needs at least 2 minutes to split further.');
      return;
    }
    const newId = nextSplitSegmentId();
    setSplitSegments((prev) => {
      const idx = prev.findIndex((item) => item.id === segmentId);
      if (idx < 0) return prev;
      const cur = prev[idx];
      if (cur.durationMin < 2) return prev;
      const firstDur = Math.floor(cur.durationMin / 2);
      const next = [...prev];
      next[idx] = { ...cur, durationMin: firstDur };
      next.splice(idx + 1, 0, {
        ...cur,
        id: newId,
        durationMin: cur.durationMin - firstDur,
      });
      return next;
    });
  };

  const handleRemoveSplitSegment = (segmentId: string) => {
    if (splitSegments.length <= 2) return;
    setSplitSegments((prev) => {
      if (prev.length <= 2) return prev;
      const idx = prev.findIndex((item) => item.id === segmentId);
      if (idx < 0) return prev;
      const removed = prev[idx];
      const next = prev.filter((item) => item.id !== segmentId);
      if (idx > 0) {
        next[idx - 1] = {
          ...next[idx - 1],
          durationMin: next[idx - 1].durationMin + removed.durationMin,
        };
      } else {
        next[0] = { ...next[0], durationMin: next[0].durationMin + removed.durationMin };
      }
      return next;
    });
    if (splitPicker?.segmentId === segmentId) setSplitPicker(null);
    if (splitBoundaryDraft?.segmentId === segmentId) setSplitBoundaryDraft(null);
  };

  const handleCommitSplitBoundary = (segmentId: string, raw: string) => {
    if (!splitTarget) return;
    const idx = splitSegments.findIndex((item) => item.id === segmentId);
    if (idx < 0 || idx >= splitSegments.length - 1) return;
    const parsed = parseClockInput(raw);
    if (!parsed) {
      if (raw.trim()) showToast('Enter a valid cut time (HH:mm).');
      return;
    }
    const startMs = new Date(splitTarget.startedAt).getTime();
    if (!Number.isFinite(startMs)) return;
    const beforeMin = splitSegments
      .slice(0, idx)
      .reduce((sum, item) => sum + item.durationMin, 0);
    const currentBoundaryMin = beforeMin + splitSegments[idx].durationMin;
    const nextEndMin = currentBoundaryMin + splitSegments[idx + 1].durationMin;
    const [h, m] = parsed.split(':').map(Number);
    const startDate = new Date(startMs);
    let candidateMs: number | null = null;
    for (let dayOffset = 0; dayOffset <= 2; dayOffset++) {
      const ms = new Date(
        startDate.getFullYear(),
        startDate.getMonth(),
        startDate.getDate() + dayOffset,
        h,
        m,
        0,
        0
      ).getTime();
      if (ms > startMs) {
        candidateMs = ms;
        break;
      }
    }
    if (candidateMs == null) return;
    const candidateOffset = Math.round((candidateMs - startMs) / 60_000);
    if (candidateOffset === currentBoundaryMin) return;
    if (candidateOffset <= beforeMin || candidateOffset >= nextEndMin) {
      showToast('Cut time must stay inside the two adjacent parts.');
      return;
    }
    setSplitSegments((prev) =>
      prev.map((item, itemIdx) => {
        if (itemIdx === idx) return { ...item, durationMin: candidateOffset - beforeMin };
        if (itemIdx === idx + 1) return { ...item, durationMin: nextEndMin - candidateOffset };
        return item;
      })
    );
  };

  const handleConfirmSplit = () => {
    if (!splitTarget || splitSegments.length < 2) return;
    const parts = splitSegments.map((seg) => ({
      durationMin: seg.durationMin,
      event: seg.event,
      categoryId: seg.categoryId,
      tagId: seg.tagId,
    }));
    const partCount = parts.length;
    commitEntriesWithUndo(`Split into ${partCount} parts`, (prev) =>
      splitLedgerEntryIntoParts(prev, splitTarget.id, parts, state.timeSettings)
    );
    closeSplitModal();
  };

  const isDateNavBlocked = Boolean(
    splitTarget ||
      showCatManager ||
      showImportModal ||
      liveControlAnchor ||
      rowPicker ||
      rowKindPicker ||
      bulkCatAnchor ||
      calendarRangeMenuOpen ||
      analyticsRangeMenuOpen ||
      paletteMenuOpen ||
      showNewCatPicker ||
      showNewKindPicker
  );

  // Touch swipe state for mobile/tablet horizontal date navigation
  const ledgerRootRef = useRef<HTMLDivElement | null>(null);
  const swipeHintRef = useRef<-1 | 1 | null>(null);
  const [swipeHint, setSwipeHint] = useState<-1 | 1 | null>(null);
  const swipeStateRef = useRef<{
    startX: number;
    startY: number;
    startTime: number;
    scrollMoved: boolean;
    aborted: boolean;
    hScrollers: Array<{
      el: HTMLElement;
      startScrollLeft: number;
      atLeftEdge: boolean;
      atRightEdge: boolean;
    }>;
  } | null>(null);

  const updateSwipeHint = (next: -1 | 1 | null) => {
    if (swipeHintRef.current === next) return;
    swipeHintRef.current = next;
    setSwipeHint(next);
  };

  const canSwipeWithScrollers = (
    hScrollers: Array<{ atLeftEdge: boolean; atRightEdge: boolean }>,
    dx: number
  ) => {
    if (hScrollers.length === 0) return true;
    // dx < 0 means swiping left (go next), requiring every horizontal scroller to already sit at its right edge.
    return dx < 0
      ? hScrollers.every((s) => s.atRightEdge)
      : hScrollers.every((s) => s.atLeftEdge);
  };

  const handleLedgerTouchStart = (e: React.TouchEvent<HTMLDivElement>) => {
    if (e.touches.length !== 1) {
      swipeStateRef.current = null;
      updateSwipeHint(null);
      return;
    }
    if (
      isDateNavBlocked ||
      document.querySelector('[aria-modal="true"]') ||
      ledgerRootRef.current?.querySelector('[data-cal-busy="true"]')
    ) {
      swipeStateRef.current = null;
      return;
    }
    const target = e.target as HTMLElement | null;
    if (
      !target ||
      target.closest(
        'input, textarea, select, [contenteditable="true"], [role="slider"], [data-cal-block="true"], [data-cal-action="true"], [data-cal-gap-fill="true"], [data-swipe-ignore="true"]'
      )
    ) {
      swipeStateRef.current = null;
      return;
    }

    const hScrollers: Array<{
      el: HTMLElement;
      startScrollLeft: number;
      atLeftEdge: boolean;
      atRightEdge: boolean;
    }> = [];
    let node: HTMLElement | null = target;
    const boundary = ledgerRootRef.current;
    while (node && node !== boundary) {
      const style = window.getComputedStyle(node);
      const canScrollX =
        (style.overflowX === 'auto' || style.overflowX === 'scroll') &&
        node.scrollWidth > node.clientWidth + 2;
      if (canScrollX) {
        hScrollers.push({
          el: node,
          startScrollLeft: node.scrollLeft,
          atLeftEdge: node.scrollLeft <= 2,
          atRightEdge: node.scrollLeft + node.clientWidth >= node.scrollWidth - 2,
        });
      }
      node = node.parentElement;
    }

    const touch = e.touches[0];
    swipeStateRef.current = {
      startX: touch.clientX,
      startY: touch.clientY,
      startTime: Date.now(),
      scrollMoved: false,
      aborted: false,
      hScrollers,
    };
  };

  const handleLedgerTouchMove = (e: React.TouchEvent<HTMLDivElement>) => {
    const s = swipeStateRef.current;
    if (!s || s.aborted) return;
    if (e.touches.length !== 1) {
      s.aborted = true;
      updateSwipeHint(null);
      return;
    }
    const touch = e.touches[0];
    const dx = touch.clientX - s.startX;
    const dy = touch.clientY - s.startY;
    if (s.hScrollers.some((sc) => Math.abs(sc.el.scrollLeft - sc.startScrollLeft) > 2)) {
      s.scrollMoved = true;
      updateSwipeHint(null);
      return;
    }
    if (Math.abs(dy) > 24 && Math.abs(dy) > Math.abs(dx)) {
      s.aborted = true;
      updateSwipeHint(null);
      return;
    }
    if (
      Math.abs(dx) >= 32 &&
      Math.abs(dx) >= Math.abs(dy) * 1.35 &&
      canSwipeWithScrollers(s.hScrollers, dx)
    ) {
      updateSwipeHint(dx < 0 ? 1 : -1);
    } else {
      updateSwipeHint(null);
    }
  };

  const handleLedgerTouchEnd = (e: React.TouchEvent<HTMLDivElement>) => {
    const s = swipeStateRef.current;
    swipeStateRef.current = null;
    updateSwipeHint(null);
    if (!s || s.aborted || s.scrollMoved || e.changedTouches.length !== 1) return;
    if (Date.now() - s.startTime > 700) return;
    if (window.getSelection()?.toString()) return;
    if (s.hScrollers.some((sc) => Math.abs(sc.el.scrollLeft - sc.startScrollLeft) > 2)) return;

    const touch = e.changedTouches[0];
    const dx = touch.clientX - s.startX;
    const dy = touch.clientY - s.startY;
    if (Math.abs(dx) < 64 || Math.abs(dx) < Math.abs(dy) * 1.5) return;
    if (!canSwipeWithScrollers(s.hScrollers, dx)) return;

    handleShiftDate(dx < 0 ? 1 : -1);
  };

  const handleLedgerTouchCancel = () => {
    swipeStateRef.current = null;
    updateSwipeHint(null);
  };

  // Ledger global keyboard shortcuts (1/2/3/4 view switch, N quick-add, Left/Right date nav, Cmd/Ctrl+Z undo)
  const shortcutStateRef = useRef({
    subView,
    modalOpen: false,
    dateNavBlocked: false,
    hasUndo: false,
    hasSelection: false,
    handleUndo,
    handleShiftDate,
    navigateSubView,
  });
  shortcutStateRef.current = {
    subView,
    modalOpen: Boolean(splitTarget || showCatManager || showImportModal),
    dateNavBlocked: isDateNavBlocked,
    hasUndo: undoStack.length > 0,
    hasSelection: selectedRowIds.size > 0,
    handleUndo,
    handleShiftDate,
    navigateSubView,
  };

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      const target = e.target as HTMLElement | null;
      const isEditable = Boolean(
        target &&
          (target.tagName === 'INPUT' ||
            target.tagName === 'TEXTAREA' ||
            target.tagName === 'SELECT' ||
            target.isContentEditable)
      );
      if (isEditable) return;
      const cur = shortcutStateRef.current;
      if (cur.modalOpen) return;

      if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'z') {
        if (cur.hasUndo) {
          e.preventDefault();
          cur.handleUndo();
        }
        return;
      }

      if (e.metaKey || e.ctrlKey || e.altKey) return;

      if (
        (e.key === 'ArrowLeft' || e.key === 'ArrowRight') &&
        (cur.subView === 'entries' || cur.subView === 'analytics') &&
        !cur.dateNavBlocked &&
        !document.querySelector('[aria-modal="true"]')
      ) {
        e.preventDefault();
        cur.handleShiftDate(e.key === 'ArrowLeft' ? -1 : 1);
      } else if (e.key === '1') {
        e.preventDefault();
        cur.navigateSubView('calendar');
      } else if (e.key === '2') {
        e.preventDefault();
        cur.navigateSubView('entries');
      } else if (e.key === '3') {
        e.preventDefault();
        cur.navigateSubView('analytics');
      } else if (e.key === '4') {
        e.preventDefault();
        cur.navigateSubView('split');
      } else if (e.key === 'n' || e.key === 'N') {
        e.preventDefault();
        if (cur.subView === 'entries' || cur.subView === 'split') {
          newEventInputRef.current?.focus();
          newEventInputRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        } else if (cur.subView === 'calendar') {
          setCalendarQuickCreateNonce((n) => n + 1);
        }
      } else if (e.key === 'Escape' && cur.hasSelection) {
        setSelectedRowIds(new Set());
        setBulkCatAnchor(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const datePickerLabel = useMemo(() => {
    if (subView === 'calendar' || subView === 'split') {
      return formatCalendarRangeTitle(calendarDays);
    }
    if (subView === 'analytics') {
      if (analyticsRange === 'this_week') {
        return formatCalendarRangeTitle(getCalendarDays(selectedDate, '7d'));
      }
      if (analyticsRange === 'last_week') {
        return formatCalendarRangeTitle(
          getCalendarDays(shiftCalendarAnchor(selectedDate, '7d', -1), '7d')
        );
      }
    }
    const parsed = parseISO(selectedDate);
    if (Number.isNaN(parsed.getTime())) return selectedDate;
    return selectedDate === todayStr ? `Today · ${format(parsed, 'MMM dd')}` : format(parsed, 'EEE, MMM dd');
  }, [analyticsRange, calendarDays, selectedDate, subView, todayStr]);

  const activeRowEntry = rowPicker ? entries.find((e) => e.id === rowPicker.entryId) || null : null;
  const newSelectedCat = newCatId ? catMap.get(newCatId) : undefined;
  const newSelectedTag = newTagId ? tagMap.get(newTagId) : undefined;
  const newSelectedExpedition = newExpeditionId
    ? dungeonNameMap.get(newExpeditionId)
    : undefined;
  const newCatStyle = newSelectedCat ? TAG_COLOR_STYLES[newSelectedCat.color] : null;

  const splitStartMs = splitTarget ? new Date(splitTarget.startedAt).getTime() : 0;
  const splitTotalMinutes = splitSegments.reduce((sum, seg) => sum + seg.durationMin, 0);
  const splitOriginalMinutes = splitTarget
    ? getEntryDurationMinutes(splitTarget, Date.now(), state.timeSettings)
    : 0;
  const splitLastEndLabel = splitTarget
    ? splitTarget.endedAt
      ? formatIsoToHHMM(splitTarget.endedAt)
      : format(new Date(splitStartMs + splitTotalMinutes * 60_000), 'HH:mm')
    : '';
  let splitCursorMin = 0;
  const splitSegmentViews = splitSegments.map((seg, index) => {
    const startOffsetMin = splitCursorMin;
    splitCursorMin += seg.durationMin;
    const startLabel =
      index === 0 && splitTarget
        ? formatIsoToHHMM(splitTarget.startedAt)
        : format(new Date(splitStartMs + startOffsetMin * 60_000), 'HH:mm');
    const isLast = index === splitSegments.length - 1;
    const endLabel = isLast
      ? splitLastEndLabel
      : format(new Date(splitStartMs + splitCursorMin * 60_000), 'HH:mm');
    return { seg, index, isLast, startLabel, endLabel };
  });
  const splitPickerSegment = splitPicker
    ? splitSegments.find((seg) => seg.id === splitPicker.segmentId) || null
    : null;

  const activeUndoSnapshot =
    activeUndoId !== null ? undoStack.find((s) => s.id === activeUndoId) || null : null;
  const hasActiveListFilters =
    listFilterCat !== 'all' ||
    listOnlyMissingOutput ||
    listOnlyUnbound ||
    normalizedListSearch.length > 0;
  const selectableFilteredEntries = useMemo(
    () =>
      filteredDayListRows
        .filter((r) => r.role === 'normal' && !isLiveTimerLedgerEntry(r.entry))
        .map((r) => r.entry),
    [filteredDayListRows]
  );
  const allFilteredSelected =
    selectableFilteredEntries.length > 0 &&
    selectableFilteredEntries.every((e) => selectedRowIds.has(e.id));

  const sessionUnitMinutes = getSessionUnitMinutes(state);
  const listRowActionsRef = useRef<LedgerListRowActions>({} as LedgerListRowActions);
  listRowActionsRef.current = {
    toggleRowSelection,
    setEditingTimeVal,
    setEditingTimeRowId,
    handleCommitTimeEdit,
    stepListCell,
    stepListRowSameCell,
    focusListCell,
    openLiveEntryControl,
    toggleKindPicker: (entryId, anchor) =>
      setRowKindPicker((cur) => (cur?.entryId === entryId ? null : { entryId, anchor })),
    toggleCategoryPicker: (entryId, anchor) =>
      setRowPicker((cur) => (cur?.entryId === entryId ? null : { entryId, anchor })),
    handleBindEntryExpedition,
    setEditingEventVal,
    setEditingEventRowId,
    setEditingNoteVal,
    setEditingNoteRowId,
    setEditingOutputVal,
    setEditingOutputRowId,
    commitInlineTextEdit,
    markSkipInlineBlur: () => {
      skipInlineBlurRef.current = true;
    },
    consumeSkipInlineBlur: () => {
      if (skipInlineBlurRef.current) {
        skipInlineBlurRef.current = false;
        return true;
      }
      return false;
    },
    onResumeEntry,
    openSplitModal,
    handleMergeEntries,
    handleDeleteEntry,
  };

  return (
    <div
      ref={ledgerRootRef}
      onTouchStart={handleLedgerTouchStart}
      onTouchMove={handleLedgerTouchMove}
      onTouchEnd={handleLedgerTouchEnd}
      onTouchCancel={handleLedgerTouchCancel}
      className={cn(
        'w-full sd-page-pad',
        wantsViewportLock
          ? 'pb-2 md:pb-2 md:flex-1 md:min-h-0 flex flex-col gap-2'
          : 'space-y-4'
      )}
    >
      {swipeHint !== null && (
        <div
          aria-hidden="true"
          className={cn(
            'pointer-events-none fixed top-1/2 -translate-y-1/2 z-[80] flex items-center gap-1 px-2.5 py-2 rounded-full bg-slate-900/90 border border-indigo-500/50 text-indigo-300 shadow-lg backdrop-blur-sm text-xs font-bold',
            swipeHint < 0 ? 'left-3' : 'right-3'
          )}
        >
          {swipeHint < 0 ? (
            <>
              <ChevronLeft size={16} />
              <span>Prev</span>
            </>
          ) : (
            <>
              <span>Next</span>
              <ChevronRight size={16} />
            </>
          )}
        </div>
      )}
      <div
        className={cn(
          'sticky top-[var(--sd-topbar-h,0px)] z-30 -mx-[var(--sd-page-px)] px-[var(--sd-page-px)] -mt-[var(--sd-page-pt)] pt-[var(--sd-page-pt)] pb-2.5 bg-slate-950 border-b border-slate-800/80',
          wantsViewportLock &&
            'shrink-0 md:static md:mt-0 md:mx-0 md:px-0 md:pt-0 md:pb-0 md:border-b-0'
        )}
      >
      {/* Single-Row Google Calendar-style Top Bar (unified across all 4 Ledger sub-views) */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 sm:gap-2 min-w-0">
          <div className="hidden sm:flex items-center gap-2 pr-1.5 shrink-0" title="Ledger">
            <TimelineIcon className="text-indigo-500 w-5 h-5 sm:w-[22px] sm:h-[22px] shrink-0" />
            <span className="text-lg sm:text-2xl font-black text-slate-50 tracking-tighter uppercase italic pr-2 leading-none">Ledger</span>
          </div>
          <div className="flex items-center justify-center bg-slate-900 border border-slate-800 rounded-md p-0.5">
            <DatePicker
              value={selectedDate}
              onChange={(dStr) => dStr && navigateDate(dStr)}
              indicators={dateIndicators}
              timeSettings={state.timeSettings}
              className="text-xs font-bold text-slate-200 min-w-[136px] text-center hover:text-indigo-400 transition-colors cursor-pointer"
              nav={{
                size: 'sm',
                onPrev: () => handleShiftDate(-1),
                onNext: () => handleShiftDate(1),
                onToday: () => navigateDate(todayStr),
              }}
            >
              <div className="flex items-center justify-center gap-1.5 px-2 py-1 hover:bg-slate-800/70 rounded transition-colors text-slate-100 font-bold">
                <Calendar size={13} className="text-indigo-500 shrink-0" />
                <span className="whitespace-nowrap">{datePickerLabel}</span>
              </div>
            </DatePicker>
          </div>

          <button
            type="button"
            onClick={() => navigateDate(todayStr)}
            className="h-8 px-2.5 rounded-md bg-slate-900 hover:bg-slate-800 border border-slate-800 text-xs font-semibold text-slate-200 transition-colors cursor-pointer"
          >
            Today
          </button>
        </div>

        <div className="ml-auto flex flex-wrap items-center justify-end gap-1">
          {(subView === 'calendar' || subView === 'split') && (
            <>
              <button
                ref={calendarRangeBtnRef}
                type="button"
                onClick={() => setCalendarRangeMenuOpen((o) => !o)}
                className="inline-flex items-center gap-1 h-8 px-2.5 rounded-md text-xs font-semibold text-slate-200 hover:bg-slate-800/70 transition-colors cursor-pointer"
                aria-label="Calendar range"
              >
                <span className="whitespace-nowrap">
                  {calendarRange === '1d'
                    ? 'Day'
                    : calendarRange === '3d'
                    ? '3 Days'
                    : calendarRange === 'last_7d'
                    ? 'Last 7 Days'
                    : 'Week'}
                </span>
                <ChevronDown
                  size={13}
                  className={cn(
                    'text-slate-400 transition-transform duration-150',
                    calendarRangeMenuOpen && 'rotate-180'
                  )}
                />
              </button>

              {calendarRangeMenuOpen && (
                <PopoverPortal
                  anchorElement={calendarRangeBtnRef.current}
                  onRequestClose={() => setCalendarRangeMenuOpen(false)}
                  preferPlacement="below"
                  showArrow={false}
                >
                  <div className="w-36 rounded-xl bg-slate-900 border border-slate-700/80 shadow-2xl p-1.5 space-y-0.5">
                    {(
                      [
                        ['1d', 'Day'],
                        ['3d', '3 Days'],
                        ['7d', 'Week'],
                        ['last_7d', 'Last 7 Days'],
                      ] as [CalendarRangeMode, string][]
                    ).map(([mode, label]) => (
                      <button
                        key={mode}
                        type="button"
                        onClick={() => {
                          setCalendarRange(mode);
                          setCalendarRangeMenuOpen(false);
                        }}
                        className={cn(
                          'w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap transition-colors cursor-pointer',
                          calendarRange === mode
                            ? 'bg-indigo-600/15 ld-indigo font-bold'
                            : 'text-slate-300 hover:bg-slate-800 hover:text-slate-100'
                        )}
                      >
                        <span>{label}</span>
                        {calendarRange === mode && <Check size={13} className="shrink-0" />}
                      </button>
                    ))}
                  </div>
                </PopoverPortal>
              )}
            </>
          )}

          {subView === 'analytics' && (
            <>
              <button
                ref={analyticsRangeBtnRef}
                type="button"
                onClick={() => setAnalyticsRangeMenuOpen((o) => !o)}
                className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-md text-xs font-semibold text-slate-200 hover:bg-slate-800/70 transition-colors cursor-pointer"
                aria-label="Analytics range"
              >
                <Calendar size={13} className="text-indigo-500 shrink-0" />
                <span>
                  {ANALYTICS_RANGE_OPTIONS.find(([k]) => k === analyticsRange)?.[1] || 'This Week'}
                </span>
                <ChevronDown
                  size={13}
                  className={cn(
                    'text-slate-400 transition-transform duration-150',
                    analyticsRangeMenuOpen && 'rotate-180'
                  )}
                />
              </button>

              {analyticsRangeMenuOpen && (
                <PopoverPortal
                  anchorElement={analyticsRangeBtnRef.current}
                  onRequestClose={() => setAnalyticsRangeMenuOpen(false)}
                  preferPlacement="below"
                  showArrow={false}
                >
                  <div className="w-40 rounded-xl bg-slate-900 border border-slate-700/80 shadow-2xl p-1.5 space-y-0.5">
                    {ANALYTICS_RANGE_OPTIONS.map(([key, label]) => (
                      <button
                        key={key}
                        type="button"
                        onClick={() => {
                          setAnalyticsRange(key);
                          setAnalyticsRangeMenuOpen(false);
                        }}
                        className={cn(
                          'w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer',
                          analyticsRange === key
                            ? 'bg-indigo-600/15 ld-indigo font-bold'
                            : 'text-slate-300 hover:bg-slate-800 hover:text-slate-100'
                        )}
                      >
                        <span>{label}</span>
                        {analyticsRange === key && <Check size={13} className="shrink-0" />}
                      </button>
                    ))}
                  </div>
                </PopoverPortal>
              )}
            </>
          )}

          <span className="h-4 w-px bg-slate-800 mx-0.5 shrink-0" aria-hidden="true" />

          <button
            type="button"
            onClick={handleGoBack}
            disabled={!previousSnapshot}
            title={backButtonTitle}
            aria-label={backButtonTitle}
            className={cn(
              'inline-flex items-center justify-center w-7 h-7 rounded-md transition-colors shrink-0',
              previousSnapshot
                ? 'text-slate-300 hover:text-slate-100 hover:bg-slate-800/70 cursor-pointer'
                : 'text-slate-600 opacity-45 cursor-not-allowed'
            )}
          >
            <ArrowLeft size={14} />
          </button>

          <div className="inline-flex items-center gap-0.5 rounded-md bg-slate-950/60 border border-slate-800/90 p-0.5">
            <button
              type="button"
              onClick={() => navigateSubView('calendar')}
              className={cn(
                'inline-flex items-center justify-center w-7 h-6 rounded transition-colors cursor-pointer',
                subView === 'calendar'
                  ? 'bg-indigo-500/15 ld-indigo'
                  : 'text-slate-400 hover:text-slate-100 hover:bg-slate-800/50'
              )}
              title="Calendar (1)"
              aria-label="Calendar view"
            >
              <CalendarDays size={14} />
            </button>
            <button
              type="button"
              onClick={() => navigateSubView('entries')}
              className={cn(
                'inline-flex items-center justify-center w-7 h-6 rounded transition-colors cursor-pointer',
                subView === 'entries'
                  ? 'bg-indigo-500/15 ld-indigo'
                  : 'text-slate-400 hover:text-slate-100 hover:bg-slate-800/50'
              )}
              title="List (2)"
              aria-label="List view"
            >
              <List size={14} />
            </button>
            <button
              type="button"
              onClick={() => navigateSubView('analytics')}
              className={cn(
                'inline-flex items-center justify-center w-7 h-6 rounded transition-colors cursor-pointer',
                subView === 'analytics'
                  ? 'bg-indigo-500/15 ld-indigo'
                  : 'text-slate-400 hover:text-slate-100 hover:bg-slate-800/50'
              )}
              title="Analytics (3)"
              aria-label="Analytics view"
            >
              <BarChart3 size={14} />
            </button>
            <button
              type="button"
              onClick={() => navigateSubView('split')}
              className={cn(
                'hidden lg:inline-flex items-center justify-center w-7 h-6 rounded transition-colors cursor-pointer',
                subView === 'split'
                  ? 'bg-indigo-500/15 ld-indigo'
                  : 'text-slate-400 hover:text-slate-100 hover:bg-slate-800/50'
              )}
              title="Split View (4)"
              aria-label="Split view"
            >
              <Columns2 size={14} />
            </button>
          </div>

          <span className="h-4 w-px bg-slate-800 mx-0.5 shrink-0" aria-hidden="true" />
          <div className="flex items-center gap-0.5">
            <button
              ref={paletteBtnRef}
              type="button"
              onClick={() => setPaletteMenuOpen((o) => !o)}
              className={cn(
                'inline-flex items-center justify-center w-7 h-7 rounded-md transition-colors cursor-pointer',
                paletteMenuOpen
                  ? 'bg-indigo-500/15 ld-indigo'
                  : 'text-slate-400 hover:text-slate-100 hover:bg-slate-800/70'
              )}
              title="Color Palette"
              aria-label="Choose Ledger color palette"
            >
              <Palette size={14} />
            </button>
            {paletteMenuOpen && paletteBtnRef.current && (
              <PopoverPortal
                anchorElement={paletteBtnRef.current}
                onRequestClose={() => setPaletteMenuOpen(false)}
                preferPlacement="below"
                showArrow={false}
              >
                <div className="w-[236px] rounded-xl border border-slate-700/80 bg-slate-900 shadow-2xl p-1.5 space-y-0.5">
                  <div className="px-2.5 pt-1.5 pb-1 text-[10px] font-bold uppercase tracking-wider text-slate-500">
                    Color Style
                  </div>
                  {LEDGER_PALETTE_OPTIONS.map((opt) => {
                    const active = paletteMode === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => {
                          setPaletteMode(opt.id);
                          setPaletteMenuOpen(false);
                        }}
                        className={cn(
                          'w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg text-left transition-colors cursor-pointer',
                          active
                            ? 'bg-indigo-500/12 text-slate-100'
                            : 'text-slate-300 hover:bg-slate-800/70 hover:text-slate-100'
                        )}
                      >
                        <div className="min-w-0 space-y-1">
                          <div className="flex items-center gap-2">
                            <span className="text-xs font-bold leading-none">{opt.label}</span>
                            <span className="inline-flex items-center gap-1">
                              {opt.swatches.map((hex) => (
                                <span
                                  key={hex}
                                  className="w-2 h-2 rounded-full shrink-0 border border-black/10"
                                  style={{ backgroundColor: hex }}
                                />
                              ))}
                            </span>
                          </div>
                          <div className="text-[11px] text-slate-500 leading-tight truncate">
                            {opt.desc}
                          </div>
                        </div>
                        {active && <Check size={14} className="ld-indigo shrink-0" />}
                      </button>
                    );
                  })}
                </div>
              </PopoverPortal>
            )}
            <button
              type="button"
              onClick={() => setShowImportModal(true)}
              className="inline-flex items-center justify-center w-7 h-7 rounded-md text-slate-400 hover:text-slate-100 hover:bg-slate-800/70 transition-colors cursor-pointer"
              title="Import / Paste"
              aria-label="Import or paste ledger"
            >
              <Upload size={14} />
            </button>
            <button
              type="button"
              onClick={() => setShowCatManager(true)}
              className="inline-flex items-center justify-center w-7 h-7 rounded-md text-slate-400 hover:text-slate-100 hover:bg-slate-800/70 transition-colors cursor-pointer"
              title="Categories & Tags"
              aria-label="Manage categories and tags"
            >
              <SlidersHorizontal size={14} />
            </button>
          </div>
        </div>
      </div>
      </div>

      {subView === 'calendar' || subView === 'analytics' ? (
        subView === 'calendar' ? (
          <div className="md:flex-1 md:min-h-0 flex flex-col">
            <Suspense fallback={<div className="flex-1 rounded-xl bg-slate-900 border border-slate-800 min-h-[420px]" aria-hidden="true" />}>
            <LedgerCalendarView
              timePerRoom={getSessionUnitMinutes(state)}
              entries={displayEntries}
              categories={categories}
              tags={tags}
              dungeons={dungeons}
              majorDungeons={majorDungeons}
              days={calendarDays}
              rangeMode={calendarRange}
              todayStr={todayStr}
              selectedDate={selectedDate}
              timeSettings={state.timeSettings}
              quickCreateNonce={calendarQuickCreateNonce}
              restoreScrollRequest={calendarRestoreScroll}
              onSelectDayForList={(dayStr: string) => navigateDateAndSubView(dayStr, 'entries')}
              onViewReport={() => navigateSubView('analytics')}
              onPatchEntry={handlePatchEntry}
              onSaveBlockEdit={handleSaveCalendarBlockEdit}
              onSetEntryKind={handleSetEntryKind}
              onResizeEntry={handleResizeCalendarEntry}
              onMoveEntry={handleMoveCalendarEntry}
              onCreateInterval={handleCreateCalendarInterval}
              onDeleteEntry={handleDeleteEntry}
              onDuplicateEntry={handleDuplicateEntry}
              onMergeEntries={handleMergeEntries}
              onCreateTag={handleCreateTagInline}
              onSplitEntry={openSplitModal}
              onResumeEntry={onResumeEntry}
              onClickLiveEntry={(anchor: HTMLElement) => openLiveEntryControl(anchor)}
              onLocateEntryInList={(dayStr: string, entryId: string) => jumpToListEntry(dayStr, entryId)}
              onNavigateDate={(dir: -1 | 1) => handleShiftDate(dir)}
              onJumpToday={() => navigateDate(todayStr)}
              disableKeyboardDateNav={isDateNavBlocked}
            />
            </Suspense>
          </div>
        ) : (
          <Suspense fallback={<div className="rounded-xl bg-slate-900 border border-slate-800 min-h-[260px]" aria-hidden="true" />}>
            <LedgerAnalyticsPanel
              entries={resolvedAnalyticsEntries}
              categories={categories}
              tags={tags}
              selectedDate={selectedDate}
              range={analyticsRange}
              timeSettings={state.timeSettings}
              onSelectDate={(d: string) => jumpToListEntry(d)}
              onSelectEntry={(d: string, entryId: string) => jumpToListEntry(d, entryId)}
            />
          </Suspense>
        )
      ) : (() => {
        const isSplit = subView === 'split';
        const listViewContent = (
          <div className="space-y-3">
            {isSplit && (
              <div className="flex items-center justify-between gap-2 px-3.5 py-2 rounded-xl bg-slate-900 border border-slate-800">
                <div className="flex items-center gap-2 min-w-0">
                  <Calendar size={13} className="text-indigo-400 shrink-0" />
                  <span className="text-xs font-bold text-slate-100 truncate">
                    {format(parseISO(selectedDate), 'EEE, MMM d')}
                  </span>
                  {selectedDate === todayStr && (
                    <span className="px-1.5 py-0.5 rounded bg-indigo-500/15 ld-indigo text-[10px] font-bold">
                      Today
                    </span>
                  )}
                </div>
                <span className="text-[11px] font-mono text-slate-400 tabular-nums shrink-0">
                  {dayEntries.length} {dayEntries.length === 1 ? 'entry' : 'entries'}
                </span>
              </div>
            )}
          {/* Compact Single-Strip Day Summary */}
          <div className="grid grid-cols-2 sm:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-slate-800/80 bg-slate-900 border border-slate-800 rounded-xl overflow-hidden">
            <div className="px-4 py-2.5 flex items-baseline justify-between sm:block">
              <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Awake</div>
              <div className="text-base sm:text-lg font-black text-slate-100 tabular-nums sm:mt-0.5">
                <DurationText minutes={dayStats.awakeMinutes} />
              </div>
            </div>
            <div className="px-4 py-2.5 flex items-baseline justify-between sm:block">
              <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Productive</div>
              <div className="text-base sm:text-lg font-black ld-indigo tabular-nums sm:mt-0.5 flex items-baseline gap-1.5">
                <DurationText minutes={dayStats.productiveMinutes} />
                <span className="text-[11px] font-bold text-slate-400">
                  {(dayStats.productiveShare * 100).toFixed(0)}%
                </span>
              </div>
            </div>
            <div className="px-4 py-2.5 flex items-baseline justify-between sm:block">
              <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Sleep</div>
              <div className="text-base sm:text-lg font-black ld-sky tabular-nums sm:mt-0.5">
                {dayStats.sleepMinutes > 0 ? <DurationText minutes={dayStats.sleepMinutes} /> : '—'}
              </div>
            </div>
            <div className="px-4 py-2.5 flex items-baseline justify-between sm:block">
              <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Points</div>
              <div className="text-base sm:text-lg font-black text-slate-100 tabular-nums sm:mt-0.5 flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                <span>{dayStats.entryCount}</span>
                {dayStats.unclassifiedCount > 0 && (
                  <span className="text-[11px] font-bold ld-amber">
                    {dayStats.unclassifiedCount} untagged
                  </span>
                )}
                {dayGapSummary.gapCount > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      if (dayGapSummary.firstGapEntryId) {
                        jumpToListEntry(selectedDate, dayGapSummary.firstGapEntryId);
                      }
                    }}
                    className="inline-flex items-center gap-1 text-[11px] font-bold ld-amber hover:underline cursor-pointer"
                    title="Unlogged time gaps detected between entries — click to review"
                  >
                    <AlertTriangle size={11} className="shrink-0" />
                    <span>
                      {dayGapSummary.gapCount} {dayGapSummary.gapCount === 1 ? 'gap' : 'gaps'} ·{' '}
                      {formatMinutesCompact(dayGapSummary.totalGapMinutes)}
                    </span>
                  </button>
                )}
              </div>
            </div>
          </div>

          {/* Main Single-Line Point-Chain Card */}
          <section className="bg-slate-900 rounded-xl border border-slate-800 overflow-hidden">
            {/* Slim 24h Ribbon Bar */}
            <div className="px-4 sm:px-6 pt-3.5 pb-2.5 border-b border-slate-800/70 space-y-1.5 bg-slate-950/25">
              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                <span className="font-bold uppercase tracking-wider text-slate-400">
                  24h Timeline
                  {dayStartHour > 0 && (
                    <span className="ml-1.5 font-mono font-semibold text-slate-500 normal-case">
                      {ribbonTicks[0]}–{ribbonTicks[4]}
                    </span>
                  )}
                </span>
                {hoveredRibbonSeg ? (
                  <span className="font-semibold text-slate-200 tabular-nums">
                    {hoveredRibbonSeg.span} · {hoveredRibbonSeg.event} ({formatMinutesCompact(hoveredRibbonSeg.mins)} · {hoveredRibbonSeg.catName})
                  </span>
                ) : (
                  <span className="text-slate-500 tabular-nums">
                    Coverage {Math.round(dayStats.recordedCoverage * 100)}%
                  </span>
                )}
              </div>
              <div className="relative h-2.5 rounded-full bg-slate-950/75 border border-slate-800 overflow-hidden">
                {[25, 50, 75].map((pct) => (
                  <div
                    key={pct}
                    style={{ left: `${pct}%` }}
                    className="absolute top-0 bottom-0 w-px bg-slate-700/40 pointer-events-none"
                  />
                ))}
                {ribbonMidnightPct !== null && (
                  <div
                    style={{ left: `${ribbonMidnightPct}%` }}
                    className="absolute top-0 bottom-0 border-l border-dashed border-indigo-400/50 pointer-events-none"
                    title="00:00 midnight"
                  />
                )}
                {dayRibbonSegments.map((seg) => (
                  <button
                    key={seg.id}
                    type="button"
                    onClick={(e) => {
                      if (isLiveTimerLedgerEntry(seg.id)) {
                        openLiveEntryControl(e.currentTarget);
                      } else {
                        const target = filteredDayEntries.find((entry) => entry.id === seg.id);
                        if (target) focusListCell(target, 'note');
                      }
                    }}
                    onMouseEnter={() =>
                      setHoveredRibbonSeg({
                        span: seg.span,
                        event: seg.event,
                        mins: seg.mins,
                        catName: seg.catName,
                      })
                    }
                    onMouseLeave={() => setHoveredRibbonSeg(null)}
                    style={{
                      left: `${seg.leftPct}%`,
                      width: `${seg.widthPct}%`,
                      backgroundColor: seg.hex,
                      opacity: seg.dimmed ? 0.25 : 0.92,
                    }}
                    className="absolute top-0 bottom-0 hover:opacity-100 transition-opacity cursor-pointer"
                    title={`${seg.span} ${seg.event}`}
                  />
                ))}
              </div>
              <div className="flex justify-between text-[10px] font-mono text-slate-500">
                {ribbonTicks.map((tick) => (
                  <span key={tick}>{tick}</span>
                ))}
              </div>
            </div>

            {/* Quiet Category Filter, Review Toggles & Search Bar */}
            {dayEntries.length > 0 && (
              <div className="px-4 sm:px-6 py-2 border-b border-slate-800/70 flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                  <button
                    type="button"
                    onClick={() => setListFilterCat('all')}
                    className={cn(
                      'inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-semibold transition-colors cursor-pointer',
                      listFilterCat === 'all'
                        ? 'bg-slate-800 text-slate-100'
                        : 'text-slate-400 hover:text-slate-100 hover:bg-slate-800/50'
                    )}
                  >
                    <span>All</span>
                    <span className="text-slate-500 tabular-nums">{dayEntries.length}</span>
                  </button>

                  {dayCategoryCounts.untagged > 0 && (
                    <button
                      type="button"
                      onClick={() =>
                        setListFilterCat((cur) => (cur === 'untagged' ? 'all' : 'untagged'))
                      }
                      className={cn(
                        'inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md text-[11px] font-semibold transition-colors cursor-pointer',
                        listFilterCat === 'untagged'
                          ? 'bg-amber-500/15 ld-amber'
                          : 'text-slate-400 hover:text-slate-100 hover:bg-slate-800/50'
                      )}
                    >
                      <span className="w-1.5 h-1.5 rounded-full bg-amber-500" />
                      <span>Untagged</span>
                      <span className="tabular-nums opacity-75">{dayCategoryCounts.untagged}</span>
                    </button>
                  )}

                  {activeCategories
                    .filter((c) => (dayCategoryCounts.counts.get(c.id) || 0) > 0)
                    .map((c) => {
                      const count = dayCategoryCounts.counts.get(c.id) || 0;
                      const isSel = listFilterCat === c.id;
                      const tone = getCalendarTone(c.color);
                      return (
                        <button
                          key={c.id}
                          type="button"
                          onClick={() => setListFilterCat((cur) => (cur === c.id ? 'all' : c.id))}
                          className={cn(
                            'inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md text-[11px] font-semibold transition-colors cursor-pointer',
                            isSel
                              ? 'bg-slate-800 text-slate-100'
                              : 'text-slate-400 hover:text-slate-100 hover:bg-slate-800/50'
                          )}
                        >
                          <span
                            className="w-1.5 h-1.5 rounded-full shrink-0"
                            style={{ backgroundColor: tone.bar }}
                          />
                          <span>{c.name}</span>
                          <span className="tabular-nums text-slate-500">{count}</span>
                        </button>
                      );
                    })}
                </div>

                {/* Review Toggles & Compact Search */}
                <div className="flex flex-wrap items-center gap-1.5">
                  {dayCategoryCounts.missingOutput > 0 && (
                    <button
                      type="button"
                      onClick={() => setListOnlyMissingOutput((v) => !v)}
                      className={cn(
                        'inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-semibold border transition-colors cursor-pointer',
                        listOnlyMissingOutput
                          ? 'bg-indigo-500/15 border-indigo-500/40 ld-indigo'
                          : 'border-slate-800 text-slate-400 hover:text-slate-100 hover:bg-slate-800/50'
                      )}
                      title="Show entries missing a deliverable / output"
                    >
                      <BookOpenCheck size={11} className="shrink-0" />
                      <span>No output</span>
                      <span className="tabular-nums opacity-70">{dayCategoryCounts.missingOutput}</span>
                    </button>
                  )}

                  {dayCategoryCounts.unbound > 0 && (
                    <button
                      type="button"
                      onClick={() => setListOnlyUnbound((v) => !v)}
                      className={cn(
                        'inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-semibold border transition-colors cursor-pointer',
                        listOnlyUnbound
                          ? 'bg-indigo-500/15 border-indigo-500/40 ld-indigo'
                          : 'border-slate-800 text-slate-400 hover:text-slate-100 hover:bg-slate-800/50'
                      )}
                      title="Show entries eligible for Expedition binding"
                    >
                      <Sword size={11} className="shrink-0" />
                      <span>Unbound</span>
                      <span className="tabular-nums opacity-70">{dayCategoryCounts.unbound}</span>
                    </button>
                  )}

                  <div className="relative flex items-center">
                    <Search
                      size={12}
                      className="absolute left-2.5 text-slate-500 pointer-events-none"
                    />
                    <input
                      type="text"
                      value={listSearch}
                      onChange={(e) => setListSearch(e.target.value)}
                      placeholder="Filter tasks, notes..."
                      aria-label="Filter list entries"
                      className="w-40 sm:w-48 h-7 bg-slate-950/60 border border-slate-800 rounded-lg pl-7 pr-6 text-[11px] text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-indigo-500 transition-colors theme-caret"
                    />
                    {listSearch && (
                      <button
                        type="button"
                        onClick={() => setListSearch('')}
                        className="absolute right-1.5 text-slate-500 hover:text-slate-200 cursor-pointer"
                        aria-label="Clear filter search"
                      >
                        <X size={11} />
                      </button>
                    )}
                  </div>
                </div>
              </div>
            )}

            {/* Multi-Select Bulk Action Bar */}
            {selectedRowIds.size > 0 && (
              <div className="px-4 sm:px-6 py-2 border-b border-indigo-500/25 bg-indigo-500/[0.06] flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2.5 text-xs">
                  <span className="font-bold ld-indigo tabular-nums">
                    {selectedRowIds.size} selected
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedRowIds(new Set());
                      setBulkCatAnchor(null);
                    }}
                    className="text-[11px] font-semibold text-slate-400 hover:text-slate-100 transition-colors cursor-pointer"
                  >
                    Clear
                  </button>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  <div
                    className="inline-flex items-center h-7 p-0.5 rounded-lg bg-slate-900 border border-slate-700/80"
                    role="group"
                    aria-label="Set mode for selected entries"
                  >
                    {(
                      [
                        { key: 'focus', label: 'Focus', Icon: Target, tone: 'text-indigo-500' },
                        { key: 'rest', label: 'Rest', Icon: Coffee, tone: 'text-emerald-500' },
                        { key: 'pause', label: 'Pause', Icon: Pause, tone: 'text-amber-500' },
                      ] as const
                    ).map(({ key, label, Icon, tone }) => (
                      <button
                        key={key}
                        type="button"
                        onClick={() => handleBulkSetKind(key)}
                        className="inline-flex items-center gap-1 h-6 px-2 rounded-md text-[11px] font-semibold text-slate-300 hover:text-slate-100 hover:bg-slate-800 transition-colors cursor-pointer"
                        title={`Mark selected as ${label}`}
                      >
                        <Icon size={10.5} className={tone} />
                        <span>{label}</span>
                      </button>
                    ))}
                  </div>

                  <button
                    type="button"
                    onClick={(e) =>
                      setBulkCatAnchor((cur) => (cur ? null : e.currentTarget))
                    }
                    className="inline-flex items-center gap-1.5 h-7 px-2.5 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700/80 text-[11px] font-semibold text-slate-200 transition-colors cursor-pointer"
                  >
                    <TagIcon size={11.5} className="text-slate-400" />
                    <span>Classify</span>
                  </button>

                  <ExpeditionSelect
                    dungeons={dungeons}
                    majorDungeons={majorDungeons}
                    includeCompleted
                    clearOptionLabel="Misc / Clear Expedition"
                    timePerRoom={getSessionUnitMinutes(state)}
                    panelWidth={360}
                    onSelect={handleBulkBindExpedition}
                    renderTrigger={({ toggle, triggerRef }) => (
                      <button
                        ref={triggerRef}
                        type="button"
                        onClick={toggle}
                        className="inline-flex items-center gap-1.5 h-7 px-2.5 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700/80 text-[11px] font-semibold text-slate-200 transition-colors cursor-pointer"
                      >
                        <Sword size={11.5} className="text-slate-400" />
                        <span>Bind Expedition</span>
                      </button>
                    )}
                  />

                  {selectedRowIds.size === 1 && (() => {
                    const onlyId = Array.from(selectedRowIds)[0];
                    const rowIdx = filteredDayListRows.findIndex(
                      (r) => r.role === 'normal' && r.entry.id === onlyId
                    );
                    const prevR = rowIdx > 0 ? filteredDayListRows[rowIdx - 1] : null;
                    const nextR =
                      rowIdx >= 0 && rowIdx < filteredDayListRows.length - 1
                        ? filteredDayListRows[rowIdx + 1]
                        : null;
                    const canPrev = Boolean(
                      prevR && prevR.role === 'normal' && !isLiveTimerLedgerEntry(prevR.entry)
                    );
                    const canNext = Boolean(
                      nextR && nextR.role === 'normal' && !isLiveTimerLedgerEntry(nextR.entry)
                    );
                    return (
                      <>
                        {canPrev && prevR && (
                          <button
                            type="button"
                            onClick={() =>
                              handleMergeEntries([prevR.entry.id, onlyId], {
                                preferredPrimaryId: prevR.entry.id,
                                label: 'Merged with previous block',
                              })
                            }
                            className="inline-flex items-center gap-1 h-7 px-2.5 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700/80 text-[11px] font-semibold text-slate-200 transition-colors cursor-pointer"
                            title={`Merge with previous: "${prevR.entry.event}"`}
                          >
                            <GitMerge size={11.5} className="text-indigo-500" />
                            <span>Merge prev</span>
                          </button>
                        )}
                        {canNext && nextR && (
                          <button
                            type="button"
                            onClick={() =>
                              handleMergeEntries([onlyId, nextR.entry.id], {
                                preferredPrimaryId: nextR.entry.id,
                                label: 'Merged with next block',
                              })
                            }
                            className="inline-flex items-center gap-1 h-7 px-2.5 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700/80 text-[11px] font-semibold text-slate-200 transition-colors cursor-pointer"
                            title={`Merge with next: "${nextR.entry.event}"`}
                          >
                            <GitMerge size={11.5} className="text-indigo-500" />
                            <span>Merge next</span>
                          </button>
                        )}
                      </>
                    );
                  })()}

                  {selectedRowIds.size >= 2 && (
                    <button
                      type="button"
                      onClick={() => handleMergeEntries(Array.from(selectedRowIds))}
                      className="inline-flex items-center gap-1.5 h-7 px-2.5 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700/80 text-[11px] font-semibold text-slate-200 transition-colors cursor-pointer"
                      title="Merge selected rows into one continuous block"
                    >
                      <GitMerge size={11.5} className="text-indigo-500" />
                      <span>Merge</span>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={handleBulkDelete}
                    className="inline-flex items-center gap-1.5 h-7 px-2.5 rounded-lg bg-slate-900 hover:bg-rose-500/15 border border-slate-700/80 hover:border-rose-500/40 text-[11px] font-semibold text-slate-300 hover:text-rose-400 transition-colors cursor-pointer"
                  >
                    <Trash2 size={11.5} />
                    <span>Delete</span>
                  </button>
                </div>
              </div>
            )}

            {/* Continuous Single-Line Columnar Timeline */}
            {dayListRows.length === 0 ? (
              <div className="px-6 py-12 text-center space-y-2">
                <TimelineIcon size={26} className="mx-auto text-slate-500" />
                <div className="text-sm font-bold text-slate-200">
                  No time points recorded for {selectedDate}
                </div>
                <p className="text-xs text-slate-400 max-w-md mx-auto">
                  Start the top timer bar, log a starting time point below, or click Import to load your notebook.
                </p>
              </div>
            ) : filteredDayListRows.length === 0 ? (
              <div className="px-6 py-10 text-center space-y-2">
                <div className="text-sm font-bold text-slate-200">
                  No matching entries for this filter
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setListFilterCat('all');
                    setListSearch('');
                    setListOnlyMissingOutput(false);
                    setListOnlyUnbound(false);
                  }}
                  className="text-xs font-bold ld-indigo hover:underline cursor-pointer"
                >
                  {hasActiveListFilters
                    ? `Clear filters (${dayEntries.length} entries)`
                    : `Show all ${dayEntries.length} entries`}
                </button>
              </div>
            ) : (
              <div>
                {/* Column Header Row (Tablet/Desktop) */}
                <div
                  className={cn(
                    isSplit
                      ? 'hidden'
                      : 'hidden lg:grid lg:grid-cols-[20px_44px_16px_minmax(140px,1.4fr)_minmax(108px,0.85fr)_minmax(140px,1.25fr)_54px_108px] xl:grid-cols-[20px_44px_16px_minmax(150px,1.4fr)_minmax(115px,0.85fr)_minmax(150px,1.25fr)_minmax(130px,1.05fr)_54px_108px] lg:gap-x-3 px-4 sm:px-6 py-2 border-b border-slate-800/70 bg-slate-950/20 text-[10px] font-bold uppercase tracking-wider text-slate-500 items-center'
                  )}
                >
                  <button
                    type="button"
                    onClick={() => {
                      if (allFilteredSelected) {
                        setSelectedRowIds(new Set());
                      } else {
                        setSelectedRowIds(new Set(selectableFilteredEntries.map((e) => e.id)));
                      }
                    }}
                    className={cn(
                      'w-3.5 h-3.5 rounded border flex items-center justify-center transition-colors cursor-pointer',
                      allFilteredSelected
                        ? 'bg-indigo-600 border-indigo-600 text-white'
                        : selectedRowIds.size > 0
                          ? 'bg-indigo-600/20 border-indigo-500/60 ld-indigo'
                          : 'border-slate-700 hover:border-slate-500'
                    )}
                    title={allFilteredSelected ? 'Deselect all' : 'Select all visible'}
                    aria-label={allFilteredSelected ? 'Deselect all visible entries' : 'Select all visible entries'}
                  >
                    {allFilteredSelected && <Check size={10} strokeWidth={3} />}
                    {!allFilteredSelected && selectedRowIds.size > 0 && (
                      <span className="w-1.5 h-0.5 rounded-full bg-current" />
                    )}
                  </button>
                  <span className="text-right">Time</span>
                  <span />
                  <span>Task</span>
                  <span>Category</span>
                  <span className="hidden lg:inline">Note (Goal / Think)</span>
                  <span className="hidden xl:inline">Output</span>
                  <span className="text-right">Dur</span>
                  <span />
                </div>

                <div className="py-1">
                  {filteredDayListRows.map((row, idx) => {
                    const entry = row.entry;
                    const isFirst = idx === 0;
                    const isLast = idx === filteredDayListRows.length - 1;
                    const rowAnomaly = dayListRowAnomalies.get(row.rowKey);
                    const prevVisibleRow = idx > 0 ? filteredDayListRows[idx - 1] : null;
                    const nextVisibleRow = filteredDayListRows[idx + 1];
                    const showInlineAnomalyRow = Boolean(
                      rowAnomaly && nextVisibleRow && nextVisibleRow.entry.id === rowAnomaly.beforeEntryId
                    );
                    const hasRowBelow = !isLast || showTrailingEndAnchor;
                    const isLiveTimer = isLiveTimerLedgerEntry(entry);
                    const prevMergeTarget =
                      row.role === 'normal' &&
                      !isLiveTimer &&
                      prevVisibleRow &&
                      prevVisibleRow.role === 'normal' &&
                      !isLiveTimerLedgerEntry(prevVisibleRow.entry)
                        ? {
                            id: prevVisibleRow.entry.id,
                            label:
                              (prevVisibleRow.entry.dungeonId
                                ? dungeonNameMap.get(prevVisibleRow.entry.dungeonId)
                                : undefined) || prevVisibleRow.entry.event,
                          }
                        : null;
                    const nextMergeTarget =
                      row.role === 'normal' &&
                      !isLiveTimer &&
                      nextVisibleRow &&
                      nextVisibleRow.role === 'normal' &&
                      !isLiveTimerLedgerEntry(nextVisibleRow.entry)
                        ? {
                            id: nextVisibleRow.entry.id,
                            label:
                              (nextVisibleRow.entry.dungeonId
                                ? dungeonNameMap.get(nextVisibleRow.entry.dungeonId)
                                : undefined) || nextVisibleRow.entry.event,
                          }
                        : null;
                    const mins = getEntryDurationMinutes(entry, effectiveNowMs, state.timeSettings);
                    const cat = entry.categoryId ? catMap.get(entry.categoryId) : undefined;
                    const tag = entry.tagId ? tagMap.get(entry.tagId) : undefined;
                    const isEditingTime = editingTimeRowId === row.rowKey;
                    const isEditingEvent = editingEventRowId === entry.id && row.role !== 'sleep-end';
                    const isEditingNote = editingNoteRowId === entry.id && row.role !== 'sleep-end';
                    const isEditingOutput = editingOutputRowId === entry.id && row.role !== 'sleep-end';
                    const isSelected = row.role === 'normal' && selectedRowIds.has(entry.id);
                    const isHighlighted = highlightedEntryId === entry.id;
                    const isLive = isOpenLedgerEntryLive(entry, effectiveNowMs, state.timeSettings);
                    const dungeonName = entry.dungeonId
                      ? dungeonNameMap.get(entry.dungeonId)
                      : undefined;
                    const canBindExpedition = isLedgerEntryBindingAllowed(entry, categories);

                    return (
                      <React.Fragment key={row.rowKey}>
                        <LedgerListRow
                          entry={entry}
                          rowKey={row.rowKey}
                          rowRole={row.role}
                          anchorIso={row.anchorIso}
                          counterpartIso={row.counterpartIso}
                          countsOnNextDay={row.countsOnNextDay}
                          isFirst={isFirst}
                          hasRowBelow={hasRowBelow}
                          isLiveTimer={isLiveTimer}
                          isLive={isLive}
                          mins={mins}
                          cat={cat}
                          tag={tag}
                          dungeonName={dungeonName}
                          canBindExpedition={canBindExpedition}
                          dungeons={dungeons}
                          majorDungeons={majorDungeons}
                          timePerRoom={sessionUnitMinutes}
                          rowAnomaly={rowAnomaly}
                          isSelected={isSelected}
                          isHighlighted={isHighlighted}
                          isKindPickerOpen={rowKindPicker?.entryId === entry.id}
                          isEditingTime={isEditingTime}
                          isEditingEvent={isEditingEvent}
                          isEditingNote={isEditingNote}
                          isEditingOutput={isEditingOutput}
                          editingTimeVal={isEditingTime ? editingTimeVal : ''}
                          editingEventVal={isEditingEvent ? editingEventVal : ''}
                          editingNoteVal={isEditingNote ? editingNoteVal : ''}
                          editingOutputVal={isEditingOutput ? editingOutputVal : ''}
                          hasResumeHandler={Boolean(onResumeEntry)}
                          prevMergeTarget={prevMergeTarget}
                          nextMergeTarget={nextMergeTarget}
                          compact={isSplit}
                          actionsRef={listRowActionsRef}
                        />

                      {showInlineAnomalyRow && rowAnomaly && (() => {
                        const prevColorKey = cat?.color ?? tag?.color ?? null;
                        const nextEntry = nextVisibleRow?.entry;
                        const nextCat = nextEntry?.categoryId ? catMap.get(nextEntry.categoryId) : undefined;
                        const nextTag = nextEntry?.tagId ? tagMap.get(nextEntry.tagId) : undefined;
                        const nextColorKey = nextCat?.color ?? nextTag?.color ?? null;
                        const canMergeUp = !isLiveTimer && row.role === 'normal';
                        const canMergeDown = Boolean(
                          nextVisibleRow &&
                            nextVisibleRow.role === 'normal' &&
                            !isLiveTimerLedgerEntry(nextVisibleRow.entry)
                        );
                        const activeHoverDir =
                          hoveredGapMerge?.rowKey === row.rowKey ? hoveredGapMerge.dir : null;
                        const prevStyle = prevColorKey ? TAG_COLOR_STYLES[prevColorKey] : null;
                        const nextStyle = nextColorKey ? TAG_COLOR_STYLES[nextColorKey] : null;
                        const activeHex =
                          activeHoverDir === 'up'
                            ? prevStyle?.hex || '#94a3b8'
                            : activeHoverDir === 'down'
                              ? nextStyle?.hex || '#94a3b8'
                              : null;
                        const prevLabel =
                          (entry.dungeonId ? dungeonNameMap.get(entry.dungeonId) : undefined) ||
                          entry.event ||
                          'previous entry';
                        const nextLabel =
                          (nextEntry?.dungeonId ? dungeonNameMap.get(nextEntry.dungeonId) : undefined) ||
                          nextEntry?.event ||
                          'next entry';

                        return (
                        <div
                          className={cn(
                            'px-4 flex items-stretch gap-2.5 transition-colors duration-150',
                            !isSplit &&
                              'sm:px-6 lg:grid lg:grid-cols-[20px_44px_16px_minmax(140px,1.4fr)_minmax(108px,0.85fr)_minmax(140px,1.25fr)_54px_108px] xl:grid-cols-[20px_44px_16px_minmax(150px,1.4fr)_minmax(115px,0.85fr)_minmax(150px,1.25fr)_minmax(130px,1.05fr)_54px_108px] lg:gap-x-3',
                            rowAnomaly.kind === 'gap'
                              ? !activeHex && 'bg-amber-500/[0.06]'
                              : 'bg-rose-500/[0.06]'
                          )}
                          style={
                            rowAnomaly.kind === 'gap' && activeHex
                              ? { backgroundColor: `${activeHex}18` }
                              : undefined
                          }
                        >
                          {/* Col 0 */}
                          <div className={cn('w-5 shrink-0', !isSplit && 'lg:w-auto')} />

                          {/* Col 1: Gap start time */}
                          <div className={cn('w-11 shrink-0 py-1.5 flex items-center justify-end', !isSplit && 'lg:w-auto')}>
                            <span
                              className={cn(
                                'font-mono text-[11px] font-semibold tabular-nums',
                                rowAnomaly.kind === 'gap' ? 'ld-amber' : 'ld-rose'
                              )}
                            >
                              {formatIsoToHHMM(rowAnomaly.gapStartIso)}
                            </span>
                          </div>

                          {/* Col 2: Dashed-style anomaly timeline node */}
                          <div className="relative w-4 shrink-0 flex items-center justify-center">
                            <span className="absolute top-0 bottom-0 left-1/2 -translate-x-1/2 w-[1.5px] bg-slate-800" />
                            <span
                              className={cn(
                                'relative z-10 w-2 h-2 rounded-full border-[1.5px] bg-slate-900 shrink-0',
                                rowAnomaly.kind === 'gap'
                                  ? 'border-amber-500'
                                  : 'border-rose-500'
                              )}
                            />
                          </div>

                          {/* Col 3-6: Gap / Overlap Prompt & Inline Fill */}
                          <div
                            className={cn(
                              'flex-1 min-w-0 py-1.5 flex flex-wrap items-center gap-2 border-b border-slate-800/45',
                              !isSplit && 'lg:col-span-3 xl:col-span-4'
                            )}
                          >
                            {rowAnomaly.kind === 'gap' ? (
                              fillingGapAfterId === entry.id ? (
                                <form
                                  onSubmit={(e) => {
                                    e.preventDefault();
                                    handleFillGap(rowAnomaly, fillingGapVal);
                                  }}
                                  className="flex flex-1 min-w-0 items-center gap-1.5"
                                >
                                  <input
                                    type="text"
                                    autoFocus
                                    value={fillingGapVal}
                                    onChange={(e) => setFillingGapVal(e.target.value)}
                                    onKeyDown={(e) => {
                                      if (e.nativeEvent.isComposing) return;
                                      if (e.key === 'Enter') {
                                        e.preventDefault();
                                        if (fillingGapVal.trim()) {
                                          handleFillGap(rowAnomaly, fillingGapVal);
                                        }
                                        return;
                                      }
                                      if (e.key === 'Escape') {
                                        setFillingGapAfterId(null);
                                        setFillingGapVal('');
                                      }
                                    }}
                                    placeholder={`What happened ${formatIsoToHHMM(rowAnomaly.gapStartIso)}–${formatIsoToHHMM(rowAnomaly.gapEndIso)}?`}
                                    className="flex-1 min-w-[160px] bg-slate-950/85 border border-amber-500/70 rounded-md px-2 py-0.5 text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none theme-caret"
                                  />
                                  <button
                                    type="submit"
                                    disabled={!fillingGapVal.trim()}
                                    className="px-2 py-0.5 rounded-md bg-indigo-600 hover:bg-indigo-500 disabled:opacity-45 text-white text-[11px] font-bold transition-colors cursor-pointer shrink-0"
                                  >
                                    Save
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setFillingGapAfterId(null);
                                      setFillingGapVal('');
                                    }}
                                    className="px-1.5 py-0.5 rounded-md text-[11px] font-semibold text-slate-400 hover:text-slate-100 hover:bg-slate-800/70 transition-colors cursor-pointer shrink-0"
                                  >
                                    Cancel
                                  </button>
                                </form>
                              ) : (
                                <>
                                  <div className="flex items-center flex-wrap gap-x-1.5 gap-y-0.5 text-xs min-w-0">
                                    <AlertTriangle size={12} className="ld-amber shrink-0" />
                                    <span className="font-semibold ld-amber whitespace-nowrap">
                                      Unlogged gap
                                    </span>
                                    <span className="text-[11px] font-mono text-slate-400 tabular-nums whitespace-nowrap">
                                      {formatIsoToHHMM(rowAnomaly.gapStartIso)}–{formatIsoToHHMM(rowAnomaly.gapEndIso)}
                                    </span>
                                    {isSplit ? (
                                      <span className="text-[11px] font-mono font-bold ld-amber tabular-nums whitespace-nowrap">
                                        +{formatMinutesCompact(rowAnomaly.diffMinutes)}
                                      </span>
                                    ) : (
                                      <span className="hidden sm:inline text-[11px] text-slate-500">
                                        · prev {formatMinutesCompact(rowAnomaly.recordedDurationMin)} vs {formatMinutesCompact(rowAnomaly.spanToNextMin)} span
                                      </span>
                                    )}
                                  </div>
                                  <div className="flex items-center flex-wrap gap-1.5 shrink-0">
                                    <button
                                      type="button"
                                      onClick={() => {
                                        clearListCellEditing();
                                        setHoveredGapMerge(null);
                                        setFillingGapAfterId(entry.id);
                                        setFillingGapVal('');
                                      }}
                                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/35 ld-amber text-[11px] font-bold transition-colors cursor-pointer"
                                      title={`Log an activity for ${formatIsoToHHMM(rowAnomaly.gapStartIso)}–${formatIsoToHHMM(rowAnomaly.gapEndIso)}`}
                                    >
                                      <Plus size={11} />
                                      <span>Fill gap</span>
                                    </button>
                                    {canMergeUp && (
                                      <button
                                        type="button"
                                        onClick={() => handleExtendPrevAcrossGap(rowAnomaly)}
                                        onMouseEnter={() => setHoveredGapMerge({ rowKey: row.rowKey, dir: 'up' })}
                                        onMouseLeave={() =>
                                          setHoveredGapMerge((cur) =>
                                            cur?.rowKey === row.rowKey && cur.dir === 'up' ? null : cur
                                          )
                                        }
                                        style={
                                          activeHoverDir === 'up'
                                            ? {
                                                backgroundColor: `${prevStyle?.hex || '#94a3b8'}22`,
                                                borderColor: `${prevStyle?.hex || '#94a3b8'}88`,
                                              }
                                            : undefined
                                        }
                                        className={cn(
                                          'inline-flex items-center gap-1 px-2 py-0.5 rounded-md border text-[11px] font-semibold transition-colors cursor-pointer',
                                          activeHoverDir === 'up'
                                            ? prevStyle
                                              ? prevStyle.text
                                              : 'text-slate-100'
                                            : 'bg-slate-900/80 border-slate-700/80 text-slate-300'
                                        )}
                                        title={`Merge up into "${prevLabel}" (extend end to ${formatIsoToHHMM(rowAnomaly.gapEndIso)})`}
                                      >
                                        <ArrowUp size={11} />
                                        <span>Merge up</span>
                                      </button>
                                    )}
                                    {canMergeDown && (
                                      <button
                                        type="button"
                                        onClick={() => handleExtendNextAcrossGap(rowAnomaly)}
                                        onMouseEnter={() => setHoveredGapMerge({ rowKey: row.rowKey, dir: 'down' })}
                                        onMouseLeave={() =>
                                          setHoveredGapMerge((cur) =>
                                            cur?.rowKey === row.rowKey && cur.dir === 'down' ? null : cur
                                          )
                                        }
                                        style={
                                          activeHoverDir === 'down'
                                            ? {
                                                backgroundColor: `${nextStyle?.hex || '#94a3b8'}22`,
                                                borderColor: `${nextStyle?.hex || '#94a3b8'}88`,
                                              }
                                            : undefined
                                        }
                                        className={cn(
                                          'inline-flex items-center gap-1 px-2 py-0.5 rounded-md border text-[11px] font-semibold transition-colors cursor-pointer',
                                          activeHoverDir === 'down'
                                            ? nextStyle
                                              ? nextStyle.text
                                              : 'text-slate-100'
                                            : 'bg-slate-900/80 border-slate-700/80 text-slate-300'
                                        )}
                                        title={`Merge down into "${nextLabel}" (move start to ${formatIsoToHHMM(rowAnomaly.gapStartIso)})`}
                                      >
                                        <ArrowDown size={11} />
                                        <span>Merge down</span>
                                      </button>
                                    )}
                                  </div>
                                </>
                              )
                            ) : (
                              <>
                                <div className="flex items-center gap-1.5 text-xs min-w-0">
                                  <AlertTriangle size={12} className="ld-rose shrink-0" />
                                  <span className="font-semibold ld-rose">
                                    Overlaps next by {formatMinutesCompact(rowAnomaly.diffMinutes)}
                                  </span>
                                  <span className="text-[11px] font-mono text-slate-400 tabular-nums">
                                    (ends {formatIsoToHHMM(rowAnomaly.gapEndIso)}, next starts {formatIsoToHHMM(rowAnomaly.gapStartIso)})
                                  </span>
                                </div>
                                {!isLiveTimer && (
                                  <button
                                    type="button"
                                    onClick={() => handleTrimOverlap(rowAnomaly)}
                                    className="inline-flex items-center px-2 py-0.5 rounded-md bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/35 ld-rose text-[11px] font-bold transition-colors cursor-pointer shrink-0"
                                  >
                                    Trim to {formatIsoToHHMM(rowAnomaly.gapStartIso)}
                                  </button>
                                )}
                              </>
                            )}
                          </div>

                          {/* Col 7: Missing / Overlap Minutes */}
                          <div
                            className={cn(
                              isSplit
                                ? 'hidden'
                                : 'hidden lg:flex items-center justify-end py-1.5 font-mono text-[11px] font-bold tabular-nums border-b border-slate-800/45'
                            )}
                          >
                            <span className={rowAnomaly.kind === 'gap' ? 'ld-amber' : 'ld-rose'}>
                              {rowAnomaly.kind === 'gap' ? '+' : '-'}
                              {formatMinutesCompact(rowAnomaly.diffMinutes)}
                            </span>
                          </div>

                          {/* Col 8 */}
                          <div className={cn(isSplit ? 'hidden' : 'hidden lg:block py-1.5 border-b border-slate-800/45')} />
                        </div>
                        );
                      })()}
                      </React.Fragment>
                    );
                  })}

                  {/* Trailing End-Time Anchor Row (always shows previous entry's end time unless cross-day) */}
                  {showTrailingEndAnchor && trailingEndAnchor && (
                    <div
                      data-ledger-trailing-anchor="true"
                      className={cn(
                        'group/row transition-colors px-4 flex items-stretch gap-2.5 hover:bg-slate-800/15',
                        !isSplit &&
                          'sm:px-6 lg:grid lg:grid-cols-[20px_44px_16px_minmax(140px,1.4fr)_minmax(108px,0.85fr)_minmax(140px,1.25fr)_54px_108px] xl:grid-cols-[20px_44px_16px_minmax(150px,1.4fr)_minmax(115px,0.85fr)_minmax(150px,1.25fr)_minmax(130px,1.05fr)_54px_108px] lg:gap-x-3'
                      )}
                    >
                      {/* Col 0 */}
                      <div className={cn('w-5 shrink-0 py-2.5', !isSplit && 'lg:w-auto')} />

                      {/* Col 1: Previous Entry End Time (Inline Editable) */}
                      <div className={cn('w-11 shrink-0 py-2.5 flex items-start justify-end', !isSplit && 'lg:w-auto')}>
                        {editingTrailingCell === 'time' ? (
                          <input
                            type="text"
                            autoFocus
                            value={editingTrailingTimeVal}
                            onChange={(e) => setEditingTrailingTimeVal(e.target.value)}
                            onBlur={() => {
                              if (skipInlineBlurRef.current) {
                                skipInlineBlurRef.current = false;
                                return;
                              }
                              handleCommitTrailingTimeEdit();
                            }}
                            onKeyDown={(e) => {
                              if (e.nativeEvent.isComposing) return;
                              if (e.key === 'Tab') {
                                e.preventDefault();
                                skipInlineBlurRef.current = true;
                                handleCommitTrailingTimeEdit();
                                if (!e.shiftKey) {
                                  setEditingTrailingCell('event');
                                  setEditingTrailingEventVal('');
                                }
                                return;
                              }
                              if (e.key === 'Enter') {
                                e.preventDefault();
                                skipInlineBlurRef.current = true;
                                handleCommitTrailingTimeEdit();
                                return;
                              }
                              if (e.key === 'Escape') {
                                skipInlineBlurRef.current = true;
                                setEditingTrailingCell(null);
                              }
                            }}
                            className="w-12 bg-slate-950 border border-indigo-500 rounded-md px-1 py-0.5 text-[11px] font-mono font-bold text-slate-100 text-right focus:outline-none theme-caret"
                          />
                        ) : (
                          <button
                            type="button"
                            onClick={() => {
                              clearListCellEditing();
                              skipInlineBlurRef.current = false;
                              setEditingTrailingCell('time');
                              setEditingTrailingTimeVal(formatIsoToHHMM(trailingEndAnchor.endedAtIso));
                            }}
                            className="font-mono text-xs font-semibold text-slate-400 hover:text-indigo-500 tabular-nums leading-5 cursor-pointer transition-colors inline-flex items-baseline gap-0.5"
                            title="End time of previous entry — click to edit end time"
                          >
                            <span>{formatIsoToHHMM(trailingEndAnchor.endedAtIso)}</span>
                            {trailingEndAnchor.isPostMidnight && (
                              <span className="text-[9px] font-sans text-slate-500">+1</span>
                            )}
                          </button>
                        )}
                      </div>

                      {/* Col 2: Timeline End-Cap Node */}
                      <div className="relative w-4 shrink-0 flex justify-center">
                        <span className="absolute top-0 h-[20px] left-1/2 -translate-x-1/2 w-[1.5px] bg-slate-800" />
                        <span className="relative z-10 mt-[15px] w-2.5 h-2.5 rounded-full border-2 border-slate-600 bg-slate-900 shrink-0" />
                      </div>

                      {/* Col 3: Empty Task Anchor (Click to Start Next Entry from This Time) */}
                      <div className="flex-1 min-w-0 py-2.5 flex items-center lg:col-span-1">
                        {editingTrailingCell === 'event' ? (
                          <input
                            ref={trailingEventInputRef}
                            type="text"
                            autoFocus
                            value={editingTrailingEventVal}
                            onChange={(e) => setEditingTrailingEventVal(e.target.value)}
                            onBlur={() => {
                              if (skipInlineBlurRef.current) {
                                skipInlineBlurRef.current = false;
                                return;
                              }
                              handleCommitTrailingEvent(editingTrailingEventVal);
                            }}
                            onKeyDown={(e) => {
                              if (e.nativeEvent.isComposing) return;
                              if (e.key === 'Enter') {
                                e.preventDefault();
                                skipInlineBlurRef.current = true;
                                handleCommitTrailingEvent(editingTrailingEventVal, {
                                  continueKeyboardFlow: true,
                                });
                                return;
                              }
                              if (e.key === 'Escape') {
                                skipInlineBlurRef.current = true;
                                setEditingTrailingCell(null);
                                setEditingTrailingEventVal('');
                              }
                            }}
                            placeholder={`Add activity from ${formatIsoToHHMM(trailingEndAnchor.endedAtIso)}... (Enter to continue)`}
                            className="w-full bg-slate-950/80 border border-indigo-500 rounded-md px-2 py-0.5 text-xs font-semibold text-slate-100 placeholder:text-slate-500 focus:outline-none theme-caret"
                          />
                        ) : (
                          <button
                            type="button"
                            onClick={() => {
                              clearListCellEditing();
                              skipInlineBlurRef.current = false;
                              setEditingTrailingCell('event');
                              setEditingTrailingEventVal('');
                            }}
                            className="text-left text-xs text-slate-500/80 hover:text-slate-200 transition-colors cursor-text truncate"
                            title={`Click to log an activity starting at ${formatIsoToHHMM(trailingEndAnchor.endedAtIso)}`}
                          >
                            Add activity...
                          </button>
                        )}
                      </div>

                      {/* Col 4-6: Empty */}
                      <div className={cn(isSplit ? 'hidden' : 'hidden lg:block py-2.5')} />
                      <div className={cn(isSplit ? 'hidden' : 'hidden lg:block py-2.5')} />
                      <div className={cn(isSplit ? 'hidden' : 'hidden xl:block py-2.5')} />

                      {/* Col 7: No Duration */}
                      <div className={cn(isSplit ? 'hidden' : 'hidden lg:block py-2.5')} />

                      {/* Col 8: Empty */}
                      <div className={cn(isSplit ? 'hidden' : 'hidden lg:block py-2.5')} />
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* Minimal Bottom Quick-Add Bar */}
            <div className="p-3.5 sm:px-6 bg-slate-950/40 border-t border-slate-800 space-y-2">
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative shrink-0">
                  <input
                    ref={newTimeInputRef}
                    type="text"
                    value={newTimeInput}
                    onChange={(e) => setNewTimeInput(e.target.value)}
                    onBlur={() => {
                      const parsed = parseTimeOrRangeInput(newTimeInput);
                      if (parsed?.kind === 'range') {
                        setNewTimeInput(`${parsed.start}-${parsed.end}`);
                      } else if (parsed?.kind === 'point') {
                        setNewTimeInput(parsed.start);
                      }
                    }}
                    onKeyDown={(e) => {
                      if (e.nativeEvent.isComposing) return;
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        const parsed = parseTimeOrRangeInput(newTimeInput);
                        if (parsed?.kind === 'range') {
                          setNewTimeInput(`${parsed.start}-${parsed.end}`);
                        } else if (parsed?.kind === 'point') {
                          setNewTimeInput(parsed.start);
                        }
                        if (newEventInput.trim() || newExpeditionId) {
                          handleAddPoint({ continueKeyboardFlow: true });
                        } else {
                          newEventInputRef.current?.focus();
                          newEventInputRef.current?.select();
                        }
                      }
                    }}
                    placeholder="HH:mm"
                    className={cn(
                      "w-24 bg-slate-900 border border-slate-700/80 rounded-lg py-2 text-xs font-mono font-bold text-slate-100 text-center focus:outline-none focus:border-indigo-500",
                      newTimeIsNextDay ? "pl-2 pr-6" : "px-2.5"
                    )}
                    title={`Start time point (e.g. 14:20 or 1420) or interval (14:20-15:10).${dayStartHour > 0 ? ` Times before ${String(dayStartHour).padStart(2, '0')}:00 count as next day (+1).` : ''} Press Enter to jump to activity.`}
                  />
                  {newTimeIsNextDay && (
                    <span
                      className="pointer-events-none absolute right-1.5 top-1/2 -translate-y-1/2 text-[9px] font-mono font-bold text-indigo-400"
                      title="Next calendar day within the current settlement day"
                    >
                      +1
                    </span>
                  )}
                </div>
                <input
                  ref={newEventInputRef}
                  type="text"
                  value={newEventInput}
                  onChange={(e) => {
                    const nextVal = e.target.value;
                    setNewEventInput(nextVal);
                    if ((e.nativeEvent as InputEvent).isComposing || newExpeditionId) return;
                    const patch = getFreeActivityAutoTagPatch(nextVal, categories, tags, {
                      categoryId: newCatId,
                      tagId: newTagId,
                      tagAutoAssigned: newTagAutoAssigned,
                    });
                    if (patch) {
                      setNewCatId(patch.categoryId);
                      setNewTagId(patch.tagId);
                      setNewTagAutoAssigned(patch.tagAutoAssigned);
                    }
                  }}
                  onCompositionEnd={(e) => {
                    const nextVal = e.currentTarget.value;
                    if (newExpeditionId) return;
                    const patch = getFreeActivityAutoTagPatch(nextVal, categories, tags, {
                      categoryId: newCatId,
                      tagId: newTagId,
                      tagAutoAssigned: newTagAutoAssigned,
                    });
                    if (patch) {
                      setNewCatId(patch.categoryId);
                      setNewTagId(patch.tagId);
                      setNewTagAutoAssigned(patch.tagAutoAssigned);
                    }
                  }}
                  onKeyDown={(e) => {
                    if (e.nativeEvent.isComposing) return;
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      handleAddPoint({ continueKeyboardFlow: true });
                    }
                  }}
                  placeholder="Log next time point... (Enter to add & continue, N to focus)"
                  className="flex-1 min-w-[180px] bg-slate-900 border border-slate-700/80 rounded-lg px-3 py-2 text-xs font-semibold text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-indigo-500"
                />

                <button
                  ref={newKindBtnRef}
                  type="button"
                  onClick={() => setShowNewKindPicker((prev) => !prev)}
                  className={cn(
                    'inline-flex items-center gap-1.5 px-2.5 py-2 rounded-lg border text-xs font-semibold transition-colors cursor-pointer',
                    newEntryKind === 'rest'
                      ? 'bg-emerald-500/15 border-emerald-500/40 ld-emerald'
                      : newEntryKind === 'pause'
                        ? 'bg-amber-500/15 border-amber-500/40 text-amber-500'
                        : 'bg-slate-900 border-slate-700/80 text-slate-300 hover:border-slate-600'
                  )}
                  title="Entry mode (Focus / Rest / Pause)"
                >
                  {newEntryKind === 'rest' ? (
                    <Coffee size={12} className="shrink-0" />
                  ) : newEntryKind === 'pause' ? (
                    <Pause size={12} className="shrink-0" />
                  ) : (
                    <Target size={12} className="shrink-0 text-indigo-500" />
                  )}
                  <span>
                    {newEntryKind === 'focus' ? 'Focus' : newEntryKind === 'rest' ? 'Rest' : 'Pause'}
                  </span>
                </button>

                <button
                  ref={newCatBtnRef}
                  type="button"
                  onClick={() => setShowNewCatPicker(!showNewCatPicker)}
                  className={cn(
                    'inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border text-xs font-semibold transition-colors cursor-pointer',
                    newCatStyle
                      ? cn(newCatStyle.bg, newCatStyle.border, newCatStyle.text)
                      : 'bg-slate-900 border-slate-700/80 text-slate-300 hover:border-slate-600'
                  )}
                >
                  <TagIcon size={12} className="shrink-0" />
                  <span>
                    {newSelectedTag
                      ? `#${newSelectedTag.name}`
                      : newSelectedCat
                      ? newSelectedCat.name
                      : 'Category'}
                  </span>
                </button>

                {newEntryKind === 'focus' && (
                  <ExpeditionSelect
                    dungeons={dungeons}
                    majorDungeons={majorDungeons}
                    includeCompleted
                    selectedId={newExpeditionId || undefined}
                    clearOptionLabel="Misc / No Expedition"
                    timePerRoom={getSessionUnitMinutes(state)}
                    panelWidth={360}
                    onSelect={(selection) => {
                      setNewExpeditionId(selection.id);
                      if (selection.id) {
                        if (!newEventInput.trim()) {
                          setNewEventInput(selection.name);
                        }
                        const resolved = resolveTagAndCategoryFromDungeon(
                          selection.id,
                          dungeons,
                          majorDungeons,
                          tags,
                          categories
                        );
                        setNewCatId(resolved.categoryId);
                        setNewTagId(resolved.tagId);
                        setNewTagAutoAssigned(false);
                      }
                    }}
                    renderTrigger={({ open, toggle, triggerRef }) => (
                      <button
                        ref={triggerRef}
                        type="button"
                        onClick={toggle}
                        className={cn(
                          'inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border text-xs font-semibold transition-colors cursor-pointer max-w-[180px]',
                          newSelectedExpedition
                            ? 'bg-indigo-500/15 border-indigo-500/40 ld-indigo'
                            : open
                              ? 'bg-slate-800 border-slate-600 text-slate-100'
                              : 'bg-slate-900 border-slate-700/80 text-slate-400 hover:text-slate-200 hover:border-slate-600'
                        )}
                        title={
                          newSelectedExpedition
                            ? `Expedition: ${newSelectedExpedition}`
                            : 'Bind Expedition'
                        }
                      >
                        <Sword size={12} className="shrink-0" />
                        <span className="truncate">
                          {newSelectedExpedition || 'Expedition'}
                        </span>
                      </button>
                    )}
                  />
                )}

                <button
                  type="button"
                  onClick={() => setShowNewOutputInput(!showNewOutputInput)}
                  className={cn(
                    'inline-flex items-center gap-1 px-2.5 py-2 rounded-lg border text-xs font-semibold transition-colors cursor-pointer',
                    showNewOutputInput || newOutputInput.trim()
                      ? 'bg-indigo-500/15 border-indigo-500/45 ld-indigo'
                      : 'bg-slate-900 border-slate-700/80 text-slate-400 hover:text-slate-100'
                  )}
                  title="Optional Output"
                >
                  <BookOpenCheck size={13} />
                  <span className="hidden sm:inline">Output</span>
                </button>

                {(() => {
                  const hasOpenTrailingPoint =
                    dayEntries.length > 0 &&
                    !dayEntries[dayEntries.length - 1].endedAt &&
                    !isLiveTimerLedgerEntry(dayEntries[dayEntries.length - 1]);
                  const canCloseOnly =
                    !newEventInput.trim() &&
                    !newExpeditionId &&
                    hasOpenTrailingPoint &&
                    parseTimeOrRangeInput(newTimeInput)?.kind === 'point';
                  return (
                      <button
                        type="button"
                        onClick={() => handleAddPoint()}
                        disabled={!newEventInput.trim() && !newExpeditionId && !canCloseOnly}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white text-xs font-bold shadow-sm transition-all cursor-pointer"
                      title={canCloseOnly ? 'Set end time for the last open entry' : 'Add time point'}
                    >
                      <Plus size={14} />
                      <span>{canCloseOnly ? 'End' : 'Add'}</span>
                    </button>
                  );
                })()}
              </div>

              {showNewOutputInput && (
                <input
                  type="text"
                  value={newOutputInput}
                  onChange={(e) => setNewOutputInput(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && handleAddPoint()}
                  placeholder="Optional deliverable / output for this time point..."
                  className="w-full bg-slate-900 border border-slate-700/80 rounded-lg px-3 py-2 text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-indigo-500"
                />
              )}
            </div>
          </section>
          </div>
        );

        if (!isSplit) return listViewContent;

        return (
          <div
            data-ledger-scroll="split-outer"
            className="grid grid-cols-1 xl:grid-cols-[minmax(0,1.45fr)_minmax(360px,1fr)] gap-3 md:flex-1 md:min-h-0 md:overflow-y-auto xl:overflow-hidden custom-scrollbar items-stretch"
          >
            <div className="min-w-0 flex flex-col xl:min-h-0">
              <Suspense fallback={<div className="flex-1 rounded-xl bg-slate-900 border border-slate-800 min-h-[420px]" aria-hidden="true" />}>
                <LedgerCalendarView
                  timePerRoom={getSessionUnitMinutes(state)}
                  entries={displayEntries}
                  categories={categories}
                  tags={tags}
                  dungeons={dungeons}
                  majorDungeons={majorDungeons}
                  days={calendarDays}
                  rangeMode={calendarRange}
                  todayStr={todayStr}
                  selectedDate={selectedDate}
                  splitMode
                  timeSettings={state.timeSettings}
                  quickCreateNonce={calendarQuickCreateNonce}
                  restoreScrollRequest={calendarRestoreScroll}
                  onSelectDayForList={(dayStr: string) => navigateDate(dayStr)}
                  onViewReport={() => navigateSubView('analytics')}
                  onPatchEntry={handlePatchEntry}
                  onSaveBlockEdit={handleSaveCalendarBlockEdit}
                  onSetEntryKind={handleSetEntryKind}
                  onResizeEntry={handleResizeCalendarEntry}
                  onMoveEntry={handleMoveCalendarEntry}
                  onCreateInterval={handleCreateCalendarInterval}
                  onDeleteEntry={handleDeleteEntry}
                  onDuplicateEntry={handleDuplicateEntry}
                  onMergeEntries={handleMergeEntries}
                  onCreateTag={handleCreateTagInline}
                  onSplitEntry={openSplitModal}
                  onResumeEntry={onResumeEntry}
                  onClickLiveEntry={(anchor: HTMLElement) => openLiveEntryControl(anchor)}
                  onLocateEntryInList={(dayStr: string, entryId: string) => jumpToListEntry(dayStr, entryId)}
                  onNavigateDate={(dir: -1 | 1) => handleShiftDate(dir)}
                  onJumpToday={() => navigateDate(todayStr)}
                  disableKeyboardDateNav={isDateNavBlocked}
                />
              </Suspense>
            </div>
            <div data-ledger-scroll="split-list" className="min-w-0 xl:min-h-0 xl:overflow-y-auto custom-scrollbar">
              {listViewContent}
            </div>
          </div>
        );
      })()}

      {/* Live Timer Quick-Control Popover (Calendar / List / Ribbon) */}
      <LiveTimerControlPopover
        anchorElement={liveControlAnchor}
        onRequestClose={() => setLiveControlAnchor(null)}
        dungeons={dungeons}
        majorDungeons={majorDungeons}
        currentDungeonId={state.currentDungeonId}
        isCountdownActive={isTimerActive}
        isResting={isResting}
        isRestOvertime={isRestOvertime}
        activeRestStartMs={activeRestStartMs}
        willStopwatchRestContinue={willStopwatchRestContinue}
        onPauseStopwatch={onPauseStopwatch}
        onResumeStopwatch={onResumeStopwatch}
        onStopStopwatch={onStopStopwatch}
        onStopwatchRestEnd={onStopwatchRestEnd}
        onToggleCountdown={onToggleCountdown}
      />

      {/* Unified Row Category & Tag Cascader */}
      {rowPicker && activeRowEntry && (
        <CategoryTagCascaderPopover
          anchorElement={rowPicker.anchor}
          categories={categories}
          tags={tags}
          selectedCategoryId={activeRowEntry.categoryId}
          selectedTagId={activeRowEntry.tagId}
          initialCategoryId={activeRowEntry.categoryId}
          onSelect={({ categoryId, tagId }) => {
            handlePatchEntry(activeRowEntry.id, { categoryId, tagId });
          }}
          onCreateTag={handleCreateTagInline}
          onRequestClose={() => setRowPicker(null)}
          preferPlacement="below"
          zIndexClassName="z-[10040]"
        />
      )}

      {/* Unified Quick-Add Preset Category & Tag Cascader */}
      {showNewCatPicker && newCatBtnRef.current && (
        <CategoryTagCascaderPopover
          anchorElement={newCatBtnRef.current}
          categories={categories}
          tags={tags}
          selectedCategoryId={newCatId}
          selectedTagId={newTagId}
          initialCategoryId={newCatId}
          onSelect={({ categoryId, tagId }) => {
            setNewCatId(categoryId);
            setNewTagId(tagId);
            setNewTagAutoAssigned(false);
          }}
          onCreateTag={handleCreateTagInline}
          onRequestClose={() => setShowNewCatPicker(false)}
          preferPlacement="above"
          zIndexClassName="z-[10040]"
        />
      )}

      {/* Row Mode Picker Popover (Focus / Rest / Pause) */}
      {rowKindPicker &&
        (() => {
          const targetEntry = entries.find((e) => e.id === rowKindPicker.entryId);
          if (!targetEntry) return null;
          const activeKind = getLedgerEntryKind(targetEntry);
          return (
            <PopoverPortal
              anchorElement={rowKindPicker.anchor}
              onRequestClose={() => setRowKindPicker(null)}
              preferPlacement="below"
              showArrow={false}
              zIndexClassName="z-[10040]"
            >
              <div className="w-56 rounded-xl bg-slate-900 border border-slate-800 shadow-2xl p-1 space-y-0.5">
                {(
                  [
                    {
                      key: 'focus',
                      label: 'Focus',
                      desc: 'Counts in awake stats & Expeditions',
                      Icon: Target,
                      tone: 'text-indigo-500',
                    },
                    {
                      key: 'rest',
                      label: 'Rest',
                      desc: 'Awake time, no Expedition rewards',
                      Icon: Coffee,
                      tone: 'text-emerald-500',
                    },
                    {
                      key: 'pause',
                      label: 'Pause',
                      desc: 'Excluded from awake stats & rewards',
                      Icon: Pause,
                      tone: 'text-amber-500',
                    },
                  ] as const
                ).map(({ key, label, desc, Icon, tone }) => {
                  const selected = activeKind === key;
                  return (
                    <button
                      key={key}
                      type="button"
                      onClick={() => {
                        if (key !== activeKind) {
                          handleSetEntryKind(targetEntry.id, key);
                        }
                        setRowKindPicker(null);
                      }}
                      className={cn(
                        'w-full flex items-start gap-2.5 px-2.5 py-2 rounded-lg text-left transition-colors cursor-pointer',
                        selected
                          ? 'bg-slate-800/90 text-slate-100'
                          : 'text-slate-300 hover:bg-slate-800/50 hover:text-slate-100'
                      )}
                    >
                      <Icon size={13} className={cn('mt-0.5 shrink-0', tone)} />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-2 text-xs font-semibold">
                          <span>{label}</span>
                          {selected && <Check size={12} className="ld-indigo shrink-0" />}
                        </div>
                        <div className="text-[10.5px] text-slate-500 leading-snug mt-0.5">
                          {desc}
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            </PopoverPortal>
          );
        })()}

      {/* Quick-Add Mode Picker Popover */}
      {showNewKindPicker && newKindBtnRef.current && (
        <PopoverPortal
          anchorElement={newKindBtnRef.current}
          onRequestClose={() => setShowNewKindPicker(false)}
          preferPlacement="above"
          showArrow={false}
          zIndexClassName="z-[10040]"
        >
          <div className="w-56 rounded-xl bg-slate-900 border border-slate-800 shadow-2xl p-1 space-y-0.5">
            {(
              [
                {
                  key: 'focus',
                  label: 'Focus',
                  desc: 'Counts in awake stats & Expeditions',
                  Icon: Target,
                  tone: 'text-indigo-500',
                },
                {
                  key: 'rest',
                  label: 'Rest',
                  desc: 'Awake time, no Expedition rewards',
                  Icon: Coffee,
                  tone: 'text-emerald-500',
                },
                {
                  key: 'pause',
                  label: 'Pause',
                  desc: 'Excluded from awake stats & rewards',
                  Icon: Pause,
                  tone: 'text-amber-500',
                },
              ] as const
            ).map(({ key, label, desc, Icon, tone }) => {
              const selected = newEntryKind === key;
              return (
                <button
                  key={key}
                  type="button"
                  onClick={() => {
                    setNewEntryKind(key);
                    if (key !== 'focus') setNewExpeditionId('');
                    setShowNewKindPicker(false);
                  }}
                  className={cn(
                    'w-full flex items-start gap-2.5 px-2.5 py-2 rounded-lg text-left transition-colors cursor-pointer',
                    selected
                      ? 'bg-slate-800/90 text-slate-100'
                      : 'text-slate-300 hover:bg-slate-800/50 hover:text-slate-100'
                  )}
                >
                  <Icon size={13} className={cn('mt-0.5 shrink-0', tone)} />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2 text-xs font-semibold">
                      <span>{label}</span>
                      {selected && <Check size={12} className="ld-indigo shrink-0" />}
                    </div>
                    <div className="text-[10.5px] text-slate-500 leading-snug mt-0.5">
                      {desc}
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        </PopoverPortal>
      )}

      {/* Unified Bulk Classify Cascader */}
      {bulkCatAnchor && selectedRowIds.size > 0 && (
        <CategoryTagCascaderPopover
          anchorElement={bulkCatAnchor}
          categories={categories}
          tags={tags}
          selectedCategoryId={null}
          selectedTagId={undefined}
          onSelect={handleBulkClassify}
          onCreateTag={handleCreateTagInline}
          onRequestClose={() => setBulkCatAnchor(null)}
          preferPlacement="below"
          zIndexClassName="z-[10040]"
        />
      )}

      {/* Split Mixed Block Modal */}
      {splitTarget &&
        createPortal(
          <div className="fixed inset-0 z-[125] flex items-center justify-center bg-slate-950/65 p-4">
            <div className="fixed inset-0" onClick={closeSplitModal} />
            <div
              role="dialog"
              aria-modal="true"
              aria-label="Split Mixed Interval"
              className="relative z-10 w-full max-w-lg max-h-[88dvh] flex flex-col rounded-2xl bg-slate-900 border border-slate-800 shadow-2xl overflow-hidden"
            >
              <div className="flex items-center justify-between gap-3 px-5 py-3.5 border-b border-slate-800 shrink-0">
                <div className="min-w-0">
                  <h3 className="text-[15px] font-bold text-slate-100 tracking-tight truncate">
                    Split Mixed Interval
                  </h3>
                  <div className="flex items-center gap-1.5 text-[11px] text-slate-500 mt-0.5 truncate">
                    <span className="font-medium text-slate-300 truncate">{splitTarget.event}</span>
                    <span className="shrink-0 font-mono tabular-nums">
                      · {formatIsoToHHMM(splitTarget.startedAt)}–{splitLastEndLabel} (
                      {formatMinutesCompact(splitOriginalMinutes)})
                    </span>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={closeSplitModal}
                  className="w-8 h-8 rounded-lg flex items-center justify-center text-slate-400 hover:text-slate-100 hover:bg-slate-800/70 transition-colors cursor-pointer shrink-0"
                  aria-label="Close split modal"
                >
                  <X size={16} />
                </button>
              </div>

              <div className="flex-1 min-h-0 overflow-y-auto custom-scrollbar px-5 py-4 space-y-4">
                {/* Proportional split bar */}
                <div className="space-y-1.5">
                  <div className="flex h-2 w-full overflow-hidden rounded-full bg-slate-800">
                    {splitSegmentViews.map(({ seg }) => {
                      const segCat = seg.categoryId ? catMap.get(seg.categoryId) : undefined;
                      const segTag = seg.tagId ? tagMap.get(seg.tagId) : undefined;
                      const colorStyle = segCat
                        ? TAG_COLOR_STYLES[segCat.color]
                        : segTag
                        ? TAG_COLOR_STYLES[segTag.color]
                        : null;
                      return (
                        <div
                          key={seg.id}
                          style={{
                            width: `${(seg.durationMin / Math.max(1, splitTotalMinutes)) * 100}%`,
                            backgroundColor: colorStyle?.hex || '#64748b',
                          }}
                          className="h-full border-r border-slate-900/70 last:border-r-0 transition-all"
                          title={`${seg.event || splitTarget.event} · ${formatMinutesCompact(seg.durationMin)}`}
                        />
                      );
                    })}
                  </div>
                  <div className="flex items-center justify-between gap-2 text-[10.5px] font-mono font-medium text-slate-500 tabular-nums">
                    <span>{formatIsoToHHMM(splitTarget.startedAt)}</span>
                    <span>
                      {splitSegments.length} parts · {formatMinutesCompact(splitTotalMinutes)}
                    </span>
                    <span>{splitLastEndLabel}</span>
                  </div>
                </div>

                {/* Hairline-separated flat segment rows */}
                <div className="rounded-xl border border-slate-800 divide-y divide-slate-800/70 overflow-hidden bg-slate-950/35">
                  {splitSegmentViews.map(({ seg, index, isLast, startLabel, endLabel }) => {
                    const segCat = seg.categoryId ? catMap.get(seg.categoryId) : undefined;
                    const segTag = seg.tagId ? tagMap.get(seg.tagId) : undefined;
                    const colorStyle = segCat
                      ? TAG_COLOR_STYLES[segCat.color]
                      : segTag
                      ? TAG_COLOR_STYLES[segTag.color]
                      : null;
                    const pickerOpen = splitPicker?.segmentId === seg.id;
                    return (
                      <div
                        key={seg.id}
                        className={cn(
                          'p-3 space-y-2.5 transition-colors',
                          pickerOpen && 'bg-indigo-500/[0.05]'
                        )}
                      >
                        <div className="flex items-center justify-between gap-2 flex-wrap">
                          <div className="flex items-center gap-2 min-w-0 flex-wrap">
                            <span className="text-[11px] font-mono font-bold ld-indigo tabular-nums w-4 text-center shrink-0">
                              {index + 1}
                            </span>
                            <div className="flex items-center gap-1 font-mono text-xs font-semibold tabular-nums text-slate-200">
                              <span className="text-slate-400">{startLabel}</span>
                              <span className="text-slate-600">–</span>
                              {isLast ? (
                                <span>{endLabel}</span>
                              ) : (
                                <input
                                  type="text"
                                  inputMode="numeric"
                                  maxLength={5}
                                  value={
                                    splitBoundaryDraft?.segmentId === seg.id
                                      ? splitBoundaryDraft.value
                                      : endLabel
                                  }
                                  onFocus={(e) => {
                                    const input = e.currentTarget;
                                    setSplitBoundaryDraft({
                                      segmentId: seg.id,
                                      value: endLabel,
                                    });
                                    requestAnimationFrame(() => input.select());
                                  }}
                                  onChange={(e) =>
                                    setSplitBoundaryDraft({
                                      segmentId: seg.id,
                                      value: e.target.value,
                                    })
                                  }
                                  onBlur={(e) => {
                                    const value = e.currentTarget.value;
                                    setSplitBoundaryDraft(null);
                                    handleCommitSplitBoundary(seg.id, value);
                                  }}
                                  onKeyDown={(e) => {
                                    if (e.key === 'Enter') e.currentTarget.blur();
                                  }}
                                  aria-label={`Part ${index + 1} cut time`}
                                  title="Cut time (HH:mm)"
                                  className="w-[54px] h-6 bg-slate-900 border border-slate-800 rounded-md px-1.5 text-center text-slate-100 focus:outline-none focus:border-indigo-500 transition-colors theme-caret"
                                />
                              )}
                            </div>
                            <span className="text-[11px] font-mono font-medium text-slate-500 tabular-nums">
                              · {formatMinutesCompact(seg.durationMin)}
                            </span>
                          </div>
                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              onClick={() => handleSplitSegment(seg.id)}
                              disabled={seg.durationMin < 2}
                              title="Split this part in half"
                              className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-semibold ld-amber hover:bg-amber-500/10 disabled:opacity-35 disabled:cursor-not-allowed transition-colors cursor-pointer"
                            >
                              <Scissors size={11.5} />
                              Split
                            </button>
                            {splitSegments.length > 2 && (
                              <button
                                type="button"
                                onClick={() => handleRemoveSplitSegment(seg.id)}
                                title={
                                  index === 0
                                    ? 'Remove this part and merge its time into the next part'
                                    : 'Remove this part and merge its time into the previous part'
                                }
                                aria-label={`Remove part ${index + 1}`}
                                className="w-6 h-6 rounded-md flex items-center justify-center text-slate-500 hover:text-rose-500 hover:bg-slate-800/70 transition-colors cursor-pointer"
                              >
                                <X size={12.5} />
                              </button>
                            )}
                          </div>
                        </div>
                        <div className="flex flex-col sm:flex-row gap-2">
                          <input
                            type="text"
                            value={seg.event}
                            onChange={(e) => {
                              const value = e.target.value;
                              setSplitSegments((prev) =>
                                prev.map((item) =>
                                  item.id === seg.id ? { ...item, event: value } : item
                                )
                              );
                            }}
                            placeholder={`Part ${index + 1} activity name...`}
                            className="flex-1 min-w-0 h-8.5 bg-slate-950/65 border border-slate-800 rounded-lg px-2.5 text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-indigo-500 transition-colors theme-caret"
                          />
                          <button
                            type="button"
                            onClick={(e) =>
                              setSplitPicker(
                                pickerOpen
                                  ? null
                                  : { segmentId: seg.id, anchor: e.currentTarget }
                              )
                            }
                            className={cn(
                              'h-8.5 inline-flex items-center justify-between gap-2 min-w-0 sm:w-[196px] px-2.5 rounded-lg border text-xs transition-colors cursor-pointer',
                              pickerOpen
                                ? 'bg-slate-950/80 border-indigo-500 text-slate-100'
                                : 'bg-slate-950/65 border-slate-800 hover:border-slate-700 text-slate-200'
                            )}
                            title="Choose Category & Tag"
                          >
                            <span className="flex items-center gap-2 min-w-0">
                              <span
                                className={cn(
                                  'w-2 h-2 rounded-full shrink-0',
                                  colorStyle?.dot || 'bg-slate-600'
                                )}
                              />
                              <span className="truncate">
                                {segCat || segTag ? (
                                  <>
                                    <span className="font-semibold text-slate-100">
                                      {segCat?.name || 'Category'}
                                    </span>
                                    {segTag && (
                                      <span className="text-slate-400 font-medium">
                                        {' '}
                                        · #{segTag.name}
                                      </span>
                                    )}
                                  </>
                                ) : (
                                  <span className="text-slate-400">Category & Tag...</span>
                                )}
                              </span>
                            </span>
                            <ChevronDown
                              size={12.5}
                              className={cn(
                                'text-slate-500 shrink-0 transition-transform',
                                pickerOpen && 'rotate-180 ld-indigo'
                              )}
                            />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              <div className="flex items-center justify-end gap-2 px-5 py-3 border-t border-slate-800 shrink-0">
                <button
                  type="button"
                  onClick={closeSplitModal}
                  className="h-8 px-3.5 rounded-lg text-xs font-semibold text-slate-400 hover:text-slate-100 hover:bg-slate-800/70 transition-colors cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleConfirmSplit}
                  className="h-8 inline-flex items-center gap-1.5 px-4 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold transition-colors cursor-pointer"
                >
                  <Check size={13.5} />
                  Split into {splitSegments.length} Parts
                </button>
              </div>
            </div>
          </div>,
          document.body
        )}

      {splitPicker && splitPickerSegment && (
        <CategoryTagCascaderPopover
          anchorElement={splitPicker.anchor}
          categories={categories}
          tags={tags}
          selectedCategoryId={splitPickerSegment.categoryId}
          selectedTagId={splitPickerSegment.tagId}
          initialCategoryId={splitPickerSegment.categoryId}
          onSelect={({ categoryId, tagId }) => {
            setSplitSegments((prev) =>
              prev.map((item) =>
                item.id === splitPickerSegment.id ? { ...item, categoryId, tagId } : item
              )
            );
          }}
          onCreateTag={handleCreateTagInline}
          onRequestClose={() => setSplitPicker(null)}
          preferPlacement="below"
          zIndexClassName="z-[10040]"
        />
      )}

      {/* Floating Undo / Status Toast */}
      {(activeUndoSnapshot || toastMsg) &&
        createPortal(
          <div className="fixed bottom-5 left-1/2 -translate-x-1/2 z-[10060] px-4 w-full max-w-md flex justify-center pointer-events-none">
            {activeUndoSnapshot ? (
              <div
                role="status"
                aria-live="polite"
                className="pointer-events-auto inline-flex items-center gap-3 pl-3.5 pr-2 py-2 rounded-xl bg-slate-900 border border-slate-700/80 shadow-2xl text-xs"
              >
                <span className="font-semibold text-slate-200 truncate max-w-[220px]">
                  {activeUndoSnapshot.label}
                </span>
                <button
                  type="button"
                  onClick={handleUndo}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-indigo-600/15 hover:bg-indigo-600/25 border border-indigo-500/40 font-bold ld-indigo transition-colors cursor-pointer shrink-0"
                  title="Undo (Cmd/Ctrl + Z)"
                >
                  <Undo2 size={12.5} />
                  <span>Undo</span>
                  <span className="hidden sm:inline text-[10px] font-mono opacity-75">⌘Z</span>
                </button>
                <button
                  type="button"
                  onClick={() => setActiveUndoId(null)}
                  className="w-6 h-6 rounded-md flex items-center justify-center text-slate-500 hover:text-slate-200 hover:bg-slate-800/70 transition-colors cursor-pointer shrink-0"
                  aria-label="Dismiss undo notification"
                >
                  <X size={13} />
                </button>
              </div>
            ) : (
              toastMsg && (
                <div
                  role="status"
                  aria-live="polite"
                  className="pointer-events-auto inline-flex items-center gap-2.5 pl-3.5 pr-2 py-2 rounded-xl bg-slate-900 border border-indigo-500/40 shadow-2xl text-xs font-semibold ld-indigo"
                >
                  <span>{toastMsg}</span>
                  <button
                    type="button"
                    onClick={() => setToastMsg(null)}
                    className="w-5 h-5 rounded-md flex items-center justify-center text-slate-500 hover:text-slate-200 transition-colors cursor-pointer"
                    aria-label="Dismiss notification"
                  >
                    <X size={12} />
                  </button>
                </div>
              )
            )}
          </div>,
          document.body
        )}

      {/* Lazy Modals */}
      <Suspense fallback={null}>
        {showCatManager && (
          <TagRegistryModal
            isOpen={showCatManager}
            onClose={() => setShowCatManager(false)}
            categories={categories}
            tags={state.tags || []}
            usage={tagRegistryUsage}
            onSave={handleSaveTagRegistry}
            ledgerEntries={entries}
            timeSettings={state.timeSettings}
            onRematchEntries={(matches, nextCats) => {
              commitEntriesWithUndo(
                `Re-matched ${matches.length} unclassified entr${matches.length === 1 ? 'y' : 'ies'}`,
                (prev) =>
                  applyRematchUnclassifiedLedgerEntries(prev, matches, nextCats, state.timeSettings)
              );
            }}
            onRestoreEntries={(prevEntries) => {
              entriesRef.current = prevEntries;
              setState((prev) => ({
                ...prev,
                ledgerEntries: prevEntries,
                lastUpdated: new Date().toISOString(),
              }));
              showToast('Undid unclassified re-match');
            }}
          />
        )}

        {showImportModal && (
          <LedgerImportModal
            isOpen={showImportModal}
            onClose={() => setShowImportModal(false)}
            defaultDate={selectedDate}
            categories={activeCategories}
            tags={tags}
            existingEntries={entries}
            legacyHistory={state.history || []}
            dungeons={dungeons}
            majorDungeons={majorDungeons}
            timeSettings={state.timeSettings}
            onConfirmImport={(nextEntries, summaryMsg) => {
              entriesRef.current = nextEntries;
              if (onImportLedgerEntries) {
                onImportLedgerEntries(nextEntries);
              } else {
                setState((prev) => ({
                  ...prev,
                  ledgerEntries: nextEntries,
                  lastUpdated: new Date().toISOString(),
                }));
              }
              showToast(summaryMsg);
            }}
          />
        )}
      </Suspense>
    </div>
  );
};
