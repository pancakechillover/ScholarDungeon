import { MarkdownEditor } from "../common/MarkdownEditor";
import React, { useState, useRef, useMemo, useEffect, useCallback } from 'react';
import { 

  format, subDays, addDays, parseISO, isValid
} from 'date-fns';
import { motion } from 'motion/react';
import {
  BookOpen, ChevronLeft, ChevronRight,
  PanelLeftClose, PanelLeftOpen,
  Star, Calculator, SlidersHorizontal, Heart,
  Download, Search,
  Clock, Target, Zap,
  Compass, Bookmark, BookmarkCheck, Calendar, X
} from 'lucide-react';
import { AppState, Dungeon, MajorDungeon } from '../../types';
import { cn, getSessionEffectiveMinutes, getSettlementDay, isSettlementToday, getDayStartHour, getSessionEndTime } from '../../lib/utils';
import { DurationText } from '../common/DurationText';
import { getEffectiveTargetFocusMinutes } from '../../lib/workstationUtils';
import { DatePicker } from '../common/DatePicker';
import { EfficiencyDetailsModal } from '../record/EfficiencyDetailsModal';
import { BatchExportModal } from '../modals/BatchExportModal';
import { MoodSelector } from '../common/MoodSelector';
import { StarRating } from '../common/StarRating';
import { ReflectionHeaderControls } from '../common/ReflectionHeaderControls';
import { useEditorTypography, getTitleFontSize } from '../../hooks/useEditorTypography';

import { playSound } from '../../lib/sound';
import { registerSaveShortcut } from '../../lib/saveShortcut';

export interface JournalViewProps {
  state: AppState;
  saveDailyLog: (date: string, rating: number, reflection: string, mood?: string, title?: string) => void;
  onUpdateState?: (updates: Partial<AppState>) => void;
  dungeons?: Dungeon[];
  majorDungeons?: MajorDungeon[];
  onBack?: () => void;
  initialDate?: Date;
}

