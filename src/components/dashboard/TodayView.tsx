import React, { useState, useMemo } from 'react';
import { 
  ArrowLeft, 
  Plus, 
  CheckCircle, 
  Circle, 
  Play, 
  Trash2, 
  Calendar, 
  Target, 
  ListPlus,
  Layers,
  CalendarClock,
  RotateCcw,
  RefreshCcw,
  ArrowUpDown
} from 'lucide-react';
import { AppState, Dungeon, MajorDungeon, TodayTodo } from '../../types';
import { Reorder, useDragControls } from 'motion/react';
import { cn, getSettlementDay, getDayStartHour, isSettlementToday, getDungeonHierarchyStats, getTierProgressColor, getSessionUnitMinutes } from '../../lib/utils';
import { format, addDays, subDays, parseISO, differenceInCalendarDays } from 'date-fns';
import { DatePicker } from '../common/DatePicker';
import { ExpeditionSelect } from '../common/ExpeditionSelect';
import { TagBadge } from '../common/TagBadge';
import { DurationText } from '../common/DurationText';
import { PageHeader } from '../common/PageHeader';
import { buildTagNodes, getTodoEffectiveTagIds } from '../../lib/tags';
import { useExpeditionViewPrefs } from '../../hooks/useExpeditionViewPrefs';
import { useAgenda } from '../../hooks/useAgenda';
import { playSound } from '../../lib/sound';

interface DraggableAgendaItemProps {
  todo: TodayTodo;
  children: React.ReactNode;
  className?: string;
  onClick?: () => void;
}

const DraggableAgendaItem: React.FC<DraggableAgendaItemProps> = ({
  todo,
  children,
  className,
  onClick
}) => {
  const controls = useDragControls();
  const [isDragging, setIsDragging] = useState(false);
  const timerRef = React.useRef<NodeJS.Timeout | null>(null);
  const startPosRef = React.useRef<{ x: number; y: number } | null>(null);
  const didDragRef = React.useRef(false);

  const clearTimer = () => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  };

  const handlePointerDown = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    const target = e.target as HTMLElement;
    if (target.closest('button') || target.closest('input') || target.closest('a')) {
      return;
    }
    didDragRef.current = false;
    startPosRef.current = { x: e.clientX, y: e.clientY };

    timerRef.current = setTimeout(() => {
      setIsDragging(true);
      didDragRef.current = true;
      if (navigator.vibrate) {
        try { navigator.vibrate(40); } catch {}
      }
      controls.start(e);
    }, 300);
  };

  const handlePointerMove = (e: React.PointerEvent) => {
    if (timerRef.current && startPosRef.current) {
      const dist = Math.hypot(e.clientX - startPosRef.current.x, e.clientY - startPosRef.current.y);
      if (dist > 8) {
        clearTimer();
      }
    }
  };

  const handleClick = (e: React.MouseEvent) => {
    if (didDragRef.current || isDragging) {
      e.stopPropagation();
      didDragRef.current = false;
      return;
    }
    onClick?.();
  };

  return (
    <Reorder.Item
      as="div"
      value={todo}
      dragListener={false}
      dragControls={controls}
      onDragEnd={() => {
        setIsDragging(false);
        setTimeout(() => { didDragRef.current = false; }, 50);
      }}
      className={cn(className, "w-full relative touch-pan-y select-none", isDragging && "z-50 shadow-lg ring-1 ring-indigo-500/30 opacity-95")}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={clearTimer}
      onPointerCancel={clearTimer}
      onPointerLeave={clearTimer}
      onClick={handleClick}
    >
      {children}
    </Reorder.Item>
  );
};

interface TodayViewProps {
  state: AppState;
  setState: React.Dispatch<React.SetStateAction<AppState>>;
  dungeons: Dungeon[];
  majorDungeons?: MajorDungeon[];
  onBack?: () => void;
  setActiveTab: (tab: string) => void;
}

