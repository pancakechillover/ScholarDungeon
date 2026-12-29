import React, { createContext, useContext, useMemo, useState, useRef, useEffect } from 'react';
import { Calendar as CalendarIcon, ChevronLeft, ChevronRight, RotateCcw } from 'lucide-react';
import { format, addMonths, subMonths, addYears, subYears, getDaysInMonth, startOfMonth, getDay, isToday } from 'date-fns';
import { rafThrottle } from '../../lib/timing';
import { cn, getSettlementDay, isSettlementToday } from '../../lib/utils';
import { createPortal } from 'react-dom';

export type DatePickerIndicators = Record<string, { highlight?: boolean; star?: boolean }>;

/**
 * App-wide fallback record indicators so every DatePicker highlights days with
 * recorded activity even when a caller does not pass custom `indicators`.
 */
export const DatePickerIndicatorsContext = createContext<DatePickerIndicators>({});
export const DatePickerIndicatorsProvider = DatePickerIndicatorsContext.Provider;

/** Optional app-wide default timeSettings so "Today" respects night-owl boundaries. */
export const DatePickerTimeSettingsContext = createContext<any>(undefined);
export const DatePickerTimeSettingsProvider = DatePickerTimeSettingsContext.Provider;

const MONTH_SHORT_LABELS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const;

function parseLocalDateStr(raw: string | undefined): Date | null {
  if (!raw) return null;
  const match = raw.trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (match) {
    const y = Number(match[1]);
    const m = Number(match[2]);
    const d = Number(match[3]);
    const dt = new Date(y, m - 1, d);
    return Number.isNaN(dt.getTime()) ? null : dt;
  }
  const fallback = new Date(raw);
  return Number.isNaN(fallback.getTime()) ? null : fallback;
}