export const JournalView: React.FC<JournalViewProps> = ({
  state,
  saveDailyLog,
  onUpdateState,
  onBack,
  initialDate
}) => {
  // Resolve initial peak date
  const getInitialPeakDate = () => {
    if (initialDate && isValid(initialDate)) return initialDate;

    // Single source of truth: today's settlement label decides the date to open on
    let now = new Date();
    if (state.timezone) {
      try {
        const str = now.toLocaleString('en-US', { timeZone: state.timezone });
        now = new Date(str);
      } catch (e) {
        console.error("Timezone error:", e);
      }
    }

    const [y, m, d] = getSettlementDay(now, state.timeSettings).split('-').map(Number);
    return new Date(y, m - 1, d);
  };

  const [selectedDate, setSelectedDate] = useState<Date>(getInitialPeakDate());
  useEffect(() => {
    if (initialDate && isValid(initialDate)) {
      setSelectedDate(initialDate);
    }
  }, [initialDate]);
  const selectedDateStr = format(selectedDate, 'yyyy-MM-dd');

  // The heading scales with the entry body, never below it.
  const { fontSize: bodyFontSize } = useEditorTypography();
  const titleFontSize = getTitleFontSize(bodyFontSize);
  const [, setPageFlipDirection] = useState<'left' | 'right'>('right');

  // Logs state
  const dailyLogs = state.dailyLogs || {};
  const currentSavedLog = dailyLogs[selectedDateStr];

  // Bookmarks state (stored in state.journalBookmarks or fallback to localStorage)
  const bookmarks = useMemo(() => {
    return (state.journalBookmarks || []).filter(b => typeof b === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(b));
  }, [state.journalBookmarks]);

  const isCurrentDateBookmarked = bookmarks.includes(selectedDateStr);

  const toggleBookmark = (dateToToggle = selectedDateStr) => {
    let updated: string[];
    const isBookmarked = bookmarks.includes(dateToToggle);
    if (isBookmarked) {
      updated = bookmarks.filter(d => d !== dateToToggle);
      playSound('click', state.soundVolume, state.soundEnabled);
    } else {
      updated = [...bookmarks, dateToToggle].sort().reverse();
      playSound('success', state.soundVolume, state.soundEnabled);
    }
    if (onUpdateState) {
      onUpdateState({ journalBookmarks: updated });
    }
  };

  // Editor states
  const [rating, setRating] = useState<number>(currentSavedLog?.rating || 0);
  const [reflection, setReflection] = useState<string>(currentSavedLog?.reflection || '');
  const [mood, setMood] = useState<string | undefined>(currentSavedLog?.mood);
  const [title, setTitle] = useState<string>(currentSavedLog?.title || '');
  const [showEfficiencyDetails, setShowEfficiencyDetails] = useState(false);
  const [showBatchExport, setShowBatchExport] = useState(false);

  const [customTargetHours, setCustomTargetHours] = useState<number | null>(null);
  const [isCalculating, setIsCalculating] = useState(false);
  const [_saveStatus, setSaveStatus] = useState<'saved' | 'unsaved' | 'saving'>('saved');

  // Sync editor when switching dates
  const isSwitchingDateRef = useRef(false);

  /**
   * Only a real date change may reset the editor.
   *
   * This effect also depends on `dailyLogs`, which the 800ms autosave updates —
   * so it used to re-run right after every save and call setIsQuickEditing(false),
   * kicking the user out of the editor a second after they started typing.
   */
  const lastLoadedDateRef = useRef(selectedDateStr);

  useEffect(() => {
    const dateChanged = lastLoadedDateRef.current !== selectedDateStr;
    if (!dateChanged) return;
    lastLoadedDateRef.current = selectedDateStr;

    isSwitchingDateRef.current = true;
    const log = dailyLogs[selectedDateStr];
    setRating(log?.rating || 0);
    setTitle(log?.title || '');

    let initialReflection = log?.reflection || '';
    if (!initialReflection.trim() && state.autoLoadTemplateId && state.reflectionTemplates) {
      const tpl = state.reflectionTemplates.find((t) => t.id === state.autoLoadTemplateId);
      if (tpl) {
        const tplText = (state.autoLoadTemplateMode === 'example' && tpl.exampleContent)
          ? tpl.exampleContent
          : tpl.content;
        if (tplText) {
          initialReflection = tplText;
        }
      }
    }

    setReflection(initialReflection);
    setMood(log?.mood);
    setSaveStatus('saved');
    setTimeout(() => {
      isSwitchingDateRef.current = false;
    }, 50);
    // dailyLogs / template settings are read here but must not retrigger a reset
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedDateStr]);

  const autoSaveTimerRef = useRef<NodeJS.Timeout | null>(null);

  // Track title changes & auto-save
  const handleTitleChange = (val: string) => {
    setTitle(val);
    if (!isSwitchingDateRef.current) {
      setSaveStatus('unsaved');
      if (autoSaveTimerRef.current) clearTimeout(autoSaveTimerRef.current);
      autoSaveTimerRef.current = setTimeout(() => {
        saveDailyLog(selectedDateStr, rating, reflection, mood, val);
        setSaveStatus('saved');
      }, 800);
    }
  };

  // Track changes & auto-save or mark unsaved
  const handleReflectionChange = (val: string) => {
    setReflection(val);
    if (!isSwitchingDateRef.current) {
      setSaveStatus('unsaved');
      if (autoSaveTimerRef.current) clearTimeout(autoSaveTimerRef.current);
      autoSaveTimerRef.current = setTimeout(() => {
        saveDailyLog(selectedDateStr, rating, val, mood, title);
        setSaveStatus('saved');
      }, 800);
    }
  };

  const handleMoodChange = (newMood?: string) => {
    setMood(newMood);
    saveDailyLog(selectedDateStr, rating, reflection, newMood, title);
    playSound('click', state.soundVolume, state.soundEnabled);
  };

  // Perform Save for reflection
  const handleSave = useCallback(() => {
    setSaveStatus('saving');
    saveDailyLog(selectedDateStr, rating, reflection, mood, title);
    playSound('success', state.soundVolume, state.soundEnabled);
    setTimeout(() => {
      setSaveStatus('saved');
    }, 300);
  }, [saveDailyLog, selectedDateStr, rating, reflection, mood, title, state.soundVolume, state.soundEnabled]);

  // Keyboard shortcut Ctrl+S / Cmd+S to save
  useEffect(() => registerSaveShortcut(handleSave), [handleSave]);

  // Date indicators for DatePicker
  const dateIndicators = useMemo(() => {
    const res: Record<string, { highlight?: boolean; star?: boolean }> = {};
    if (state.history) {
      for (const session of state.history) {
        const endIso = getSessionEndTime(session);
        if (!endIso) continue;
        const d = endIso.substring(0, 10);
        if (!res[d]) res[d] = {};
        res[d].highlight = true;
      }
    }
    if (state.dailyLogs) {
      for (const [dateStr, log] of Object.entries(state.dailyLogs)) {
        if (log && (log.reflection || log.rating > 0 || log.mood)) {
          if (!res[dateStr]) res[dateStr] = {};
          res[dateStr].star = true;
        }
      }
    }
    return res;
  }, [state.history, state.dailyLogs]);

  // Period info helper
  const ts = state.timeSettings || {
    morning: { start: 8, end: 12 },
    afternoon: { start: 14, end: 18 },
    night: { start: 20, end: 24 }
  };

  const getPeriodInfo = useCallback((date: Date) => {
    let localDate = new Date(date);
    if (!date || isNaN(localDate.getTime())) {
      localDate = new Date();
    }
    if (state.timezone) {
      try {
        const str = localDate.toLocaleString('en-US', { timeZone: state.timezone });
        const parsed = new Date(str);
        if (!isNaN(parsed.getTime())) {
          localDate = parsed;
        }
      } catch (e) {}
    }
    const hour = localDate.getHours();
    
    if (ts.morning.start > ts.morning.end) {
      if (hour >= ts.morning.start) return { period: 'Morning', assignedDate: localDate };
      if (hour < ts.morning.end) return { period: 'Morning', assignedDate: subDays(localDate, 1) };
    } else if (hour >= ts.morning.start && hour < ts.morning.end) {
      return { period: 'Morning', assignedDate: localDate };
    }
    
    if (ts.afternoon.start > ts.afternoon.end) {
      if (hour >= ts.afternoon.start) return { period: 'Afternoon', assignedDate: localDate };
      if (hour < ts.afternoon.end) return { period: 'Afternoon', assignedDate: subDays(localDate, 1) };
    } else if (hour >= ts.afternoon.start && hour < ts.afternoon.end) {
      return { period: 'Afternoon', assignedDate: localDate };
    }

    if (ts.night.start > ts.night.end) {
      if (hour >= ts.night.start) return { period: 'Night', assignedDate: localDate };
      if (hour < ts.night.end) return { period: 'Night', assignedDate: subDays(localDate, 1) };
    } else if (hour >= ts.night.start && hour < ts.night.end) {
      return { period: 'Night', assignedDate: localDate };
    }

    const resetHour = ts.night.end;
    if (hour < resetHour) {
      return { period: 'Other', assignedDate: subDays(localDate, 1) };
    }
    return { period: 'Other', assignedDate: localDate };
  }, [state.timezone, ts]);

  // Selected date statistics (focus minutes & distractions)
  const selectedDayStats = useMemo(() => {
    const sessions = (state.history || []).filter(s => {
      const endIso = getSessionEndTime(s);
      if (!endIso) return false;
      const d = parseISO(endIso);
      if (!isValid(d)) return false;
      const info = getPeriodInfo(d);
      return format(info.assignedDate, 'yyyy-MM-dd') === selectedDateStr;
    });

    let effectiveMinutes = 0;
    let totalDistractions = 0;
    let completedSessionsCount = 0;

    sessions.forEach(s => {
      effectiveMinutes += getSessionEffectiveMinutes(s);
      if (s.duration > 0 || (s.focusDuration && s.focusDuration > 0)) {
        completedSessionsCount++;
      }
      if (s.distractions) {
        if (typeof s.distractions === 'number') {
          totalDistractions += isNaN(s.distractions) ? 0 : s.distractions;
        } else if (typeof s.distractions === 'object') {
          totalDistractions += (Number(s.distractions.internal) || 0) + (Number(s.distractions.external) || 0) + (Number(s.distractions.unavoidable) || 0);
        }
      }
    });

    const targetFocusStats = getEffectiveTargetFocusMinutes(
      selectedDateStr,
      state,
      effectiveMinutes
    );
    const defaultTargetHours = targetFocusStats.targetHours;

    return {
      effectiveMinutes,
      totalDistractions,
      completedSessionsCount,
      defaultTargetHours,
      targetSource: targetFocusStats.source,
      workstationMinutes: targetFocusStats.workstationMinutes,
      workstationIntervalCount: targetFocusStats.intervalCount,
      conversionRate: targetFocusStats.conversionRate,
      completionPercent: Math.min(100, Math.round((effectiveMinutes / (defaultTargetHours * 60)) * 100))
    };
  }, [state.history, state.workstationLogs, state.activeWorkstationSession, state.useSameDailyProgressGoalEveryDay, state.dailyProgressGoal, state.dailyProgressGoalConfig, selectedDate, selectedDateStr, getPeriodInfo]);

  // Navigate day helper with page flip animation
  const navigateDay = (direction: 'prev' | 'next') => {
    setPageFlipDirection(direction === 'prev' ? 'left' : 'right');
    playSound('pageTurn', state.soundVolume, state.soundEnabled);
    if (direction === 'prev') {
      setSelectedDate(prev => subDays(prev, 1));
    } else {
      setSelectedDate(prev => addDays(prev, 1));
    }
  };

  // Handle star rating change
  const handleRatingChange = (newScore: number) => {
    setRating(newScore);
    saveDailyLog(selectedDateStr, newScore, reflection, mood, title);
    playSound('click', state.soundVolume, state.soundEnabled);
  };

  // Auto-calculate rating formula
  const handleAutoCalculate = () => {
    setIsCalculating(true);

    const actualHours = selectedDayStats.effectiveMinutes / 60;
    const targetHours = customTargetHours !== null ? customTargetHours : selectedDayStats.defaultTargetHours;
    const distractions = selectedDayStats.totalDistractions;

    const b = state.efficiencyRatingConfig?.maxDistractionsPerHour ?? 10;
    const c = (state.efficiencyRatingConfig?.completionRateWeight ?? 70) / 100;
    const d = (state.efficiencyRatingConfig?.focusQualityWeight ?? 30) / 100;
    const isCapped = state.efficiencyRatingConfig?.capMetrics !== false;

    let calculatedRating = 0;

    if (actualHours > 0) {
      const targetCompletionRate = targetHours > 0 ? actualHours / targetHours : 0;
      const normalizedCompletion = isCapped ? Math.min(1.0, targetCompletionRate) : targetCompletionRate;

      const distractionRate = distractions / actualHours;
      const penaltyRatio = b > 0 ? distractionRate / b : 0;
      const rawFocusDegree = 1.0 - penaltyRatio;
      const focusDegree = isCapped ? Math.max(0.0, rawFocusDegree) : rawFocusDegree;

      const finalEfficiency = (c * normalizedCompletion) + (d * focusDegree);
      calculatedRating = isCapped ? Math.max(0, Math.min(5, finalEfficiency * 5)) : (finalEfficiency * 5);
    }

    setTimeout(() => {
      setRating(calculatedRating);
      saveDailyLog(selectedDateStr, calculatedRating, reflection, mood, title);
      setIsCalculating(false);
      playSound('calculate', state.soundVolume, state.soundEnabled);
    }, 450);
  };

  // Word count helper
  const wordCount = useMemo(() => {
    const trimmed = reflection.trim();
    if (!trimmed) return 0;
    return trimmed.split(/\s+/).length;
  }, [reflection]);

  // Date boundaries for header subtitle display (aligned with Agenda & Workstation).
  // The hour comes from getDayStartHour, not from the morning block directly: a
  // night period that crosses midnight is what actually opens the day, so taking
  // morning.start showed 04:00 for a day that really begins at 03:00.
  const borderHour = getDayStartHour(state.timeSettings);
  const viewStartTime = useMemo(() => {
    const st = new Date(selectedDate);
    st.setHours(borderHour, 0, 0, 0);
    return st;
  }, [selectedDate, borderHour]);

  const viewEndTime = useMemo(() => {
    const et = new Date(viewStartTime);
    et.setDate(et.getDate() + 1);
    return et;
  }, [viewStartTime]);

  /** Every day that actually has content — reflection, rating or mood. */
  const entryDates = React.useMemo(() => {
    const logs = state.dailyLogs || {};
    return Object.keys(logs)
      .filter((d) => {
        const log = logs[d];
        if (!log) return false;
        return Boolean((log.reflection || '').trim() || log.rating || log.mood || (log.title || '').trim());
      })
      .sort((a, b) => b.localeCompare(a));
  }, [state.dailyLogs]);

  const [railCollapsed, setRailCollapsed] = React.useState(false);
  const [entrySearch, setEntrySearch] = React.useState('');
  const [entryFilter, setEntryFilter] = React.useState<'all' | 'notes' | 'starred'>('all');

  const visibleEntries = React.useMemo(() => {
    return entryDates.filter((d) => {
      const log = state.dailyLogs?.[d];
      if (entryFilter === 'starred' && !bookmarks.includes(d)) return false;
      if (entryFilter === 'notes' && !(log?.reflection || '').trim()) return false;
      if (entrySearch.trim()) {
        const q = entrySearch.toLowerCase();
        const hay = `${d} ${log?.title || ''} ${log?.reflection || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [entryDates, entryFilter, entrySearch, bookmarks, state.dailyLogs]);

  return (
    <div className="flex w-full h-full flex-1 min-h-0 overflow-hidden bg-slate-950">
      {/* Entries Sidebar Rail — aligned with SettingsNav styling */}
      <aside className={cn(
        'hidden md:flex shrink-0 border-slate-800 flex-col bg-slate-950 transition-[width,border] duration-200 ease-out overflow-hidden',
        railCollapsed ? 'w-0 border-r-0' : 'w-[220px] border-r'
      )}>
        <div className="px-3 py-3 border-b border-slate-800 flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-baseline gap-2 min-w-0">
            <span className="text-[10px] font-bold uppercase tracking-widest text-slate-500 truncate">Entries</span>
            <span className="text-[11px] font-mono text-indigo-400 tabular-nums shrink-0">{entryDates.length}</span>
          </div>
          <button
            type="button"
            onClick={() => setRailCollapsed(true)}
            title="Collapse entries"
            aria-label="Collapse entries"
            className="shrink-0 w-7 h-7 rounded-md text-slate-500 hover:text-slate-100 hover:bg-slate-800/70 flex items-center justify-center transition-colors cursor-pointer"
          >
            <PanelLeftClose size={14} />
          </button>
        </div>

        <div className="px-3 py-2.5 space-y-2 border-b border-slate-800 shrink-0">
          <div className="relative">
            <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-500 pointer-events-none" />
            <input
              value={entrySearch}
              onChange={(e) => setEntrySearch(e.target.value)}
              placeholder="Search entries"
              className="w-full bg-slate-900/60 border border-slate-800 rounded-md py-1.5 pl-8 pr-7 text-[12px] text-slate-300 placeholder:text-slate-500 focus:outline-none focus:border-indigo-500/60 transition-colors"
            />
            {entrySearch && (
              <button
                type="button"
                onClick={() => setEntrySearch('')}
                className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-500 hover:text-slate-200"
                aria-label="Clear search"
              >
                <X size={12} />
              </button>
            )}
          </div>
          <div className="flex gap-0.5 bg-slate-900/60 border border-slate-800 rounded-md p-0.5">
            {(['all', 'notes', 'starred'] as const).map((f) => (
              <button
                key={f}
                type="button"
                onClick={() => setEntryFilter(f)}
                className={cn(
                  'flex-1 py-1 rounded text-[10px] font-bold uppercase tracking-wide transition-colors cursor-pointer',
                  entryFilter === f
                    ? 'bg-slate-800/90 text-slate-100'
                    : 'text-slate-500 hover:text-slate-200'
                )}
              >
                {f}
              </button>
            ))}
          </div>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto custom-scrollbar py-1.5 px-2 space-y-0.5">
          {visibleEntries.length === 0 && (
            <p className="px-3 py-6 text-[11px] text-slate-500 italic text-center">No entries</p>
          )}
          {visibleEntries.map((d) => {
            const log = state.dailyLogs?.[d];
            const isSelected = d === selectedDateStr;
            const parsed = parseISO(d);
            const valid = isValid(parsed);
            const words = (log?.reflection || '').trim() ? (log?.reflection || '').trim().split(/\s+/).length : 0;
            const isBookmarked = bookmarks.includes(d);
            return (
              <button
                key={d}
                type="button"
                onClick={() => { if (d !== selectedDateStr) setSelectedDate(parsed); }}
                aria-current={isSelected ? 'page' : undefined}
                className={cn(
                  'w-full text-left px-2.5 py-2 rounded-md transition-colors border border-transparent cursor-pointer',
                  isSelected
                    ? 'bg-slate-800/70 text-slate-100 border-indigo-500/30'
                    : 'text-slate-400 hover:text-slate-100 hover:bg-slate-800/40'
                )}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className={cn('text-xs font-semibold truncate flex items-center gap-1', isSelected ? 'text-slate-100' : 'text-slate-200')}>
                    {isBookmarked && <BookmarkCheck size={11} className="text-indigo-400 shrink-0" />}
                    <span className="truncate">{log?.title?.trim() || (valid ? format(parsed, 'MMM dd') : d)}</span>
                  </span>
                  <span className="text-[10px] shrink-0 text-slate-500 font-mono">
                    {valid ? format(parsed, 'EEE') : ''}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2 mt-0.5">
                  <span className="text-[11px] truncate text-slate-500 capitalize">
                    {log?.mood || (words > 0 ? `${words}w` : 'Empty')}
                  </span>
                  {typeof log?.rating === 'number' && log.rating > 0 && (
                    <span className="text-[10px] font-mono tabular-nums shrink-0 text-indigo-400 font-semibold">
                      {Math.round(log.rating > 5 ? log.rating : (log.rating / 5) * 100)}%
                    </span>
                  )}
                </div>
              </button>
            );
          })}
        </div>
      </aside>

      {/* Main Content Area — flat chrome matching Ledger, Dungeons, Agenda & Settings */}
      <div className="flex-1 min-w-0 min-h-0 flex flex-col overflow-hidden bg-slate-900">
        {/* Compact single-row page header */}
        <div className="py-2.5 px-[var(--sd-page-px)] border-b border-slate-800 flex flex-wrap items-center justify-between gap-2 bg-slate-950/40 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            {railCollapsed && (
              <button
                type="button"
                onClick={() => setRailCollapsed(false)}
                title="Show entries"
                aria-label="Show entries"
                className="hidden md:flex w-8 h-8 rounded-md text-slate-400 hover:text-slate-100 hover:bg-slate-800/70 items-center justify-center transition-colors shrink-0 cursor-pointer"
              >
                <PanelLeftOpen size={16} />
              </button>
            )}
            <h2 className="text-lg sm:text-2xl font-black text-slate-50 tracking-tighter uppercase italic pr-2 flex items-center gap-2 leading-none">
              <BookOpen className="text-indigo-500 w-5 h-5 sm:w-6 sm:h-6 shrink-0" />
              <span>Journal</span>
            </h2>
            <span className="hidden lg:inline-flex items-center gap-1 text-[11px] font-mono text-slate-500 tabular-nums">
              <span className="text-indigo-400 font-semibold">{format(viewStartTime, 'MM/dd')}</span>
              <span>{format(viewStartTime, 'HH:mm')}</span>
              <span className="text-slate-600">→</span>
              <span>{format(viewEndTime, 'MM/dd')} {format(viewEndTime, 'HH:mm')}</span>
            </span>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <div className="flex items-center bg-slate-900 border border-slate-800 rounded-md p-0.5 shrink-0 h-8">
              <DatePicker
                value={selectedDateStr}
                onChange={(val) => val && setSelectedDate(parseISO(val))}
                indicators={dateIndicators}
                timeSettings={state.timeSettings}
                nav={{
                  onPrev: () => navigateDay('prev'),
                  onNext: () => navigateDay('next'),
                  onToday: () => setSelectedDate(parseISO(getSettlementDay(new Date(), state.timeSettings))),
                  size: 'sm',
                }}
              >
                <div className="px-2.5 text-xs font-semibold text-slate-200 whitespace-nowrap min-w-[84px] text-center hover:bg-slate-800/70 rounded h-7 transition-colors flex items-center justify-center cursor-pointer gap-1.5">
                  <Calendar size={13} className="text-indigo-500 shrink-0" />
                  <span>{isSettlementToday(selectedDate, state.timeSettings) ? 'Today' : format(selectedDate, 'MMM do')}</span>
                </div>
              </DatePicker>
            </div>

            <button
              type="button"
              onClick={() => toggleBookmark()}
              className={cn(
                'w-8 h-8 rounded-md flex items-center justify-center transition-colors shrink-0 cursor-pointer',
                isCurrentDateBookmarked
                  ? 'bg-indigo-500/15 text-indigo-400 hover:bg-indigo-500/25'
                  : 'text-slate-400 hover:text-slate-100 hover:bg-slate-800/70'
              )}
              title={isCurrentDateBookmarked ? 'Remove bookmark for this day' : 'Bookmark this day'}
              aria-label={isCurrentDateBookmarked ? 'Remove bookmark for this day' : 'Bookmark this day'}
            >
              {isCurrentDateBookmarked ? <BookmarkCheck size={16} /> : <Bookmark size={16} />}
            </button>

            <button
              type="button"
              onClick={() => setShowBatchExport(true)}
              className="h-8 px-2.5 rounded-md text-slate-400 hover:text-slate-100 hover:bg-slate-800/70 flex items-center justify-center gap-1.5 text-xs font-semibold transition-colors shrink-0 cursor-pointer"
              title="Batch Export"
            >
              <Download size={15} />
              <span className="hidden sm:inline">Export</span>
            </button>

            {onBack && (
              <>
                <span className="h-4 w-px bg-slate-800 mx-0.5 shrink-0" aria-hidden="true" />
                <button
                  type="button"
                  onClick={onBack}
                  className="w-8 h-8 rounded-md text-slate-400 hover:text-slate-100 hover:bg-slate-800/70 flex items-center justify-center transition-colors shrink-0 cursor-pointer"
                  title="Close Journal"
                  aria-label="Close Journal"
                >
                  <X size={17} />
                </button>
              </>
            )}
          </div>
        </div>

        {/* Flat 2-Column Workspace — viewport-locked on desktop, internal scrolling only */}
        <motion.div
          key={selectedDateStr}
          initial={{ opacity: 0.7 }}
          animate={{ opacity: 1 }}
          transition={{ duration: 0.16, ease: 'easeOut' }}
          className="sd-page-pad pb-4 lg:pb-5 flex-1 min-h-0 flex flex-col lg:flex-row gap-4 overflow-y-auto lg:overflow-hidden custom-scrollbar"
        >
          {/* Left Column: Day Snapshot, Mood, Efficiency & Bookmarks */}
          <div className="w-full lg:w-[296px] xl:w-[316px] shrink-0 bg-slate-900/40 border border-slate-800/80 rounded-xl divide-y divide-slate-800/60 lg:overflow-y-auto custom-scrollbar">
            {/* Today's Record */}
            <div className="p-4 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-bold uppercase tracking-wider text-slate-300 flex items-center gap-1.5">
                  <Compass size={14} className="text-indigo-400" />
                  <span>Today's Record</span>
                </h3>
                <span className="text-[11px] font-mono text-slate-500 tabular-nums">
                  {format(selectedDate, 'yyyy.MM.dd')}
                </span>
              </div>

              <div className="grid grid-cols-3 divide-x divide-slate-800/60">
                <div className="pr-2 text-center">
                  <div className="text-[10px] font-bold text-slate-500 uppercase tracking-wider flex items-center justify-center gap-1 mb-1">
                    <Clock size={10} className="text-indigo-400" /> Focus
                  </div>
                  <div className="text-sm font-black text-slate-100 font-mono tabular-nums">
                    <DurationText minutes={selectedDayStats.effectiveMinutes} />
                  </div>
                  <div className="text-[10px] text-slate-500 mt-0.5 tabular-nums">
                    {selectedDayStats.completionPercent}% of {selectedDayStats.targetSource === 'workstation' ? 'Desk' : 'Goal'}
                  </div>
                </div>

                <div className="px-2 text-center">
                  <div className="text-[10px] font-bold text-slate-500 uppercase tracking-wider flex items-center justify-center gap-1 mb-1">
                    <Zap size={10} className="text-amber-400" /> Distract.
                  </div>
                  <div className="text-sm font-black text-slate-100 font-mono tabular-nums">
                    {selectedDayStats.totalDistractions}
                  </div>
                  <div className="text-[10px] text-slate-500 mt-0.5 tabular-nums">
                    {selectedDayStats.effectiveMinutes > 0
                      ? `${(selectedDayStats.totalDistractions / (selectedDayStats.effectiveMinutes / 60)).toFixed(1)}/hr`
                      : '0/hr'}
                  </div>
                </div>

                <div className="pl-2 text-center">
                  <div className="text-[10px] font-bold text-slate-500 uppercase tracking-wider flex items-center justify-center gap-1 mb-1">
                    <Target size={10} className="text-emerald-400" /> Sessions
                  </div>
                  <div className="text-sm font-black text-slate-100 font-mono tabular-nums">
                    {selectedDayStats.completedSessionsCount}
                  </div>
                  <div className="text-[10px] text-slate-500 mt-0.5">Logged</div>
                </div>
              </div>
            </div>

            {/* Feelings */}
            <div className="p-4 space-y-2.5">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-bold uppercase tracking-wider text-slate-300 flex items-center gap-1.5">
                  <Heart size={14} className="text-rose-400" />
                  <span>Feelings</span>
                </h3>
                {mood && (
                  <span className="text-[10px] font-bold text-slate-400 capitalize px-2 py-0.5 rounded bg-slate-800/70 border border-slate-700/60">
                    {mood}
                  </span>
                )}
              </div>

              <MoodSelector
                value={mood}
                onChange={handleMoodChange}
                enabledMoods={state.enabledMoods}
                variant="grid"
              />
            </div>

            {/* Efficiency */}
            <div className="p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-xs font-bold uppercase tracking-wider text-slate-300 flex items-center gap-1.5">
                  <Star size={14} className="text-amber-400" />
                  <span>Efficiency</span>
                </h3>

                <div className="flex items-center gap-1">
                  <button
                    id="auto-calculate-rating-button"
                    type="button"
                    onClick={handleAutoCalculate}
                    disabled={isCalculating}
                    className={cn(
                      'h-7 px-2 bg-slate-800/70 hover:bg-slate-800 border border-slate-700/60 text-slate-300 hover:text-slate-100 rounded-md text-[11px] font-semibold flex items-center gap-1 transition-colors cursor-pointer',
                      isCalculating && 'opacity-70 cursor-wait'
                    )}
                    title="Auto-calculate rating using focus duration & distraction metrics"
                  >
                    <Calculator size={12} className={cn('text-indigo-400', isCalculating && 'animate-spin')} />
                    <span>Calculate</span>
                  </button>
                  <button
                    id="efficiency-formula-details-button"
                    type="button"
                    onClick={() => setShowEfficiencyDetails(true)}
                    className="w-7 h-7 bg-slate-800/70 hover:bg-slate-800 border border-slate-700/60 text-slate-400 hover:text-slate-100 rounded-md flex items-center justify-center transition-colors cursor-pointer"
                    title="View formula details, metrics, and customize parameters"
                    aria-label="Efficiency formula details"
                  >
                    <SlidersHorizontal size={12} />
                  </button>
                </div>
              </div>

              <div className="flex items-center justify-center py-2">
                <motion.div
                  className="flex justify-center gap-1"
                  animate={isCalculating ? { scale: [1, 1.1, 1] } : {}}
                  transition={{ duration: 0.4, ease: 'easeInOut' }}
                >
                  {state.efficiencyRatingConfig?.ratingDisplayPreference === 'efficiency' ? (
                    <span className={cn(
                      'text-3xl font-black font-mono tracking-tight tabular-nums',
                      rating > 0 ? 'text-indigo-400' : 'text-slate-500'
                    )}>
                      {rating > 0 ? `${((rating / 5) * 100).toFixed(1).replace(/\.0$/, '')}%` : 'None'}
                    </span>
                  ) : (
                    <StarRating
                      value={rating}
                      onChange={handleRatingChange}
                      size="lg"
                    />
                  )}
                </motion.div>
              </div>
            </div>

            {/* Bookmarks */}
            {bookmarks.length > 0 && (
              <div className="p-4 space-y-2.5">
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-slate-300 flex items-center gap-1.5">
                    <Bookmark size={13} className="text-indigo-400" />
                    <span>Bookmarks</span>
                  </h3>
                  <span className="text-[11px] font-mono text-slate-500 tabular-nums">{bookmarks.length}</span>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {bookmarks.map((bDate) => {
                    const isSelected = bDate === selectedDateStr;
                    const parsed = parseISO(bDate);
                    return (
                      <div
                        key={bDate}
                        className={cn(
                          'inline-flex items-center rounded-md border text-[11px] font-mono transition-colors',
                          isSelected
                            ? 'bg-indigo-500/15 border-indigo-500/40 text-indigo-400 font-bold'
                            : 'bg-slate-900/60 border-slate-800 text-slate-400 hover:border-slate-700 hover:text-slate-200'
                        )}
                      >
                        <button
                          type="button"
                          onClick={() => {
                            if (isValid(parsed)) {
                              setPageFlipDirection(bDate > selectedDateStr ? 'right' : 'left');
                              setSelectedDate(parsed);
                              playSound('pageTurn', state.soundVolume, state.soundEnabled);
                            }
                          }}
                          className="px-2 py-1 cursor-pointer"
                          title={`Jump to ${bDate}`}
                        >
                          {isValid(parsed) ? format(parsed, 'MMM dd') : bDate}
                        </button>
                        <button
                          type="button"
                          onClick={() => toggleBookmark(bDate)}
                          className="pr-1.5 pl-0.5 py-1 text-slate-500 hover:text-rose-400 transition-colors cursor-pointer"
                          title={`Remove bookmark for ${bDate}`}
                          aria-label={`Remove bookmark for ${bDate}`}
                        >
                          <X size={10} />
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          {/* Right Column: Spacious Writing Surface */}
          <div className="flex-1 min-w-0 min-h-[420px] lg:min-h-0 flex flex-col bg-slate-900/40 border border-slate-800/80 rounded-xl overflow-hidden">
            {/* Title & Editor Controls Bar */}
            <div className="px-4 py-2.5 border-b border-slate-800/60 flex flex-wrap items-center justify-between gap-2 shrink-0">
              <input
                type="text"
                value={title}
                onChange={(e) => handleTitleChange(e.target.value)}
                placeholder={format(selectedDate, 'MMM dd')}
                className="flex-1 min-w-[160px] bg-transparent font-bold text-slate-100 placeholder:text-slate-500 outline-none hover:bg-slate-800/40 focus:bg-slate-800/60 px-2 py-1 rounded-md border border-transparent focus:border-indigo-500/50 transition-colors"
                style={{ fontSize: `${titleFontSize}px` }}
                title="Journal Title (Click to customize)"
              />

              <div className="shrink-0">
                <ReflectionHeaderControls
                  reflection={reflection}
                  onSelectTemplate={handleReflectionChange}
                  templates={state.reflectionTemplates}
                  onUpdateTemplates={(templates) => onUpdateState?.({ reflectionTemplates: templates })}
                  autoLoadTemplateId={state.autoLoadTemplateId}
                  autoLoadTemplateMode={state.autoLoadTemplateMode}
                  onSetAutoLoadTemplate={(templateId, mode) => {
                    onUpdateState?.({
                      autoLoadTemplateId: templateId,
                      autoLoadTemplateMode: mode || 'empty'
                    });
                  }}
                  showCopy={true}
                  showImportExport={true}
                  onImportReflection={handleReflectionChange}
                  exportFileName={`Journal-${(title.trim() || selectedDateStr).replace(/[^a-zA-Z0-9_-]/g, '_')}.md`}
                />
              </div>
            </div>

            {/* Flush WYSIWYG MarkdownEditor */}
            <MarkdownEditor
              value={reflection}
              onChange={handleReflectionChange}
              placeholder={`Write your reflection for ${format(selectedDate, 'MMM do')}...`}
              className="flex-1 min-h-[280px] lg:min-h-0 border-0 rounded-none bg-transparent focus-within:border-transparent"
            />

            {/* Footer Navigation */}
            <div className="px-4 py-2 border-t border-slate-800/60 flex items-center justify-between text-xs text-slate-500 font-mono shrink-0">
              <button
                type="button"
                onClick={() => navigateDay('prev')}
                className="flex items-center gap-1 hover:text-indigo-400 transition-colors cursor-pointer"
              >
                <ChevronLeft size={14} />
                <span>Previous Entry</span>
              </button>
              <span className="font-bold text-slate-500 uppercase tracking-widest text-[10px]">
                {reflection.trim() ? `${wordCount} words` : 'Empty Page'}
              </span>
              <button
                type="button"
                onClick={() => navigateDay('next')}
                className="flex items-center gap-1 hover:text-indigo-400 transition-colors cursor-pointer"
              >
                <span>Next Entry</span>
                <ChevronRight size={14} />
              </button>
            </div>
          </div>
        </motion.div>

        <BatchExportModal isOpen={showBatchExport} onClose={() => setShowBatchExport(false)} state={state} />
        {showEfficiencyDetails && (
          <EfficiencyDetailsModal
            effectiveMinutes={selectedDayStats.effectiveMinutes}
            totalDistractions={selectedDayStats.totalDistractions}
            defaultTargetHours={selectedDayStats.defaultTargetHours}
            customTargetHours={customTargetHours}
            onUpdateCustomTargetHours={setCustomTargetHours}
            config={state.efficiencyRatingConfig || {}}
            targetSource={selectedDayStats.targetSource}
            workstationPresenceMinutes={selectedDayStats.workstationMinutes}
            workstationIntervalCount={selectedDayStats.workstationIntervalCount}
            _conversionRate={selectedDayStats.conversionRate}
            onUpdateConfig={(newConfig) => {
              onUpdateState?.({
                efficiencyRatingConfig: {
                  ...(state.efficiencyRatingConfig || {}),
                  ...newConfig
                }
              });
            }}
            onApplyRating={(calcRating) => {
              setRating(calcRating);
              saveDailyLog(selectedDateStr, calcRating, reflection, mood, title);
              setIsCalculating(true);
              playSound('calculate', state.soundVolume, state.soundEnabled);
              setTimeout(() => setIsCalculating(false), 600);
            }}
            onClose={() => setShowEfficiencyDetails(false)}
            state={state}
            onUpdateState={onUpdateState}
          />
        )}
      </div>
    </div>
  );
};