export const TodayView: React.FC<TodayViewProps> = ({ 
  state, 
  setState, 
  dungeons, 
  majorDungeons = [], 
  onBack, 
  setActiveTab 
}) => {
  const [newTaskTitle, setNewTaskTitle] = useState('');
  const [viewDate, setViewDate] = useState<Date>(new Date());
  // Same device-local switch as the Expedition list: hiding tags there hides
  // them in the agenda too.
  const { hideTags } = useExpeditionViewPrefs();

  // Day boundary comes from the user's Activity Time Peaks (single source of truth)
  const borderHour = getDayStartHour(state.timeSettings);

  const isDarkTheme = ['night', 'forest', 'ocean'].includes(state.theme || '');

  const tagNodes = useMemo(
    () => buildTagNodes(state.tags || [], state.ledgerCategories || []),
    [state.tags, state.ledgerCategories]
  );

  // Derive date boundaries based strictly on the selected `viewDate` settlement day
  const settlementDateStr = getSettlementDay(viewDate, state.timeSettings);
  const baseDate = parseISO(settlementDateStr);
  const startTime = new Date(baseDate);
  startTime.setHours(borderHour, 0, 0, 0);
  const endTime = new Date(startTime);
  endTime.setDate(endTime.getDate() + 1);


  const allTodos = state.todayTodos || [];
  const {
    todos,
    dungeonMap,
    majorDungeonMap,
    importableTasks,
    completedCount: completedTodosCount,
    toggleTodo,
    removeTodo: removeTodoById,
    addTodo,
    importPending,
    reorderTodos,
    autoSort,
  } = useAgenda({
    day: baseDate,
    state,
    dungeons,
    majorDungeons,
    patchTodos: (fn) => setState((prev) => ({ ...prev, todayTodos: fn(prev.todayTodos || []) })),
  });

  // Calculate sub-dungeon depth for Tier numbering in O(depth) using Map

  const handleImportPendingAndDdl = () => {
    if (importableTasks.length === 0) return;
    importPending();
    playSound('click', state.soundVolume, state.soundEnabled);
  };

  const handleAddTodo = (e?: React.FormEvent, title?: string, dungeonId?: string) => {
    if (e) e.preventDefault();
    const text = title || newTaskTitle;
    if (!text.trim()) return;
    addTodo(text, dungeonId);
    setNewTaskTitle('');
  };

  const handleTaskClick = (todo: TodayTodo) => {
    if (todo.dungeonId) {
      // If linked to expedition, toggle focus: cancel focus if already focused, else select it
      if (state.currentDungeonId === todo.dungeonId) {
        setState(prev => ({ ...prev, currentDungeonId: undefined }));
      } else {
        setState(prev => ({ ...prev, currentDungeonId: todo.dungeonId }));
      }
      // Navigation is handled exclusively by the Play/Focus button
    } else {
      // Regular manual todo toggles checkbox
      toggleTodo(todo.id);
    }
  };

  const handleReorderTodos = (newFilteredTodos: TodayTodo[]) => reorderTodos(newFilteredTodos);

  // Dates that already carry a task, used to dot the calendar.
  const datePickerIndicators = useMemo(() => {
    const result: Record<string, { highlight?: boolean; star?: boolean }> = {};
    allTodos.forEach(t => {
      if (t.date) result[t.date] = { highlight: true };
    });
    return result;
  }, [allTodos]);


  const handleAutoSortTodos = () => {
    autoSort();
  };

  const removeTodo = (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    removeTodoById(id);
  };

  const startTask = (todo: TodayTodo, e: React.MouseEvent) => {
    e.stopPropagation();
    if (todo.dungeonId) {
      setState(prev => ({ ...prev, currentDungeonId: todo.dungeonId }));
      setActiveTab('explore');
    } else {
      toggleTodo(todo.id);
    }
  };

  // Scroll to top on mount
  React.useEffect(() => {
    window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
    document.documentElement.scrollTop = 0;
    document.body.scrollTop = 0;
  }, []);

  return (
    <div className="w-full sd-page-pad flex flex-col gap-4">
      <PageHeader
        title="Agenda"
        description={`${format(startTime, 'MMM do, HH:mm')} - ${format(endTime, 'MMM do, HH:mm')}`}
        icon={ListPlus}
        action={
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="hidden lg:inline-flex items-center gap-1 text-[11px] font-mono text-slate-500 tabular-nums mr-1.5">
              <span className="text-indigo-400 font-semibold">{format(startTime, 'MM/dd')}</span>
              <span>{format(startTime, 'HH:mm')}</span>
              <span className="text-slate-600">→</span>
              <span>{format(endTime, 'MM/dd')} {format(endTime, 'HH:mm')}</span>
            </span>

            {todos.length > 0 && (
              <div className="inline-flex items-center gap-1 h-8 px-2.5 rounded-md bg-slate-900 border border-slate-800 text-xs font-mono tabular-nums text-slate-300 shrink-0">
                <span className={cn("font-bold", completedTodosCount > 0 ? "text-emerald-400" : "text-slate-400")}>
                  {completedTodosCount}
                </span>
                <span className="text-slate-500">/</span>
                <span className="text-slate-200 font-bold">{todos.length}</span>
              </div>
            )}

            {todos.length > 0 && (
              <button
                type="button"
                onClick={handleAutoSortTodos}
                className="w-8 h-8 rounded-md flex items-center justify-center transition-colors shrink-0 text-slate-400 hover:text-slate-100 hover:bg-slate-800/70 cursor-pointer"
                title="Auto-Sort: Overdue DDL → Left DDL → Yesterday → Routine → General"
                aria-label="Auto-sort agenda"
              >
                <ArrowUpDown size={15} />
              </button>
            )}

            <div className="flex items-center bg-slate-900 border border-slate-800 rounded-md p-0.5 shrink-0 h-8">
              <DatePicker
                value={format(viewDate, 'yyyy-MM-dd')}
                onChange={(newDateStr) => setViewDate(parseISO(newDateStr))}
                indicators={datePickerIndicators}
                timeSettings={state.timeSettings}
                nav={{
                  onPrev: () => setViewDate(prev => subDays(prev, 1)),
                  onNext: () => setViewDate(prev => addDays(prev, 1)),
                  onToday: () => setViewDate(parseISO(getSettlementDay(new Date(), state.timeSettings))),
                  size: 'sm',
                }}
              >
                <div className="px-2.5 text-xs font-semibold text-slate-200 whitespace-nowrap min-w-[88px] text-center hover:bg-slate-800/70 rounded h-7 transition-colors flex items-center justify-center cursor-pointer gap-1.5">
                  <Calendar size={13} className="text-indigo-500 shrink-0" />
                  <span>{isSettlementToday(baseDate, state.timeSettings) ? 'Today' : format(baseDate, 'MMM do')}</span>
                </div>
              </DatePicker>
            </div>

            {onBack && (
              <>
                <span className="h-4 w-px bg-slate-800 mx-0.5 shrink-0" aria-hidden="true" />
                <button
                  type="button"
                  onClick={onBack}
                  className="w-8 h-8 rounded-md flex items-center justify-center text-slate-400 hover:text-slate-100 hover:bg-slate-800/70 transition-colors shrink-0 cursor-pointer"
                  title="Back to Sanctum"
                  aria-label="Back to Sanctum"
                >
                  <ArrowLeft size={16} />
                </button>
              </>
            )}
          </div>
        }
      />

      {/* Flat Task Composer — matches Ledger/Dungeons control density */}
      <form onSubmit={(e) => handleAddTodo(e)} className="flex items-center gap-1.5 sm:gap-2">
        <input
          type="text"
          placeholder="What do you want to focus on this day?"
          value={newTaskTitle}
          onChange={e => setNewTaskTitle(e.target.value)}
          className="flex-1 min-w-0 h-10 bg-slate-900/60 border border-slate-800 rounded-lg px-3.5 text-sm text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-indigo-500/60 transition-colors"
        />

        <button
          type="button"
          onClick={handleImportPendingAndDdl}
          disabled={importableTasks.length === 0}
          className={cn(
            "relative h-10 px-3 rounded-lg border flex items-center justify-center gap-1.5 text-xs font-semibold transition-colors shrink-0 cursor-pointer",
            importableTasks.length > 0
              ? "bg-indigo-500/15 border-indigo-500/40 text-indigo-400 hover:bg-indigo-500/25 hover:border-indigo-500/60"
              : "bg-slate-900/40 border-slate-800 text-slate-500 cursor-not-allowed opacity-50"
          )}
          title={
            importableTasks.length > 0
              ? `Import ${importableTasks.length} pending task${importableTasks.length > 1 ? 's' : ''} (yesterday's unfinished, active deadlines & routines)`
              : "No pending, deadline, or routine tasks to import"
          }
        >
          <CalendarClock size={16} />
          {importableTasks.length > 0 && (
            <span className="font-mono text-[11px] font-bold tabular-nums">
              {importableTasks.length}
            </span>
          )}
        </button>

        <div className="relative shrink-0 flex items-stretch">
          <ExpeditionSelect
            dungeons={dungeons}
            majorDungeons={majorDungeons}
            includeCompleted
            timePerRoom={getSessionUnitMinutes(state)}
            onSelect={(item) => handleAddTodo(undefined, item.name, item.id)}
            renderTrigger={({ open, toggle, triggerRef }) => (
              <button
                ref={triggerRef}
                type="button"
                onClick={toggle}
                className={cn(
                  "h-10 w-10 rounded-lg border flex items-center justify-center transition-colors cursor-pointer",
                  open
                    ? "bg-indigo-500/15 border-indigo-500/50 text-indigo-400"
                    : "bg-slate-900/60 border-slate-800 text-slate-400 hover:text-slate-100 hover:bg-slate-800/70"
                )}
                title="Select from Expedition"
                aria-label="Select from Expedition"
              >
                <ListPlus size={16} />
              </button>
            )}
          />
        </div>

        <button
          type="submit"
          disabled={!newTaskTitle.trim()}
          className={cn(
            "h-10 px-3.5 rounded-lg text-xs font-bold transition-colors flex items-center justify-center gap-1.5 shrink-0",
            newTaskTitle.trim()
              ? "bg-indigo-600 hover:bg-indigo-500 text-white cursor-pointer"
              : "bg-slate-900/60 border border-slate-800 text-slate-500 cursor-not-allowed"
          )}
          title="Add Task"
        >
          <Plus size={16} />
          <span className="hidden sm:inline">Add</span>
        </button>
      </form>

      {/* Flat Task List Surface — single border with hairline row dividers */}
      <div className="bg-slate-900/40 border border-slate-800/80 rounded-xl overflow-hidden">
        {todos.length === 0 ? (
          <div className="py-12 px-4 text-center flex flex-col items-center justify-center">
            <Target size={28} className="text-slate-600 mb-2.5" />
            <p className="text-slate-400 text-sm font-medium">Your agenda is clear.</p>
            <p className="text-slate-500 text-xs mt-1">Add tasks above or pick from expeditions.</p>
          </div>
        ) : (
          <Reorder.Group
            as="div"
            axis="y"
            values={todos}
            onReorder={handleReorderTodos}
            className="divide-y divide-slate-800/60 w-full"
          >
                  {todos.map(todo => {
                    const isExpeditionTask = !!todo.dungeonId;
                    const isCurrentActiveFocus = isExpeditionTask && state.currentDungeonId === todo.dungeonId;
                    const dungeonItem = isExpeditionTask ? dungeonMap.get(todo.dungeonId!) : null;
                    const isDungeonCompleted = dungeonItem?.status === 'completed';
                    const isChecked = todo.completed || isDungeonCompleted;

                    const parentMajor = dungeonItem?.parentId ? majorDungeonMap.get(dungeonItem.parentId) : undefined;
                    const effectiveDeadline = dungeonItem?.deadline?.trim() || parentMajor?.deadline?.trim();

                    let daysLeft: number | null = null;
                    if (effectiveDeadline) {
                      try {
                        const ddlDate = parseISO(effectiveDeadline);
                        daysLeft = differenceInCalendarDays(ddlDate, baseDate);
                      } catch {
                        daysLeft = null;
                      }
                    }

                    const tagInfo = (() => {
                      if (todo.source === 'yesterday') {
                        return {
                          colorClass: isDarkTheme ? "text-blue-400" : "text-blue-500",
                          barColor: "bg-blue-500",
                          label: "Yesterday",
                          extraText: null,
                          icon: RotateCcw
                        };
                      }

                      // Expedition task has a deadline that is NOT yet expired (daysLeft > 0) -> Orange
                      if (daysLeft !== null && daysLeft > 0) {
                        return {
                          colorClass: isDarkTheme ? "text-orange-400" : "text-orange-500",
                          barColor: "bg-orange-500",
                          label: "Expedition",
                          extraText: daysLeft === 1 ? "1d left" : `${daysLeft}d left`,
                          icon: CalendarClock
                        };
                      }

                      // DDL source or deadline due today / overdue -> Red
                      if (todo.source === 'ddl' || (daysLeft !== null && daysLeft <= 0)) {
                        const extra = daysLeft === null
                          ? null
                          : daysLeft === 0
                            ? "Due today"
                            : `${Math.abs(daysLeft)}d overdue`;
                        return {
                          colorClass: isDarkTheme ? "text-rose-400" : "text-rose-500",
                          barColor: "bg-rose-500",
                          label: "Deadline",
                          extraText: extra,
                          icon: CalendarClock
                        };
                      }

                      // Routine task -> Orange (matching bright orange Flame/Streak/Productive theme)
                      const isRoutine = Boolean(todo.source === 'routine' || dungeonItem?.isRoutine || parentMajor?.isRoutine);
                      if (isRoutine) {
                        const rType = dungeonItem?.routineType || parentMajor?.routineType;
                        const rTypeText = rType ? (rType.charAt(0).toUpperCase() + rType.slice(1)) : null;
                        return {
                          colorClass: isDarkTheme ? "text-orange-400" : "text-orange-500",
                          barColor: "bg-orange-500",
                          label: "Routine",
                          extraText: rTypeText,
                          icon: RefreshCcw
                        };
                      }

                      // Standard Expedition
                      if (isExpeditionTask || todo.source === 'expedition' || dungeonItem) {
                        return {
                          colorClass: isDarkTheme ? "text-indigo-400" : "text-indigo-500",
                          barColor: "bg-indigo-500",
                          label: "Expedition",
                          extraText: null,
                          icon: Layers
                        };
                      }

                      return null;
                    })();

                    const cleanTitle = (dungeonItem?.name || todo.title).replace(/^\[Tier\s*\d+\]\s*/i, '').trim();

                    return (
                      <DraggableAgendaItem
                        key={todo.id}
                        todo={todo}
                        onClick={() => handleTaskClick(todo)}
                        className={cn(
                          "group flex items-center gap-3 px-3.5 py-2.5 sm:px-4 sm:py-3 transition-colors cursor-pointer select-none",
                          isChecked
                            ? "opacity-60 hover:bg-slate-800/30"
                            : isCurrentActiveFocus
                              ? "bg-indigo-500/10"
                              : "hover:bg-slate-800/40"
                        )}
                      >
                        {/* Checkbox Icon */}
                        <button 
                          type="button"
                          onPointerDown={(e) => e.stopPropagation()}
                          onClick={(e) => {
                            e.stopPropagation();
                            if (isExpeditionTask) {
                              handleTaskClick(todo);
                            } else {
                              toggleTodo(todo.id);
                            }
                          }}
                          className={cn(
                            "flex-shrink-0 transition-colors", 
                            isChecked ? "text-indigo-400" : isCurrentActiveFocus ? "text-indigo-400" : "text-slate-500 group-hover:text-slate-400"
                          )}
                          title={isExpeditionTask ? (isCurrentActiveFocus ? "Active Focus Expedition" : "Click to Focus Expedition") : (isChecked ? "Completed" : "Mark as completed")}
                        >
                          {isChecked ? (
                            <CheckCircle size={22} className="fill-indigo-500/20 text-indigo-400" />
                          ) : isCurrentActiveFocus ? (
                            <div className="w-[22px] h-[22px] rounded-full border-2 border-indigo-400 flex items-center justify-center bg-indigo-500/20">
                              <div className="w-2 h-2 rounded-full bg-indigo-400 animate-pulse" />
                            </div>
                          ) : (
                            <Circle size={22} />
                          )}
                        </button>
                        
                        {/* Title & Info */}
                        <div className="flex-1 min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <p className={cn(
                              "text-sm font-semibold truncate transition-all",
                              isChecked ? "text-slate-500 line-through" : isCurrentActiveFocus ? (isDarkTheme ? "text-indigo-200 font-bold" : "text-indigo-600 font-bold") : "text-slate-200"
                            )}>
                              {cleanTitle}
                            </p>
                            {(() => {
                              if (hideTags) return null;
                              const effTagIds = getTodoEffectiveTagIds(todo, dungeons || [], majorDungeons || []);
                              if (effTagIds.length === 0) return null;
                              return effTagIds.map(tId => {
                                const tagObj = tagNodes.find(t => t.id === tId);
                                if (!tagObj) return null;
                                return <TagBadge key={tId} tag={tagObj} size="xs" />;
                              });
                            })()}
                          </div>

                          {tagInfo && (
                            <div className="flex flex-wrap items-center gap-2 mt-1 text-[11px] text-slate-400">
                              <span className={cn("flex items-center gap-1 font-medium shrink-0", tagInfo.colorClass)}>
                                <tagInfo.icon size={11} />
                                <span>{tagInfo.label}</span>
                                {tagInfo.extraText && (
                                  <span className="font-normal opacity-85 text-[10px]">
                                    · {tagInfo.extraText}
                                  </span>
                                )}
                              </span>
                              
                              {dungeonItem && (
                                <div className="flex items-center gap-1.5 shrink-0">
                                  {(() => {
                                    const timePerRoom = getSessionUnitMinutes(state);
                                    const stats = getDungeonHierarchyStats(dungeonItem.id, dungeons || [], timePerRoom);

                                    const formatTime = (mins: number) => <DurationText minutes={mins} />;

                                    if (stats.isOpenEnded) {
                                      return (
                                        <span className="text-[10px] font-bold text-slate-400 tabular-nums flex items-center shrink-0 font-mono">
                                          {formatTime(stats.completedMinutes)}
                                        </span>
                                      );
                                    }

                                    const isParent = stats.hasChildren;
                                    const isCompleted = isChecked || stats.isAllCompleted;

                                    return (
                                      <>
                                        <div 
                                          className={cn(
                                            "h-1.5 w-12 sm:w-14 rounded-full overflow-hidden border shrink-0 flex",
                                            isParent ? "bg-slate-900/90 border-slate-800/80" : "bg-slate-900 border-slate-800/50"
                                          )}
                                          title={
                                            stats.tierSegments.length > 0
                                              ? `Total: ${stats.completedMinutes}m (${stats.tierSegments.map(s => `${s.label}: ${s.minutes}m`).join(', ')})`
                                              : undefined
                                          }
                                        >
                                          {stats.tierSegments.map((seg, idx) => (
                                            <div 
                                              key={idx}
                                              className={cn(
                                                "h-full transition-all duration-300", 
                                                getTierProgressColor(seg.level, isCompleted, 'indigo')
                                              )}
                                              style={{ width: `${seg.percent}%` }}
                                            />
                                          ))}
                                        </div>
                                        <span className="text-[10px] font-bold text-slate-400 tabular-nums flex items-center shrink-0 font-mono">
                                          {formatTime(stats.completedMinutes)}
                                          <span className="opacity-50 text-[9px] mx-0.5">/</span>
                                          {formatTime(stats.targetMinutes)}
                                        </span>
                                      </>
                                    );
                                  })()}
                                </div>
                              )}
                            </div>
                          )}
                        </div>

                        {/* Action buttons */}
                        <div className="flex items-center gap-1 flex-shrink-0">
                          {!isChecked && isExpeditionTask && (
                            <button
                              type="button"
                              onPointerDown={(e) => e.stopPropagation()}
                              onClick={(e) => startTask(todo, e)}
                              className={cn(
                                "w-7 h-7 rounded-md transition-colors flex items-center justify-center cursor-pointer",
                                isCurrentActiveFocus
                                  ? "bg-indigo-600 text-white hover:bg-indigo-500"
                                  : "text-indigo-400 hover:bg-indigo-500/15"
                              )}
                              title={isCurrentActiveFocus ? "Currently Focusing (Click to open Explore)" : "Focus in Explore"}
                            >
                              <Play size={13} className={isCurrentActiveFocus ? "fill-current" : ""} />
                            </button>
                          )}
                          <button
                            type="button"
                            onPointerDown={(e) => e.stopPropagation()}
                            onClick={(e) => removeTodo(todo.id, e)}
                            className="w-7 h-7 rounded-md text-slate-500 hover:text-rose-400 hover:bg-rose-500/15 flex items-center justify-center transition-colors cursor-pointer"
                            title="Remove from agenda"
                          >
                            <Trash2 size={14} />
                          </button>
                        </div>
                      </DraggableAgendaItem>
                    );
                  })}
                </Reorder.Group>
        )}
      </div>
    </div>
  );
};