function toLocalDateStr(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

/**
 * Optional stepper rendered around the trigger.
 *
 * Deliberately callback-driven rather than date-driven: callers own the step
 * size and side effects. The Journal needs to play a page-turn sound and set an
 * animation direction, the Sleep/Heatmap views step by a week or a month, and
 * the Workstation view disables "next" once it reaches today. Passing `onPrev` /
 * `onNext` keeps all of that in the caller while the button markup lives here.
 *
 * Container styling (background, border, rounded corners) stays with the caller
 * so existing layouts keep working unchanged.
 */
export interface DatePickerNav {
  onPrev: () => void;
  onNext: () => void;
  onToday?: () => void;
  prevDisabled?: boolean;
  nextDisabled?: boolean;
  /** `md` for page headers (18px icons), `sm` for stat cards (16px). */
  size?: 'md' | 'sm';
}

interface DatePickerProps {
  value: string; // YYYY-MM-DD
  onChange: (date: string) => void;
  className?: string;
  minDate?: string;
  maxDate?: string;
  children?: React.ReactNode;
  indicators?: DatePickerIndicators;
  nav?: DatePickerNav;
  /**
   * Peak-period settings. When given, the "today" ring follows the configured
   * day boundary instead of midnight, so at 01:00 the ring sits on the day that
   * is still running rather than on the one that has not started.
   */
  timeSettings?: any;
  /** Optional control rendered above the month grid, inside the popover. */
  popoverHeader?: React.ReactNode;
}

export const DatePicker: React.FC<DatePickerProps> = ({ value, onChange, className, minDate, maxDate, children, indicators, nav, timeSettings, popoverHeader }) => {
  const ctxIndicators = useContext(DatePickerIndicatorsContext);
  const ctxTimeSettings = useContext(DatePickerTimeSettingsContext);
  const resolvedIndicators = useMemo(() => {
    if (!indicators) return ctxIndicators;
    const merged: DatePickerIndicators = { ...ctxIndicators };
    for (const [dateStr, val] of Object.entries(indicators)) {
      if (!val) continue;
      const prev = merged[dateStr];
      merged[dateStr] = {
        highlight: Boolean(prev?.highlight || val.highlight),
        star: Boolean(prev?.star || val.star),
      };
    }
    return merged;
  }, [ctxIndicators, indicators]);
  const resolvedTimeSettings = timeSettings ?? ctxTimeSettings;

  const [isOpen, setIsOpen] = useState(false);
  const [showMonthGrid, setShowMonthGrid] = useState(false);
  const triggerRef = useRef<HTMLDivElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const [popoverStyle, setPopoverStyle] = useState<React.CSSProperties>({});

  const [currentMonth, setCurrentMonth] = useState(() => parseLocalDateStr(value) || new Date());

  useEffect(() => {
    const parsed = parseLocalDateStr(value);
    if (parsed) {
      setCurrentMonth(parsed);
    }
  }, [value]);

  useEffect(() => {
    if (!isOpen) setShowMonthGrid(false);
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const handleClickOutside = (e: MouseEvent) => {
      if (
        triggerRef.current && !triggerRef.current.contains(e.target as Node) &&
        popoverRef.current && !popoverRef.current.contains(e.target as Node)
      ) {
        setIsOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        if (showMonthGrid) setShowMonthGrid(false);
        else setIsOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleKeyDown, true);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleKeyDown, true);
    };
  }, [isOpen, showMonthGrid]);

  const updatePosition = () => {
    if (triggerRef.current && isOpen) {
      const rect = triggerRef.current.getBoundingClientRect();
      const popoverWidth = 280;
      const popoverHeight = popoverRef.current?.offsetHeight || 360;

      let top = rect.bottom + 8;
      let left = rect.left;

      if (left + popoverWidth > document.documentElement.clientWidth) {
        left = document.documentElement.clientWidth - popoverWidth - 16;
      }
      if (left < 16) left = 16;
      if (top + popoverHeight > document.documentElement.clientHeight - 8) {
        top = rect.top - popoverHeight - 8;
      }
      if (top < 16) top = 16;

      setPopoverStyle({
        position: 'fixed',
        top: `${top}px`,
        left: `${left}px`,
        width: `${popoverWidth}px`,
      });
    }
  };

  useEffect(() => {
    updatePosition();
    if (!isOpen) return;
    const rafId = window.requestAnimationFrame(updatePosition);
    const onViewportChange = rafThrottle(updatePosition);
    window.addEventListener('resize', onViewportChange, { passive: true });
    window.addEventListener('scroll', onViewportChange, true);
    return () => {
      window.cancelAnimationFrame(rafId);
      onViewportChange.cancel();
      window.removeEventListener('resize', onViewportChange);
      window.removeEventListener('scroll', onViewportChange, true);
    };
  }, [isOpen, showMonthGrid]);

  const toggleOpen = () => setIsOpen(!isOpen);

  const handlePrevMonth = (e: React.MouseEvent) => {
    e.stopPropagation();
    setCurrentMonth(showMonthGrid ? subYears(currentMonth, 1) : subMonths(currentMonth, 1));
  };

  const handleNextMonth = (e: React.MouseEvent) => {
    e.stopPropagation();
    setCurrentMonth(showMonthGrid ? addYears(currentMonth, 1) : addMonths(currentMonth, 1));
  };

  const daysInMonth = getDaysInMonth(currentMonth);
  let firstDayOfMonth = getDay(startOfMonth(currentMonth));
  firstDayOfMonth = firstDayOfMonth === 0 ? 6 : firstDayOfMonth - 1; // shift to Monday start

  const handleDateClick = (day: number) => {
    const selectedDate = new Date(currentMonth.getFullYear(), currentMonth.getMonth(), day);
    const newDateStr = toLocalDateStr(selectedDate);
    if (minDate && newDateStr < minDate) return;
    if (maxDate && newDateStr > maxDate) return;
    onChange(newDateStr);
    setIsOpen(false);
  };

  const todayStr = resolvedTimeSettings
    ? getSettlementDay(new Date(), resolvedTimeSettings)
    : toLocalDateStr(new Date());
  const isTodayDisabled = Boolean((minDate && todayStr < minDate) || (maxDate && todayStr > maxDate));

  const days = Array.from({ length: daysInMonth }, (_, i) => i + 1);
  const blanks = Array.from({ length: firstDayOfMonth }, (_, i) => i);

  const iconSize = nav?.size === 'md' ? 18 : 16;
  const navBtnClass =
    nav?.size === 'md'
      ? 'w-8 h-8 flex items-center justify-center rounded-lg text-slate-400 hover:text-slate-200 hover:bg-slate-700 transition-colors disabled:opacity-30 disabled:cursor-not-allowed disabled:hover:bg-transparent'
      : 'p-1 rounded text-slate-400 hover:text-slate-200 hover:bg-slate-700 transition-colors disabled:opacity-30 disabled:cursor-not-allowed disabled:hover:bg-transparent';

  const trigger = (
    <div
      ref={triggerRef}
      onClick={toggleOpen}
      className={children ? className : cn(
        'w-full flex items-center justify-between bg-slate-950 border border-slate-800 text-slate-200 text-xs rounded-lg p-2 cursor-pointer hover:border-indigo-500 transition-colors',
        className
      )}
    >
      {children ? children : (
        <>
          <span className={cn('text-xs truncate font-mono tabular-nums', value ? 'text-slate-200 font-medium' : 'text-slate-400')}>
            {value ? value : 'Select date'}
          </span>
          <CalendarIcon size={14} className="text-slate-400 shrink-0" />
        </>
      )}
    </div>
  );

  return (
    <>
      {nav ? (
        <div className="flex items-center justify-center gap-0.5 sm:gap-1">
          <button
            type="button"
            onClick={(e) => { e.stopPropagation(); nav.onPrev(); }}
            disabled={nav.prevDisabled}
            title="Previous"
            className={navBtnClass}
          >
            <ChevronLeft size={iconSize} />
          </button>

          {trigger}

          <button
            type="button"
            onClick={(e) => { e.stopPropagation(); nav.onNext(); }}
            disabled={nav.nextDisabled}
            title="Next"
            className={navBtnClass}
          >
            <ChevronRight size={iconSize} />
          </button>

          {nav.onToday && (
            <button
              type="button"
              onClick={(e) => { e.stopPropagation(); nav.onToday?.(); }}
              title="Return to Today"
              className={navBtnClass}
            >
              <RotateCcw size={iconSize - 2} />
            </button>
          )}
        </div>
      ) : (
        trigger
      )}

      {isOpen && createPortal(
        <div
          ref={popoverRef}
          data-floating-picker="true"
          style={popoverStyle}
          className="fixed z-[10050] p-3.5 bg-slate-900 border border-slate-700 rounded-xl shadow-2xl animate-in fade-in zoom-in-95 duration-150"
        >
          {popoverHeader && (
            <div className="mb-3 pb-3 border-b border-slate-800">
              {popoverHeader}
            </div>
          )}
          <div className="flex items-center justify-between mb-3">
            <button
              type="button"
              onClick={handlePrevMonth}
              className="p-1 hover:bg-slate-800 rounded-lg text-slate-400 hover:text-white transition-colors cursor-pointer"
              title={showMonthGrid ? 'Previous year' : 'Previous month'}
            >
              <ChevronLeft size={18} />
            </button>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setShowMonthGrid((cur) => !cur);
              }}
              className="px-2 py-0.5 rounded-md font-bold text-sm text-slate-200 hover:bg-slate-800 transition-colors cursor-pointer tabular-nums"
              title="Jump to month / year"
            >
              {showMonthGrid ? format(currentMonth, 'yyyy') : format(currentMonth, 'MMM yyyy')}
            </button>
            <button
              type="button"
              onClick={handleNextMonth}
              className="p-1 hover:bg-slate-800 rounded-lg text-slate-400 hover:text-white transition-colors cursor-pointer"
              title={showMonthGrid ? 'Next year' : 'Next month'}
            >
              <ChevronRight size={18} />
            </button>
          </div>

          {showMonthGrid ? (
            <div className="grid grid-cols-3 gap-1.5 py-2">
              {MONTH_SHORT_LABELS.map((label, monthIdx) => {
                const isActiveMonth = monthIdx === currentMonth.getMonth();
                return (
                  <button
                    key={label}
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setCurrentMonth(new Date(currentMonth.getFullYear(), monthIdx, 1));
                      setShowMonthGrid(false);
                    }}
                    className={cn(
                      'py-2 rounded-lg text-xs font-semibold transition-colors cursor-pointer',
                      isActiveMonth
                        ? 'bg-indigo-600 text-white font-bold'
                        : 'bg-slate-950/60 border border-slate-800 text-slate-300 hover:bg-slate-800 hover:text-white'
                    )}
                  >
                    {label}
                  </button>
                );
              })}
            </div>
          ) : (
            <>
              <div className="grid grid-cols-7 gap-1 mb-1.5">
                {['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'].map((d) => (
                  <div key={d} className="text-center text-[10px] font-bold text-slate-500 uppercase tracking-wider">{d}</div>
                ))}
              </div>

              <div className="grid grid-cols-7 gap-1">
                {blanks.map((b) => <div key={`blank-${b}`} />)}
                {days.map((day) => {
                  const date = new Date(currentMonth.getFullYear(), currentMonth.getMonth(), day);
                  const dateStr = toLocalDateStr(date);
                  const isSelected = value === dateStr;
                  const isCurrentDay = resolvedTimeSettings
                    ? isSettlementToday(date, resolvedTimeSettings)
                    : isToday(date);

                  let isDisabled = false;
                  if (minDate && dateStr < minDate) isDisabled = true;
                  if (maxDate && dateStr > maxDate) isDisabled = true;

                  const dayData = resolvedIndicators?.[dateStr];
                  const highlight = Boolean(dayData?.highlight);
                  const star = Boolean(dayData?.star);

                  return (
                    <button
                      key={day}
                      type="button"
                      disabled={isDisabled}
                      onClick={() => handleDateClick(day)}
                      className={cn(
                        'w-8 h-8 flex items-center justify-center rounded-lg text-xs tabular-nums transition-colors relative cursor-pointer',
                        isSelected
                          ? 'bg-indigo-600 text-white font-bold'
                          : highlight
                            ? 'date-highlight font-bold ring-1 ring-inset ring-indigo-500/30'
                            : isCurrentDay
                              ? 'bg-slate-800 text-indigo-400 font-bold ring-1 ring-inset ring-indigo-500/45'
                              : 'text-slate-300 hover:bg-slate-800',
                        isCurrentDay && !isSelected && highlight && 'ring-indigo-500/65',
                        isDisabled && 'opacity-30 cursor-not-allowed hover:bg-transparent'
                      )}
                      title={star ? 'Has recorded activity & journal' : highlight ? 'Has recorded activity' : undefined}
                    >
                      {day}
                      {(highlight || star) && (
                        <span
                          style={isSelected ? { backgroundColor: '#ffffff' } : undefined}
                          className={cn(
                            'absolute bottom-0.5 left-1/2 -translate-x-1/2 w-1 h-1 rounded-full',
                            !isSelected && (star ? 'bg-amber-400' : 'bg-indigo-500')
                          )}
                        />
                      )}
                    </button>
                  );
                })}
              </div>

              <div className="mt-2.5 flex items-center justify-center gap-3 text-[10px] text-slate-500">
                <span className="inline-flex items-center gap-1">
                  <span className="w-1.5 h-1.5 rounded-full bg-indigo-400" />
                  Recorded
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="w-1.5 h-1.5 rounded-full bg-amber-400" />
                  Journal
                </span>
              </div>
            </>
          )}

          <div className="mt-2.5 pt-2.5 border-t border-slate-800 flex justify-center">
            <button
              type="button"
              disabled={isTodayDisabled}
              onClick={(e) => {
                e.stopPropagation();
                if (isTodayDisabled) return;
                onChange(todayStr);
                setIsOpen(false);
              }}
              className="w-full py-1.5 px-3 bg-indigo-600 hover:bg-indigo-500 disabled:opacity-35 disabled:cursor-not-allowed text-white text-xs font-bold rounded-lg transition-colors flex items-center justify-center gap-1 cursor-pointer"
            >
              <CalendarIcon size={12} />
              Today ({todayStr.slice(5)})
            </button>
          </div>
        </div>,
        document.body
      )}
    </>
  );
};
