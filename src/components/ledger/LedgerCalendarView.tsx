import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { format, parseISO } from 'date-fns';
import {
  ArrowRight,
  BookOpenCheck,
  ChevronDown,
  ChevronRight,
  Clock,
  Coffee,
  Copy,
  FileText,
  GitMerge,
  List,
  LocateFixed,
  Minus,
  Moon,
  MoreHorizontal,
  Pause,
  Play,
  Plus,
  Scissors,
  Sword,
  Tag as TagIcon,
  Target,
  Trash2,
  X,
} from 'lucide-react';
import type {
  Dungeon,
  LedgerCategory,
  LedgerEntry,
  MajorDungeon,
  Tag,
  TagColor,
  TimeSettings,
} from '../../types';
import { TAG_COLOR_STYLES } from '../../lib/tags';
import { useLedgerPalette } from '../../lib/ledgerPalette';
import {
  formatIsoToHHMM,
  formatMinutesCompact,
  getFreeActivityAutoTagPatch,
  getSettlementDayStartHour,
  inferCategoryAndTagFromEvent,
  isLiveTimerLedgerEntry,
  parseClockInput,
  resolveCategoryFromTag,
  resolveTagAndCategoryFromDungeon,
} from '../../lib/ledgerUtils';
import {
  buildCalendarColumnsAndSummary,
  filterEntriesForCalendarWindow,
  findAdjacentCalendarBlocks,
  findCalendarGapAtMinute,
  formatHourLabel,
  getCalendarTone,
  minutesToHHMM,
  resolveEditedBlockTimeRange,
  snapCalendarResizeEdge,
  snapMinuteToNeighbors,
  type CalendarRangeMode,
  type PositionedCalendarBlock,
} from '../../lib/ledgerCalendar';
import { PopoverPortal } from '../common/PopoverPortal';
import { CategoryTagCascaderPopover } from '../common/CategoryTagCascaderPopover';
import { ExpeditionSelect } from '../common/ExpeditionSelect';
import { TimePicker } from '../common/TimePicker';
import {
  buildLedgerEntryKindPatch,
  getLedgerEntryKind,
  isLedgerEntryBindingAllowed,
  type LedgerEntryKind,
} from '../../lib/ledgerRewards';
import { cn } from '../../lib/utils';

const BASE_PX_PER_HOUR = 60;
const MIN_PX_PER_HOUR = 24;
const MAX_PX_PER_HOUR = 360;
const ZOOM_STEP_FACTOR = 1.2;
const HOUR_OFFSETS = Array.from({ length: 24 }, (_, i) => i);

interface LedgerCalendarViewProps {
  entries: LedgerEntry[];
  categories: LedgerCategory[];
  tags: Tag[];
  dungeons: Dungeon[];
  majorDungeons: MajorDungeon[];
  days: string[];
  rangeMode: CalendarRangeMode;
  todayStr: string;
  selectedDate?: string;
  splitMode?: boolean;
  timeSettings?: TimeSettings;
  timePerRoom?: number;
  quickCreateNonce?: number;
  restoreScrollRequest?: { nonce: number; top: number; left: number } | null;
  onSelectDayForList: (dayStr: string) => void;
  onViewReport: () => void;
  onNavigateDate?: (direction: -1 | 1) => void;
  onJumpToday?: () => void;
  disableKeyboardDateNav?: boolean;
  onPatchEntry: (entryId: string, patch: Partial<LedgerEntry>) => void;
  onSaveBlockEdit?: (
    entryId: string,
    patch: Partial<LedgerEntry>,
    range?: { startMs: number; endMs: number | undefined }
  ) => void;
  onSetEntryKind?: (entryId: string, kind: LedgerEntryKind) => void;
  onResizeEntry: (entryId: string, newStartMs: number, newEndMs: number | undefined) => void;
  onMoveEntry: (entryId: string, newStartMs: number) => void;
  onCreateInterval: (draft: {
    startMs: number;
    endMs: number;
    event: string;
    categoryId: string | null;
    tagId?: string;
    dungeonId?: string;
    output?: string;
    note?: string;
    entryKind?: LedgerEntryKind;
  }) => void;
  onDeleteEntry: (entryId: string) => void;
  onDuplicateEntry?: (entryId: string) => void;
  onMergeEntries?: (
    entryIds: string[],
    options?: { preferredPrimaryId?: string; label?: string }
  ) => void;
  onCreateTag?: (name: string, color: TagColor, categoryId?: string | null) => Tag | null;
  onSplitEntry: (entry: LedgerEntry) => void;
  onResumeEntry?: (entry: {
    event: string;
    categoryId: string | null;
    tagId?: string;
    dungeonId?: string;
  }) => void;
  onClickLiveEntry?: (anchor: HTMLElement) => void;
  onLocateEntryInList?: (dayStr: string, entryId: string) => void;
}

interface ResizeDraft {
  entryId: string;
  edge: 'top' | 'bottom';
  origStartMs: number;
  origEndMs: number;
  startClientY: number;
  previewStartMs: number;
  previewEndMs: number;
  snappedEdgeMs: number | null;
  moved: boolean;
}

interface MoveDraft {
  entryId: string;
  origStartMs: number;
  origEndMs: number;
  durationMs: number;
  origColIdx: number;
  startClientX: number;
  startClientY: number;
  previewStartMs: number;
  previewEndMs: number;
  moved: boolean;
}

interface SlotDragDraft {
  dayStr: string;
  dayStartMs: number;
  anchorMin: number;
  currentMin: number;
  columnEl: HTMLDivElement;
}

interface CreateDraftModalState {
  dayStr: string;
  dayStartMs: number;
  startMin: number;
  endMin: number;
  anchorEl: HTMLElement;
}

interface HoverCardState {
  block: PositionedCalendarBlock;
  rect: DOMRect;
}

function snapMinutes(rawMin: number, step = 5): number {
  const clamped = Math.max(0, Math.min(24 * 60, rawMin));
  return Math.round(clamped / step) * step;
}

function formatAxisTimeLabel(totalMinutes: number): string {
  const mod = ((Math.round(totalMinutes) % 1440) + 1440) % 1440;
  const hour = Math.floor(mod / 60);
  const minute = mod % 60;
  if (minute === 0) return formatHourLabel(hour);
  const period = hour >= 12 ? 'PM' : 'AM';
  const hour12 = hour % 12 || 12;
  return `${hour12}:${String(minute).padStart(2, '0')} ${period}`;
}

interface BlockFormValue {
  event: string;
  startHHMM: string;
  endHHMM: string;
  entryKind: LedgerEntryKind;
  categoryId: string | null;
  tagId?: string;
  tagAutoAssigned?: boolean;
  dungeonId?: string;
  output: string;
  note: string;
}

const BLOCK_TITLE_CLASS =
  'w-full h-9 bg-slate-950/65 border border-slate-800 rounded-lg px-3 text-[13px] font-semibold text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-indigo-500 transition-colors theme-caret';

function computeBlockDurationMinutes(startHHMM: string, endHHMM: string): number | null {
  const start = parseClockInput(startHHMM);
  const end = parseClockInput(endHHMM);
  if (!start || !end) return null;
  const [sh, sm] = start.split(':').map(Number);
  const [eh, em] = end.split(':').map(Number);
  let diff = eh * 60 + em - (sh * 60 + sm);
  if (diff <= 0) diff += 1440;
  return diff;
}

interface LedgerBlockFormProps {
  kind: 'edit' | 'create';
  variant?: 'popover' | 'sheet' | 'inspector';
  subtitle?: string;
  value: BlockFormValue;
  onChange: (patch: Partial<BlockFormValue>) => void;
  categories: LedgerCategory[];
  tags: Tag[];
  dungeons: Dungeon[];
  majorDungeons: MajorDungeon[];
  timePerRoom?: number;
  bindingAllowed: boolean;
  /** The edited entry currently has no end time (still running). */
  liveEndOriginal?: boolean;
  autoCategoryHint?: boolean;
  autoFocusTitle?: boolean;
  submitLabel: string;
  submitDisabled?: boolean;
  onSubmit: () => void;
  onClose: () => void;
  onCreateTag?: (name: string, color: TagColor, categoryId?: string | null) => Tag | null;
  leftActions?: React.ReactNode;
}

/**
 * Shared popover form for "Edit Time Block" and "New Time Block" so both keep
 * identical fields, time pickers, unified Category/Tag cascader, Expedition
 * binding and action layout.
 */
const LedgerBlockForm: React.FC<LedgerBlockFormProps> = ({
  kind,
  variant = 'popover',
  subtitle,
  value,
  onChange,
  categories,
  tags,
  dungeons,
  majorDungeons,
  timePerRoom,
  bindingAllowed,
  liveEndOriginal = false,
  autoCategoryHint = false,
  autoFocusTitle = false,
  submitLabel,
  submitDisabled = false,
  onSubmit,
  onClose,
  onCreateTag,
  leftActions,
}) => {
  const [cascaderOpen, setCascaderOpen] = useState(false);
  const catTriggerRef = useRef<HTMLButtonElement>(null);
  const isTitleComposingRef = useRef(false);

  const handleTitleChange = (nextEvent: string, skipAutoTag = false) => {
    if (skipAutoTag || value.dungeonId) {
      onChange({ event: nextEvent });
      return;
    }
    const autoPatch = getFreeActivityAutoTagPatch(nextEvent, categories, tags, {
      categoryId: value.categoryId,
      tagId: value.tagId,
      tagAutoAssigned: value.tagAutoAssigned,
    });
    onChange({ event: nextEvent, ...(autoPatch ?? {}) });
  };

  const categoryMap = useMemo(() => new Map(categories.map((c) => [c.id, c])), [categories]);
  const tagMap = useMemo(() => new Map(tags.map((t) => [t.id, t])), [tags]);
  const dungeonNameMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const d of dungeons) map.set(d.id, d.name);
    for (const m of majorDungeons) map.set(m.id, m.name);
    return map;
  }, [dungeons, majorDungeons]);

  const selectedCategory = value.categoryId ? categoryMap.get(value.categoryId) : undefined;
  const selectedTag = value.tagId ? tagMap.get(value.tagId) : undefined;
  const selectedColorStyle = selectedCategory
    ? TAG_COLOR_STYLES[selectedCategory.color]
    : selectedTag
    ? TAG_COLOR_STYLES[selectedTag.color]
    : null;

  const isLiveEnd = kind === 'edit' && !value.endHHMM;
  const durationMin = isLiveEnd ? null : computeBlockDurationMinutes(value.startHHMM, value.endHHMM);
  const minuteStep: 1 | 5 = kind === 'edit' ? 1 : 5;

  const nudgeEnd = (deltaMinutes: number) => {
    const parsed = parseClockInput(value.endHHMM || value.startHHMM);
    if (!parsed) return;
    const [h, m] = parsed.split(':').map(Number);
    onChange({ endHHMM: minutesToHHMM(h * 60 + m + deltaMinutes) });
  };

  const startLiveEnd = () => {
    const now = new Date();
    let candidate = Math.floor((now.getHours() * 60 + now.getMinutes()) / 5) * 5;
    const parsedStart = parseClockInput(value.startHHMM);
    if (parsedStart) {
      const [sh, sm] = parsedStart.split(':').map(Number);
      const startMin = sh * 60 + sm;
      if (candidate <= startMin) candidate = Math.min(startMin + 15, 23 * 60 + 59);
    }
    onChange({ endHHMM: minutesToHHMM(candidate) });
  };

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (!submitDisabled) onSubmit();
      }}
      className={cn(
        variant === 'sheet'
          ? 'w-full bg-transparent px-4 pt-1 pb-2 space-y-3'
          : variant === 'inspector'
          ? 'w-full rounded-xl bg-slate-900 border border-slate-700/80 shadow-2xl p-4 space-y-3'
          : 'w-[324px] sm:w-[356px] max-w-[calc(100vw-16px)] max-h-[calc(100dvh-24px)] overflow-y-auto custom-scrollbar rounded-xl bg-slate-900 border border-slate-700/80 shadow-2xl p-4 space-y-3'
      )}
    >
      {/* Header */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-baseline gap-1.5 min-w-0">
          <h3 className="text-[13px] font-bold text-slate-100 tracking-tight truncate">
            {kind === 'edit' ? 'Edit Time Block' : 'New Time Block'}
          </h3>
          {subtitle && (
            <span className="text-[11px] font-medium text-slate-500 truncate">
              · {subtitle}
            </span>
          )}
        </div>
        <div className="flex items-center gap-2 shrink-0">
          {isLiveEnd ? (
            <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold ld-emerald tabular-nums">
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
              Live
            </span>
          ) : durationMin !== null ? (
            <span className="text-[11px] font-mono font-semibold text-slate-400 tabular-nums">
              {formatMinutesCompact(durationMin)}
            </span>
          ) : null}
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="p-1 rounded-lg text-slate-400 hover:text-slate-100 hover:bg-slate-800/70 transition-colors cursor-pointer"
          >
            <X size={14} />
          </button>
        </div>
      </div>

      {/* Activity title */}
      <input
        type="text"
        autoFocus={autoFocusTitle}
        value={value.event}
        onChange={(e) => {
          const nativeComposing = Boolean((e.nativeEvent as InputEvent).isComposing);
          // Never leave `isTitleComposingRef` stuck true when touch/iPadOS
          // keyboards skip `compositionend` after candidate selection.
          if (!nativeComposing && isTitleComposingRef.current) {
            isTitleComposingRef.current = false;
          }
          handleTitleChange(e.target.value, nativeComposing);
        }}
        onCompositionStart={() => {
          isTitleComposingRef.current = true;
        }}
        onCompositionEnd={(e) => {
          isTitleComposingRef.current = false;
          handleTitleChange(e.currentTarget.value, false);
        }}
        placeholder={
          kind === 'edit'
            ? 'Activity title...'
            : 'What did you do? (e.g. Thesis, Reading)...'
        }
        aria-label="Activity title"
        className={BLOCK_TITLE_CLASS}
      />

      {/* Entry Mode: Focus / Rest / Pause */}
      <div className="space-y-1">
        <div
          role="radiogroup"
          aria-label="Entry mode"
          className="grid grid-cols-3 gap-0.5 p-0.5 rounded-lg bg-slate-950/70 border border-slate-800"
        >
          {(
            [
              { key: 'focus', label: 'Focus', Icon: Target, activeTone: 'text-indigo-500' },
              { key: 'rest', label: 'Rest', Icon: Coffee, activeTone: 'text-emerald-500' },
              { key: 'pause', label: 'Pause', Icon: Pause, activeTone: 'text-amber-500' },
            ] as const
          ).map(({ key, label, Icon, activeTone }) => {
            const active = value.entryKind === key;
            return (
              <button
                key={key}
                type="button"
                role="radio"
                aria-checked={active}
                onClick={() =>
                  onChange(
                    key === 'focus'
                      ? { entryKind: key }
                      : { entryKind: key, dungeonId: undefined }
                  )
                }
                className={cn(
                  'h-7 rounded-md inline-flex items-center justify-center gap-1.5 text-[11px] font-semibold transition-all cursor-pointer',
                  active
                    ? 'bg-slate-800 text-slate-100 shadow-xs ring-1 ring-slate-700/80'
                    : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800/40'
                )}
              >
                <Icon
                  size={11.5}
                  className={cn('shrink-0', active ? activeTone : 'text-slate-500')}
                />
                <span>{label}</span>
              </button>
            );
          })}
        </div>
        {value.entryKind !== 'focus' && (
          <p className="text-[10.5px] text-slate-500 pl-0.5">
            {value.entryKind === 'rest'
              ? 'Rest · Awake time, excluded from Expedition rewards'
              : 'Pause · Excluded from awake stats and Expedition rewards'}
          </p>
        )}
      </div>

      {/* Unified Start -> End Time Row */}
      <div className="space-y-1.5">
        <div className="flex items-center gap-2">
          <div className="flex-1 min-w-0">
            <TimePicker
              value={value.startHHMM}
              minuteStep={minuteStep}
              onChange={(next) => onChange({ startHHMM: next })}
              className="h-9 text-xs font-semibold"
            />
          </div>
          <ArrowRight size={13} className="text-slate-500 shrink-0" />
          <div className="flex-1 min-w-0">
            {isLiveEnd ? (
              <button
                type="button"
                onClick={startLiveEnd}
                className="w-full h-9 flex items-center justify-between gap-1.5 rounded-lg border border-dashed border-slate-700 bg-slate-950/50 px-2.5 text-xs font-medium text-slate-300 hover:border-indigo-500/70 hover:text-slate-100 transition-colors cursor-pointer"
              >
                <span className="truncate">Now</span>
                <span className="text-[10.5px] font-semibold ld-indigo shrink-0">Set end</span>
              </button>
            ) : (
              <TimePicker
                value={value.endHHMM}
                minuteStep={minuteStep}
                onChange={(next) => onChange({ endHHMM: next })}
                className="h-9 text-xs font-semibold"
              />
            )}
          </div>
        </div>
        {!isLiveEnd && (
          <div className="flex items-center justify-end gap-1">
            <button
              type="button"
              onClick={() => nudgeEnd(-15)}
              title="Shorten by 15 minutes"
              className="px-1.5 py-0.5 rounded-md text-[10.5px] font-mono font-semibold text-slate-400 hover:text-slate-100 hover:bg-slate-800/70 transition-colors cursor-pointer tabular-nums"
            >
              -15m
            </button>
            <button
              type="button"
              onClick={() => nudgeEnd(15)}
              title="Extend by 15 minutes"
              className="px-1.5 py-0.5 rounded-md text-[10.5px] font-mono font-semibold text-slate-400 hover:text-slate-100 hover:bg-slate-800/70 transition-colors cursor-pointer tabular-nums"
            >
              +15m
            </button>
            {liveEndOriginal && (
              <button
                type="button"
                onClick={() => onChange({ endHHMM: '' })}
                title="Clear end time and keep the block running"
                className="px-1.5 py-0.5 rounded-md text-[10.5px] font-semibold ld-emerald hover:bg-slate-800/70 transition-colors cursor-pointer"
              >
                Keep live
              </button>
            )}
          </div>
        )}
      </div>

      {/* Classification & Binding Group */}
      <div className="space-y-2">
        {/* Single-Row Category / Tag Cascader Trigger */}
        <div className="space-y-1">
          <button
            ref={catTriggerRef}
            type="button"
            onClick={() => setCascaderOpen((prev) => !prev)}
            aria-expanded={cascaderOpen}
            className={cn(
              'w-full h-9 flex items-center justify-between gap-2 px-2.5 rounded-lg border text-left text-xs transition-colors cursor-pointer',
              cascaderOpen
                ? 'bg-slate-950/80 border-indigo-500 text-slate-100'
                : 'bg-slate-950/65 border-slate-800 text-slate-200 hover:border-slate-700'
            )}
          >
            <span className="flex items-center gap-2 min-w-0">
              <span
                className={cn(
                  'w-2 h-2 rounded-full shrink-0',
                  selectedColorStyle?.dot || 'bg-slate-600'
                )}
              />
              {selectedCategory || selectedTag ? (
                <span className="truncate">
                  <span className="font-semibold text-slate-100">
                    {selectedCategory?.name || 'Category'}
                  </span>
                  {selectedTag && (
                    <span className="text-slate-400 font-medium"> · #{selectedTag.name}</span>
                  )}
                </span>
              ) : (
                <span className="text-slate-400 truncate">Category & Tag...</span>
              )}
            </span>
            <span className="flex items-center gap-1 shrink-0">
              {(value.categoryId || value.tagId) && (
                <span
                  role="button"
                  tabIndex={-1}
                  aria-label="Clear category and tag"
                  onClick={(e) => {
                    e.stopPropagation();
                    onChange({ categoryId: null, tagId: undefined, tagAutoAssigned: false });
                  }}
                  className="p-0.5 rounded text-slate-500 hover:text-slate-100 hover:bg-slate-800/70 transition-colors"
                >
                  <X size={11.5} />
                </span>
              )}
              <ChevronDown
                size={13}
                className={cn(
                  'text-slate-500 transition-transform',
                  cascaderOpen && 'rotate-180 ld-indigo'
                )}
              />
            </span>
          </button>
          {autoCategoryHint && !value.categoryId && !value.tagId && (
            <p className="text-[10.5px] text-slate-500 pl-0.5">
              Auto-categorized from title if left empty
            </p>
          )}
        </div>

        {/* Expedition Binding Row */}
        {bindingAllowed && (
          <ExpeditionSelect
            dungeons={dungeons}
            majorDungeons={majorDungeons}
            includeCompleted
            selectedId={value.dungeonId}
            clearOptionLabel="Misc / No Expedition"
            timePerRoom={timePerRoom}
            panelWidth={316}
            zIndexClassName="z-[10030]"
            onSelect={(selection) => {
              if (!selection.id) {
                onChange({ dungeonId: undefined });
                return;
              }
              const resolved = resolveTagAndCategoryFromDungeon(
                selection.id,
                dungeons,
                majorDungeons,
                tags,
                categories
              );
              onChange({
                dungeonId: selection.id,
                event: selection.name,
                categoryId: resolved.categoryId,
                tagId: resolved.tagId,
                tagAutoAssigned: false,
              });
            }}
            renderTrigger={({ open, toggle, triggerRef }) => (
              <button
                ref={triggerRef}
                type="button"
                onClick={toggle}
                aria-expanded={open}
                className={cn(
                  'w-full h-9 flex items-center justify-between gap-2 px-2.5 rounded-lg border text-left text-xs transition-colors cursor-pointer',
                  open
                    ? 'bg-slate-950/80 border-indigo-500 text-slate-100'
                    : 'bg-slate-950/65 border-slate-800 text-slate-200 hover:border-slate-700'
                )}
              >
                <span className="flex items-center gap-2 min-w-0">
                  <Sword
                    size={12.5}
                    className={cn('shrink-0', value.dungeonId ? 'ld-indigo' : 'text-slate-500')}
                  />
                  <span
                    className={cn(
                      'truncate',
                      value.dungeonId ? 'font-semibold text-slate-100' : 'text-slate-400'
                    )}
                  >
                    {value.dungeonId
                      ? dungeonNameMap.get(value.dungeonId) || 'Bound expedition'
                      : 'Link to Expedition (optional)'}
                  </span>
                </span>
                <span className="flex items-center gap-1 shrink-0">
                  {value.dungeonId && (
                    <span
                      role="button"
                      tabIndex={-1}
                      aria-label="Unlink expedition"
                      onClick={(e) => {
                        e.stopPropagation();
                        onChange({ dungeonId: undefined });
                      }}
                      className="p-0.5 rounded text-slate-500 hover:text-slate-100 hover:bg-slate-800/70 transition-colors"
                    >
                      <X size={11.5} />
                    </span>
                  )}
                  <ChevronDown
                    size={13}
                    className={cn(
                      'text-slate-500 transition-transform',
                      open && 'rotate-180 ld-indigo'
                    )}
                  />
                </span>
              </button>
            )}
          />
        )}
      </div>

      {/* Output + Note */}
      <div className="space-y-1.5">
        <div className="flex items-center gap-2 h-8.5 px-2.5 rounded-lg bg-slate-950/65 border border-slate-800 focus-within:border-indigo-500 transition-colors">
          <BookOpenCheck size={12.5} className="text-slate-500 shrink-0" />
          <input
            type="text"
            value={value.output}
            onChange={(e) => onChange({ output: e.target.value })}
            placeholder="Output / deliverable (optional)..."
            aria-label="Output"
            className="w-full min-w-0 bg-transparent text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none theme-caret"
          />
        </div>
        <div className="flex items-center gap-2 h-8.5 px-2.5 rounded-lg bg-slate-950/65 border border-slate-800 focus-within:border-indigo-500 transition-colors">
          <FileText size={12.5} className="text-slate-500 shrink-0" />
          <input
            type="text"
            value={value.note}
            onChange={(e) => onChange({ note: e.target.value })}
            placeholder="Note / reflection (optional)..."
            aria-label="Note"
            className="w-full min-w-0 bg-transparent text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none theme-caret"
          />
        </div>
      </div>

      {/* Footer actions */}
      <div className="flex items-center justify-between gap-2 pt-2.5 border-t border-slate-800/80">
        <div className="flex items-center gap-1">{leftActions}</div>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={onClose}
            className="h-8 px-3 rounded-lg text-xs font-semibold text-slate-400 hover:text-slate-100 hover:bg-slate-800/70 transition-colors cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={submitDisabled}
            className="h-8 px-4 rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:opacity-45 disabled:cursor-not-allowed text-white text-xs font-semibold transition-colors cursor-pointer"
          >
            {submitLabel}
          </button>
        </div>
      </div>

      {cascaderOpen && (
        <CategoryTagCascaderPopover
          anchorElement={catTriggerRef.current}
          categories={categories}
          tags={tags}
          selectedCategoryId={value.categoryId}
          selectedTagId={value.tagId}
          initialCategoryId={value.categoryId}
          onSelect={({ categoryId, tagId }) =>
            onChange({ categoryId, tagId, tagAutoAssigned: false })
          }
          onCreateTag={onCreateTag}
          onRequestClose={() => setCascaderOpen(false)}
          preferPlacement="below"
          zIndexClassName="z-[10030]"
        />
      )}
    </form>
  );
};

export const LedgerCalendarView: React.FC<LedgerCalendarViewProps> = ({
  entries,
  categories,
  tags,
  dungeons,
  majorDungeons,
  days,
  rangeMode,
  todayStr,
  selectedDate,
  splitMode = false,
  timeSettings,
  timePerRoom,
  quickCreateNonce = 0,
  restoreScrollRequest = null,
  onSelectDayForList,
  onViewReport,
  onNavigateDate,
  onJumpToday,
  disableKeyboardDateNav = false,
  onPatchEntry,
  onSaveBlockEdit,
  onSetEntryKind,
  onResizeEntry,
  onMoveEntry,
  onCreateInterval,
  onDeleteEntry,
  onDuplicateEntry,
  onMergeEntries,
  onCreateTag,
  onSplitEntry,
  onResumeEntry,
  onClickLiveEntry,
  onLocateEntryInList,
}) => {
  const [paletteMode] = useLedgerPalette();
  const [pxPerHour, setPxPerHour] = useState<number>(BASE_PX_PER_HOUR);
  const pxPerHourRef = useRef<number>(pxPerHour);
  pxPerHourRef.current = pxPerHour;
  const pendingZoomAnchorRef = useRef<{
    timeHours: number;
    pointerOffsetY: number;
  } | null>(null);
  const gridHeight = pxPerHour * 24;
  const snapStepMin = pxPerHour >= 180 ? 1 : 5;
  const axisTickStepMin = pxPerHour >= 240 ? 15 : pxPerHour >= 96 ? 30 : 60;
  const minorGridStepMin = pxPerHour >= 300 ? 5 : pxPerHour >= 150 ? 15 : null;

  const configuredSettlementHour = getSettlementDayStartHour(timeSettings);
  const nightOwlHour = configuredSettlementHour > 0 ? configuredSettlementHour : 4;
  const [useNightOwlAxis, setUseNightOwlAxis] = useState<boolean>(configuredSettlementHour > 0);
  const prevConfiguredHourRef = useRef(configuredSettlementHour);
  useEffect(() => {
    if (prevConfiguredHourRef.current !== configuredSettlementHour) {
      prevConfiguredHourRef.current = configuredSettlementHour;
      setUseNightOwlAxis(configuredSettlementHour > 0);
    }
  }, [configuredSettlementHour]);
  const axisStartHour = useNightOwlAxis ? nightOwlHour : 0;

  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [filterCatKey, setFilterCatKey] = useState<string | null>(null);
  const [filterFocusOnly, setFilterFocusOnly] = useState<boolean>(false);
  const [showLegendChips, setShowLegendChips] = useState<boolean>(false);
  const [hoveredSummaryKey, setHoveredSummaryKey] = useState<string | null>(null);
  const [hoverCard, setHoverCard] = useState<HoverCardState | null>(null);

  // Selected block edit popover
  const [selectedBlock, setSelectedBlock] = useState<{
    entryId: string;
    anchor: HTMLElement;
  } | null>(null);
  const [editForm, setEditForm] = useState<BlockFormValue | null>(null);

  // Drag states
  const [resizeDraft, setResizeDraft] = useState<ResizeDraft | null>(null);
  const [moveDraft, setMoveDraft] = useState<MoveDraft | null>(null);
  const justDraggedRef = useRef(false);

  // Empty-slot drag-create, gap fill hover & right-click context menu
  const [slotDrag, setSlotDrag] = useState<SlotDragDraft | null>(null);
  const [createDraft, setCreateDraft] = useState<CreateDraftModalState | null>(null);
  const [createForm, setCreateForm] = useState<BlockFormValue | null>(null);
  const [hoveredGap, setHoveredGap] = useState<{
    dayStr: string;
    dayStartMs: number;
    startMin: number;
    endMin: number;
  } | null>(null);
  const [contextMenu, setContextMenu] = useState<{
    block: PositionedCalendarBlock;
    colDayStr: string;
    x: number;
    y: number;
  } | null>(null);
  const ghostSlotRef = useRef<HTMLDivElement | null>(null);
  const columnsContainerRef = useRef<HTMLDivElement | null>(null);
  const columnElMapRef = useRef<Map<string, HTMLDivElement>>(new Map());
  const sectionRef = useRef<HTMLElement | null>(null);

  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const gridHeaderRef = useRef<HTMLDivElement | null>(null);
  const hasAutoScrolledRef = useRef(false);
  const lastRestoreScrollNonceRef = useRef<number | null>(null);
  const pendingScrollToNowRef = useRef(false);

  // Tablet / mobile touch-mode detection (desktop stays 100% unchanged)
  const [isTouchOrCompact, setIsTouchOrCompact] = useState<boolean>(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
    return window.matchMedia('(pointer: coarse), (max-width: 1024px)').matches;
  });
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia('(pointer: coarse), (max-width: 1024px)');
    const sync = () => setIsTouchOrCompact(mq.matches);
    sync();
    mq.addEventListener('change', sync);
    return () => mq.removeEventListener('change', sync);
  }, []);

  // Desktop wide detection for right-side docked Block Inspector (xl+, fine pointer)
  const [isDesktopWide, setIsDesktopWide] = useState<boolean>(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
    return window.matchMedia('(min-width: 1280px) and (pointer: fine)').matches;
  });
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia('(min-width: 1280px) and (pointer: fine)');
    const sync = () => setIsDesktopWide(mq.matches);
    sync();
    mq.addEventListener('change', sync);
    return () => mq.removeEventListener('change', sync);
  }, []);
  const useDockedInspector = isDesktopWide && !splitMode;

  const touchLongPressRef = useRef<{
    timerId: number;
    pointerId: number;
    startX: number;
    startY: number;
  } | null>(null);

  const cancelTouchLongPress = useCallback(() => {
    const active = touchLongPressRef.current;
    if (active) {
      window.clearTimeout(active.timerId);
      touchLongPressRef.current = null;
    }
  }, []);

  useEffect(() => cancelTouchLongPress, [cancelTouchLongPress]);

  const requestTimelineZoom = useCallback(
    (nextPxPerHour: number, anchorClientY?: number) => {
      const currentPxPerHour = pxPerHourRef.current;
      const clamped = Math.max(
        MIN_PX_PER_HOUR,
        Math.min(MAX_PX_PER_HOUR, Math.round(nextPxPerHour * 10) / 10)
      );
      if (Math.abs(clamped - currentPxPerHour) < 0.05) return;

      const vEl = scrollContainerRef.current;
      let timeHours = 12;
      let pointerOffsetY = 0;
      if (vEl) {
        const rect = vEl.getBoundingClientRect();
        const headerH = gridHeaderRef.current?.offsetHeight ?? 0;
        const bodyTop = rect.top + headerH;
        const bodyHeight = Math.max(1, rect.height - headerH);
        const overBody =
          anchorClientY !== undefined &&
          anchorClientY >= bodyTop &&
          anchorClientY <= rect.bottom;
        const rawOffsetY = overBody ? (anchorClientY as number) - bodyTop : bodyHeight / 2;
        pointerOffsetY = Math.max(0, Math.min(bodyHeight, rawOffsetY));
        timeHours = (vEl.scrollTop + pointerOffsetY) / currentPxPerHour;
      }

      pxPerHourRef.current = clamped;
      pendingZoomAnchorRef.current = {
        timeHours,
        pointerOffsetY,
      };
      setPxPerHour(clamped);
    },
    []
  );

  useLayoutEffect(() => {
    const anchor = pendingZoomAnchorRef.current;
    if (!anchor) return;
    pendingZoomAnchorRef.current = null;
    const vEl = scrollContainerRef.current;
    if (vEl) {
      vEl.scrollTop = Math.max(0, anchor.timeHours * pxPerHour - anchor.pointerOffsetY);
    }
  }, [pxPerHour]);

  // Ctrl/Cmd + wheel zooms the timeline vertically around the pointer instead of browser zoom.
  useEffect(() => {
    const section = sectionRef.current;
    if (!section) return;
    const onWheel = (ev: WheelEvent) => {
      if (!ev.ctrlKey && !ev.metaKey) return;
      ev.preventDefault();
      if (!ev.deltaY) return;
      const unit = ev.deltaMode === 1 ? 16 : ev.deltaMode === 2 ? 400 : 1;
      const normalized = Math.max(-240, Math.min(240, ev.deltaY * unit));
      const factor = Math.exp(-normalized * 0.0018);
      requestTimelineZoom(pxPerHourRef.current * factor, ev.clientY);
    };
    section.addEventListener('wheel', onWheel, { passive: false });
    return () => section.removeEventListener('wheel', onWheel);
  }, [requestTimelineZoom]);

  const liveTimerSignature = useMemo(
    () =>
      entries
        .filter((e) => isLiveTimerLedgerEntry(e))
        .map((e) => `${e.id}:${e.startedAt}:${e.endedAt || ''}`)
        .join('|'),
    [entries]
  );

  useEffect(() => {
    if (liveTimerSignature) {
      setNowMs(Date.now());
    }
    const intervalMs = liveTimerSignature ? 10_000 : 30_000;
    const id = window.setInterval(() => setNowMs(Date.now()), intervalMs);
    return () => window.clearInterval(id);
  }, [liveTimerSignature]);

  // Keyboard shortcuts: Left/Right navigate range, T -> Today, Esc -> close/reset
  useEffect(() => {
    const onKeyDown = (ev: KeyboardEvent) => {
      const target = ev.target as HTMLElement | null;
      const isTyping =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable);

      if (ev.key === 'Escape') {
        if (contextMenu) setContextMenu(null);
        else if (selectedBlock) setSelectedBlock(null);
        else if (createDraft) setCreateDraft(null);
        else if (filterCatKey || filterFocusOnly) {
          setFilterCatKey(null);
          setFilterFocusOnly(false);
        }
        return;
      }

      if (isTyping || ev.metaKey || ev.ctrlKey || ev.altKey) return;

      if (
        disableKeyboardDateNav ||
        selectedBlock ||
        createDraft ||
        contextMenu ||
        document.querySelector('[aria-modal="true"]')
      ) {
        return;
      }

      if (ev.key === 'ArrowLeft' && onNavigateDate) {
        ev.preventDefault();
        onNavigateDate(-1);
      } else if (ev.key === 'ArrowRight' && onNavigateDate) {
        ev.preventDefault();
        onNavigateDate(1);
      } else if ((ev.key === 't' || ev.key === 'T') && onJumpToday) {
        ev.preventDefault();
        onJumpToday();
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    contextMenu,
    createDraft,
    disableKeyboardDateNav,
    filterCatKey,
    filterFocusOnly,
    onJumpToday,
    onNavigateDate,
    selectedBlock,
  ]);

  const activeCategories = useMemo(
    () => categories.filter((c) => !c.archived).sort((a, b) => a.order - b.order),
    [categories]
  );
  const catMap = useMemo(() => new Map(categories.map((c) => [c.id, c])), [categories]);
  const tagMap = useMemo(() => new Map(tags.map((t) => [t.id, t])), [tags]);

  const dungeonNameMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const d of dungeons) map.set(d.id, d.name);
    for (const m of majorDungeons) map.set(m.id, m.name);
    return map;
  }, [dungeons, majorDungeons]);

  // Pre-filter full history down to entries overlapping the visible 1d/3d/7d window
  const windowEntries = useMemo(() => {
    const pinned = new Set<string>();
    if (resizeDraft?.entryId) pinned.add(resizeDraft.entryId);
    if (moveDraft?.entryId) pinned.add(moveDraft.entryId);
    if (selectedBlock?.entryId) pinned.add(selectedBlock.entryId);
    return filterEntriesForCalendarWindow(
      entries,
      days,
      axisStartHour,
      todayStr,
      pinned.size > 0 ? pinned : undefined
    );
  }, [entries, days, axisStartHour, todayStr, resizeDraft?.entryId, moveDraft?.entryId, selectedBlock?.entryId]);

  // Apply live resize or move preview into windowed entries only while dragging
  const effectiveEntries = useMemo(() => {
    if (resizeDraft && resizeDraft.moved) {
      return windowEntries.map((e) =>
        e.id === resizeDraft.entryId
          ? {
              ...e,
              startedAt: new Date(resizeDraft.previewStartMs).toISOString(),
              endedAt: new Date(resizeDraft.previewEndMs).toISOString(),
            }
          : e
      );
    }
    if (moveDraft && moveDraft.moved) {
      return windowEntries.map((e) =>
        e.id === moveDraft.entryId
          ? {
              ...e,
              startedAt: new Date(moveDraft.previewStartMs).toISOString(),
              endedAt: new Date(moveDraft.previewEndMs).toISOString(),
            }
          : e
      );
    }
    return windowEntries;
  }, [windowEntries, moveDraft, resizeDraft]);

  const { columns, summary } = useMemo(
    () =>
      buildCalendarColumnsAndSummary(
        effectiveEntries,
        categories,
        days,
        todayStr,
        pxPerHour,
        nowMs,
        axisStartHour
      ),
    [effectiveEntries, categories, days, todayStr, pxPerHour, nowMs, axisStartHour, paletteMode]
  );

  // Restore explicit scroll position when returning via Ledger Back button
  useEffect(() => {
    if (!restoreScrollRequest) return;
    if (lastRestoreScrollNonceRef.current === restoreScrollRequest.nonce) return;
    const el = scrollContainerRef.current;
    if (!el) return;
    lastRestoreScrollNonceRef.current = restoreScrollRequest.nonce;
    hasAutoScrolledRef.current = true;

    let cancelled = false;
    let frame = 0;
    let rafId = 0;
    const cancel = () => {
      cancelled = true;
      if (rafId) window.cancelAnimationFrame(rafId);
    };
    const apply = () => {
      if (cancelled) return;
      el.scrollTop = restoreScrollRequest.top;
      el.scrollLeft = restoreScrollRequest.left;
      frame += 1;
      const reachedTop =
        Math.abs(el.scrollTop - restoreScrollRequest.top) <= 2 ||
        el.scrollHeight - el.clientHeight < restoreScrollRequest.top;
      const reachedLeft =
        Math.abs(el.scrollLeft - restoreScrollRequest.left) <= 2 ||
        el.scrollWidth - el.clientWidth < restoreScrollRequest.left;
      if (frame < 10 && (!reachedTop || !reachedLeft || frame < 2)) {
        rafId = window.requestAnimationFrame(apply);
      } else {
        cleanup();
      }
    };
    const cleanup = () => {
      el.removeEventListener('wheel', cancel);
      el.removeEventListener('touchstart', cancel);
      el.removeEventListener('pointerdown', cancel);
    };
    el.addEventListener('wheel', cancel, { passive: true });
    el.addEventListener('touchstart', cancel, { passive: true });
    el.addEventListener('pointerdown', cancel, { passive: true });
    rafId = window.requestAnimationFrame(apply);
    return () => {
      cancel();
      cleanup();
    };
  }, [restoreScrollRequest]);

  // Auto-scroll to active hours on initial mount
  useEffect(() => {
    if (hasAutoScrolledRef.current) return;
    if (restoreScrollRequest && lastRestoreScrollNonceRef.current !== restoreScrollRequest.nonce) {
      return;
    }
    const el = scrollContainerRef.current;
    if (!el) return;
    hasAutoScrolledRef.current = true;

    const nowDate = new Date(nowMs);
    const hasToday = days.includes(todayStr);
    let targetOffsetHours = Math.max(0, 8 - axisStartHour);

    if (hasToday) {
      const relHour = (nowDate.getHours() - axisStartHour + 24) % 24;
      targetOffsetHours = Math.max(0, relHour - 3);
    } else {
      let earliestMin = 24 * 60;
      for (const col of columns) {
        for (const b of col.blocks) {
          if (b.startMin >= 180 && b.startMin < earliestMin) {
            earliestMin = b.startMin;
          }
        }
      }
      if (earliestMin < 24 * 60) {
        targetOffsetHours = Math.max(0, Math.floor(earliestMin / 60) - 1);
      }
    }

    el.scrollTop = targetOffsetHours * pxPerHour;
  }, [axisStartHour, columns, days, nowMs, pxPerHour, restoreScrollRequest, todayStr]);

  const scrollToCurrentTime = useCallback((behavior: ScrollBehavior = 'smooth') => {
    const el = scrollContainerRef.current;
    if (!el) return false;
    const nowCol = columns.find(
      (c) => nowMs >= c.dayStartMs && nowMs < c.dayStartMs + 24 * 60 * 60_000
    );
    if (!nowCol) return false;
    const headerH = gridHeaderRef.current?.offsetHeight ?? 0;
    const bodyH = Math.max(0, el.clientHeight - headerH);
    const nowOffsetPx = ((nowMs - nowCol.dayStartMs) / 3_600_000) * pxPerHour;
    el.scrollTo({
      top: Math.max(0, nowOffsetPx - bodyH * 0.35),
      behavior,
    });
    return true;
  }, [columns, nowMs, pxPerHour]);

  const handleJumpToNow = useCallback(() => {
    const now = Date.now();
    setNowMs(now);
    const hasNowCol = columns.some(
      (c) => now >= c.dayStartMs && now < c.dayStartMs + 24 * 60 * 60_000
    );
    if (hasNowCol) {
      scrollToCurrentTime('smooth');
    } else if (onJumpToday) {
      pendingScrollToNowRef.current = true;
      onJumpToday();
    }
  }, [columns, onJumpToday, scrollToCurrentTime]);

  useEffect(() => {
    if (!pendingScrollToNowRef.current) return;
    if (scrollToCurrentTime('smooth')) {
      pendingScrollToNowRef.current = false;
    }
  }, [columns, scrollToCurrentTime]);

  const orderedVisibleBlocks = useMemo(() => {
    const seen = new Set<string>();
    const list: Array<{ block: PositionedCalendarBlock; colDayStr: string }> = [];
    for (const col of columns) {
      for (const b of col.blocks) {
        if (seen.has(b.entry.id) || isLiveTimerLedgerEntry(b.entry)) continue;
        seen.add(b.entry.id);
        list.push({ block: b, colDayStr: col.dayStr });
      }
    }
    list.sort(
      (a, b) =>
        new Date(a.block.entry.startedAt).getTime() - new Date(b.block.entry.startedAt).getTime()
    );
    return list;
  }, [columns]);

  const activeEditEntry = useMemo(
    () => (selectedBlock ? entries.find((e) => e.id === selectedBlock.entryId) || null : null),
    [entries, selectedBlock]
  );

  const openBlockPopover = useCallback((block: PositionedCalendarBlock, anchor: HTMLElement) => {
    if (justDraggedRef.current) {
      justDraggedRef.current = false;
      return;
    }
    setHoverCard(null);
    setCreateDraft(null);
    setCreateForm(null);
    const boundName = block.entry.dungeonId
      ? dungeonNameMap.get(block.entry.dungeonId)
      : undefined;
    const initialTitle = boundName || block.entry.event;
    const hasSavedSelection = Boolean(block.entry.categoryId || block.entry.tagId);
    const inferredForEntry = block.entry.dungeonId
      ? null
      : inferCategoryAndTagFromEvent(initialTitle, categories, tags);
    const matchesInferred = Boolean(
      inferredForEntry &&
        (inferredForEntry.categoryId ?? null) === (block.entry.categoryId ?? null) &&
        inferredForEntry.tagId === block.entry.tagId
    );
    const initialCategoryId = hasSavedSelection
      ? block.entry.categoryId ?? null
      : inferredForEntry?.categoryId ?? null;
    const initialTagId = hasSavedSelection
      ? block.entry.tagId
      : inferredForEntry?.tagId;
    const initialAutoAssigned = !block.entry.dungeonId && (!hasSavedSelection || matchesInferred)
      ? Boolean(initialCategoryId || initialTagId)
      : false;

    setSelectedBlock({ entryId: block.entry.id, anchor });
    setEditForm({
      event: initialTitle,
      startHHMM: formatIsoToHHMM(block.entry.startedAt),
      endHHMM: block.entry.endedAt ? formatIsoToHHMM(block.entry.endedAt) : '',
      entryKind: getLedgerEntryKind(block.entry),
      categoryId: initialCategoryId,
      tagId: initialTagId,
      tagAutoAssigned: initialAutoAssigned,
      dungeonId: block.entry.dungeonId,
      output: block.entry.output || '',
      note: block.entry.note || '',
    });
  }, [categories, dungeonNameMap, tags]);

  // Selected-block keyboard shortcuts: Up/Down select neighbor, Alt+Up/Down nudge ±15m (Shift ±5m), Del deletes
  useEffect(() => {
    if (!selectedBlock || !activeEditEntry || isLiveTimerLedgerEntry(activeEditEntry)) return;

    const onKeyDown = (ev: KeyboardEvent) => {
      const target = ev.target as HTMLElement | null;
      const isTyping =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable);
      if (isTyping || ev.metaKey || ev.ctrlKey) return;

      if (ev.altKey && (ev.key === 'ArrowUp' || ev.key === 'ArrowDown')) {
        ev.preventDefault();
        const stepMin = ev.shiftKey ? 5 : 15;
        const deltaMs = (ev.key === 'ArrowUp' ? -stepMin : stepMin) * 60_000;
        const origStartMs = new Date(activeEditEntry.startedAt).getTime();
        const nextStartMs = origStartMs + deltaMs;
        onMoveEntry(activeEditEntry.id, nextStartMs);
        const nextStartIso = new Date(nextStartMs).toISOString();
        const nextEndIso = activeEditEntry.endedAt
          ? new Date(new Date(activeEditEntry.endedAt).getTime() + deltaMs).toISOString()
          : '';
        setEditForm((prev) =>
          prev
            ? {
                ...prev,
                startHHMM: formatIsoToHHMM(nextStartIso),
                endHHMM: nextEndIso ? formatIsoToHHMM(nextEndIso) : prev.endHHMM,
              }
            : prev
        );
        return;
      }

      if (ev.altKey) return;

      if (ev.key === 'ArrowUp' || ev.key === 'ArrowDown') {
        if (orderedVisibleBlocks.length === 0) return;
        const curIdx = orderedVisibleBlocks.findIndex(
          (item) => item.block.entry.id === activeEditEntry.id
        );
        if (curIdx === -1) return;
        const nextIdx =
          ev.key === 'ArrowUp'
            ? Math.max(0, curIdx - 1)
            : Math.min(orderedVisibleBlocks.length - 1, curIdx + 1);
        if (nextIdx === curIdx) return;
        ev.preventDefault();
        const nextItem = orderedVisibleBlocks[nextIdx];
        const blockEl =
          sectionRef.current?.querySelector<HTMLElement>(
            `[data-cal-block="true"][data-entry-id="${CSS.escape(nextItem.block.entry.id)}"]`
          ) || columnElMapRef.current.get(nextItem.colDayStr);
        if (blockEl) {
          blockEl.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
          openBlockPopover(nextItem.block, blockEl);
        }
        return;
      }

      if (ev.key === 'Delete' || ev.key === 'Backspace') {
        ev.preventDefault();
        onDeleteEntry(activeEditEntry.id);
        setSelectedBlock(null);
        setEditForm(null);
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeEditEntry, onDeleteEntry, onMoveEntry, openBlockPopover, orderedVisibleBlocks, selectedBlock]);

  // Global pointer listeners for drag-resize (with magnetic neighbor edge snapping)
  useEffect(() => {
    if (!resizeDraft) return;

    const handleMove = (ev: PointerEvent) => {
      const deltaY = ev.clientY - resizeDraft.startClientY;
      if (Math.abs(deltaY) < 4 && !resizeDraft.moved) return;
      const snap = snapCalendarResizeEdge({
        entries: windowEntries,
        entryId: resizeDraft.entryId,
        edge: resizeDraft.edge,
        origStartMs: resizeDraft.origStartMs,
        origEndMs: resizeDraft.origEndMs,
        deltaY,
        pxPerHour,
        snapStepMin,
        nowMs,
        timeSettings,
      });

      if (resizeDraft.edge === 'top') {
        setResizeDraft((prev) =>
          prev
            ? {
                ...prev,
                previewStartMs: snap.snappedMs,
                snappedEdgeMs: snap.neighborEdgeMs,
                moved: true,
              }
            : null
        );
      } else {
        setResizeDraft((prev) =>
          prev
            ? {
                ...prev,
                previewEndMs: snap.snappedMs,
                snappedEdgeMs: snap.neighborEdgeMs,
                moved: true,
              }
            : null
        );
      }
    };

    const handleUp = () => {
      if (resizeDraft.moved) {
        justDraggedRef.current = true;
        const entry = entries.find((e) => e.id === resizeDraft.entryId);
        const keepOpenEnd = entry && !entry.endedAt && resizeDraft.edge === 'top';
        onResizeEntry(
          resizeDraft.entryId,
          resizeDraft.previewStartMs,
          keepOpenEnd ? undefined : resizeDraft.previewEndMs
        );
        window.setTimeout(() => {
          justDraggedRef.current = false;
        }, 120);
      }
      setResizeDraft(null);
    };

    window.addEventListener('pointermove', handleMove);
    window.addEventListener('pointerup', handleUp);
    return () => {
      window.removeEventListener('pointermove', handleMove);
      window.removeEventListener('pointerup', handleUp);
    };
  }, [entries, nowMs, onResizeEntry, pxPerHour, resizeDraft, snapStepMin, timeSettings, windowEntries]);

  // Global pointer listeners for drag-to-move entire block (vertical + cross-day)
  useEffect(() => {
    if (!moveDraft) return;

    const handleMove = (ev: PointerEvent) => {
      const dx = ev.clientX - moveDraft.startClientX;
      const dy = ev.clientY - moveDraft.startClientY;
      if (!moveDraft.moved && Math.hypot(dx, dy) < 6) return;

      const deltaMin =
        Math.round((dy / pxPerHour) * 60 / snapStepMin) * snapStepMin;
      let deltaDays = 0;

      const containerEl = columnsContainerRef.current;
      if (containerEl && columns.length > 1) {
        const rect = containerEl.getBoundingClientRect();
        const colW = rect.width / columns.length;
        if (colW > 0) {
          const targetColIdx = Math.max(
            0,
            Math.min(columns.length - 1, Math.floor((ev.clientX - rect.left) / colW))
          );
          deltaDays = targetColIdx - moveDraft.origColIdx;
        }
      }

      const nextStartMs =
        moveDraft.origStartMs + deltaDays * 24 * 60 * 60_000 + deltaMin * 60_000;
      setMoveDraft((prev) =>
        prev
          ? {
              ...prev,
              previewStartMs: nextStartMs,
              previewEndMs: nextStartMs + prev.durationMs,
              moved: true,
            }
          : null
      );
    };

    const handleUp = () => {
      if (moveDraft.moved) {
        justDraggedRef.current = true;
        onMoveEntry(moveDraft.entryId, moveDraft.previewStartMs);
        window.setTimeout(() => {
          justDraggedRef.current = false;
        }, 120);
      }
      setMoveDraft(null);
    };

    window.addEventListener('pointermove', handleMove);
    window.addEventListener('pointerup', handleUp);
    return () => {
      window.removeEventListener('pointermove', handleMove);
      window.removeEventListener('pointerup', handleUp);
    };
  }, [columns.length, moveDraft, onMoveEntry, pxPerHour, snapStepMin]);

  const openCreateDraftForSpan = useCallback(
    (
      dayStr: string,
      dayStartMs: number,
      startMin: number,
      endMin: number,
      anchorEl: HTMLElement
    ) => {
      const clampedStart = Math.max(0, Math.min(23 * 60 + 59, Math.round(startMin)));
      const clampedEnd = Math.max(clampedStart + 1, Math.min(24 * 60, Math.round(endMin)));
      const startClockMin = axisStartHour * 60 + clampedStart;
      const endClockMin = axisStartHour * 60 + clampedEnd;

      setContextMenu(null);
      setSelectedBlock(null);
      setEditForm(null);
      setHoverCard(null);
      setHoveredGap(null);
      setCreateForm({
        event: '',
        startHHMM: minutesToHHMM(startClockMin),
        endHHMM: minutesToHHMM(endClockMin),
        entryKind: 'focus',
        categoryId: null,
        tagId: undefined,
        tagAutoAssigned: false,
        dungeonId: undefined,
        output: '',
        note: '',
      });
      setCreateDraft({
        dayStr,
        dayStartMs,
        startMin: clampedStart,
        endMin: clampedEnd,
        anchorEl,
      });
    },
    [axisStartHour]
  );

  const triggerQuickCreateAtOpenSlot = useCallback(() => {
    if (columns.length === 0) return;

    const targetCol = columns.find((c) => c.isToday) || columns[columns.length - 1];
    const colEl = columnElMapRef.current.get(targetCol.dayStr) || columnsContainerRef.current;
    if (!colEl) return;

    const nowOffsetMin =
      nowMs >= targetCol.dayStartMs && nowMs < targetCol.dayStartMs + 24 * 60 * 60_000
        ? Math.round((nowMs - targetCol.dayStartMs) / 60_000)
        : 9 * 60;

    const gap = findCalendarGapAtMinute(targetCol.blocks, nowOffsetMin, {
      snapStepMin,
      fallbackDurationMin: 30,
    });
    const startMin = gap ? gap.startMin : snapMinutes(nowOffsetMin, snapStepMin);
    const endMin = gap
      ? gap.boundedBoth && gap.endMin - gap.startMin <= 180
        ? gap.endMin
        : Math.min(gap.endMin, gap.startMin + 30)
      : Math.min(1440, startMin + 30);

    if (scrollContainerRef.current) {
      const targetTop = Math.max(0, (startMin / 60 - 2) * pxPerHour);
      scrollContainerRef.current.scrollTo({ top: targetTop, behavior: 'smooth' });
    }
    openCreateDraftForSpan(targetCol.dayStr, targetCol.dayStartMs, startMin, endMin, colEl);
  }, [columns, nowMs, openCreateDraftForSpan, pxPerHour, snapStepMin]);

  // Press 'N' in Calendar view to open New Time Block at current / nearest open slot
  const prevQuickCreateNonceRef = useRef(quickCreateNonce);
  useEffect(() => {
    if (quickCreateNonce === prevQuickCreateNonceRef.current) return;
    prevQuickCreateNonceRef.current = quickCreateNonce;
    triggerQuickCreateAtOpenSlot();
  }, [quickCreateNonce, triggerQuickCreateAtOpenSlot]);

  // Global pointer listeners for drag-create on empty column
  useEffect(() => {
    if (!slotDrag) return;

    const handleMove = (ev: PointerEvent) => {
      const rect = slotDrag.columnEl.getBoundingClientRect();
      const relY = Math.max(0, Math.min(rect.height, ev.clientY - rect.top));
      const targetCol = columns.find((c) => c.dayStr === slotDrag.dayStr);
      const { minute: snapped } = snapMinuteToNeighbors(
        (relY / pxPerHour) * 60,
        targetCol ? targetCol.blocks : [],
        { snapStepMin, pxPerHour }
      );
      setSlotDrag((prev) => (prev ? { ...prev, currentMin: snapped } : null));
    };

    const handleUp = () => {
      const rawStart = Math.min(slotDrag.anchorMin, slotDrag.currentMin);
      const rawEnd = Math.max(slotDrag.anchorMin, slotDrag.currentMin);
      const startMin = Math.min(23 * 60 + 59, rawStart);
      const endMin =
        rawEnd - startMin >= 1 ? rawEnd : Math.min(24 * 60, startMin + 30);

      const anchor = ghostSlotRef.current || slotDrag.columnEl;
      openCreateDraftForSpan(slotDrag.dayStr, slotDrag.dayStartMs, startMin, endMin, anchor);
      setSlotDrag(null);
    };

    window.addEventListener('pointermove', handleMove);
    window.addEventListener('pointerup', handleUp);
    return () => {
      window.removeEventListener('pointermove', handleMove);
      window.removeEventListener('pointerup', handleUp);
    };
  }, [columns, openCreateDraftForSpan, pxPerHour, slotDrag, snapStepMin]);

  const handleSaveBlockEdits = () => {
    if (!activeEditEntry || !editForm) return;
    const trimmedEvent = editForm.event.trim() || activeEditEntry.event;
    const kindPatch = buildLedgerEntryKindPatch(activeEditEntry, editForm.entryKind);
    const patch: Partial<LedgerEntry> = {
      event: trimmedEvent,
      categoryId: editForm.categoryId,
      tagId: editForm.tagId,
      dungeonId: editForm.entryKind === 'focus' ? editForm.dungeonId : undefined,
      output: editForm.output.trim() || undefined,
      note: editForm.note.trim() || undefined,
      ...kindPatch,
    };

    const parsedStart = parseClockInput(editForm.startHHMM);
    const parsedEnd = editForm.endHHMM.trim() ? parseClockInput(editForm.endHHMM) : null;

    const resolvedRange = parsedStart
      ? resolveEditedBlockTimeRange(
          activeEditEntry.startedAt,
          activeEditEntry.endedAt,
          parsedStart,
          parsedEnd,
          timeSettings
        )
      : null;

    if (resolvedRange) {
      if (onSaveBlockEdit) {
        onSaveBlockEdit(activeEditEntry.id, patch, resolvedRange);
      } else {
        onPatchEntry(activeEditEntry.id, patch);
        onResizeEntry(activeEditEntry.id, resolvedRange.startMs, resolvedRange.endMs);
      }
    } else if (onSaveBlockEdit) {
      onSaveBlockEdit(activeEditEntry.id, patch);
    } else {
      onPatchEntry(activeEditEntry.id, patch);
    }
    setSelectedBlock(null);
    setEditForm(null);
  };

  const handleConfirmCreateBlock = () => {
    if (!createDraft || !createForm) return;
    const boundName = createForm.dungeonId
      ? dungeonNameMap.get(createForm.dungeonId)
      : undefined;
    const eventText = createForm.event.trim() || boundName || '';
    if (!eventText) return;

    const parsedStart = parseClockInput(createForm.startHHMM);
    const parsedEnd = parseClockInput(createForm.endHHMM);

    let startMs = createDraft.dayStartMs + createDraft.startMin * 60_000;
    let endMs = createDraft.dayStartMs + createDraft.endMin * 60_000;

    if (parsedStart) {
      const [sh, sm] = parsedStart.split(':').map(Number);
      const relMin = ((sh - axisStartHour + 24) % 24) * 60 + sm;
      startMs = createDraft.dayStartMs + relMin * 60_000;
    }
    if (parsedEnd) {
      const [eh, em] = parsedEnd.split(':').map(Number);
      const relEndMin = ((eh - axisStartHour + 24) % 24) * 60 + em;
      let candidateEnd = createDraft.dayStartMs + relEndMin * 60_000;
      if (candidateEnd <= startMs) {
        candidateEnd += 24 * 60 * 60_000;
      }
      endMs = candidateEnd;
    }
    if (endMs <= startMs) {
      endMs = startMs + 15 * 60_000;
    }

    let resolvedCatId = createForm.categoryId;
    let resolvedTagId = createForm.tagId;
    if (resolvedTagId && !resolvedCatId) {
      resolvedCatId = resolveCategoryFromTag(resolvedTagId, tags);
    }
    if (!resolvedCatId && !resolvedTagId) {
      const guessed = inferCategoryAndTagFromEvent(eventText, activeCategories, tags);
      resolvedCatId = guessed.categoryId;
      resolvedTagId = guessed.tagId;
    }

    onCreateInterval({
      startMs,
      endMs,
      event: eventText,
      categoryId: resolvedCatId,
      tagId: resolvedTagId,
      dungeonId: createForm.entryKind === 'focus' ? createForm.dungeonId : undefined,
      output: createForm.output.trim() || undefined,
      note: createForm.note.trim() || undefined,
      entryKind: createForm.entryKind,
    });
    setCreateDraft(null);
    setCreateForm(null);
  };

  // Current time indicator vertical offset inside column whose [dayStartMs, dayStartMs+24h) contains nowMs
  const activeGhostRange = useMemo(() => {
    if (slotDrag) {
      const s = Math.min(slotDrag.anchorMin, slotDrag.currentMin);
      const e = Math.max(slotDrag.anchorMin, slotDrag.currentMin);
      return {
        dayStr: slotDrag.dayStr,
        startMin: s,
        endMin: Math.max(s + 15, e),
      };
    }
    if (createDraft) {
      let startMin = createDraft.startMin;
      let endMin = createDraft.endMin;
      const parsedStart = createForm ? parseClockInput(createForm.startHHMM) : null;
      const parsedEnd = createForm ? parseClockInput(createForm.endHHMM) : null;
      if (parsedStart) {
        const [sh, sm] = parsedStart.split(':').map(Number);
        startMin = ((sh - axisStartHour + 24) % 24) * 60 + sm;
      }
      if (parsedEnd) {
        const [eh, em] = parsedEnd.split(':').map(Number);
        let relEnd = ((eh - axisStartHour + 24) % 24) * 60 + em;
        if (relEnd <= startMin) relEnd += 1440;
        endMin = Math.min(1440, relEnd);
      }
      return {
        dayStr: createDraft.dayStr,
        startMin,
        endMin: Math.max(startMin + 15, endMin),
      };
    }
    return null;
  }, [axisStartHour, createDraft, createForm, slotDrag]);

  const axisTicks = useMemo(() => {
    const ticks: Array<{
      offsetMin: number;
      isHour: boolean;
      isMidnightSeam: boolean;
      label: string;
    }> = [];
    for (let offsetMin = axisTickStepMin; offsetMin < 1440; offsetMin += axisTickStepMin) {
      const clockMin = (axisStartHour * 60 + offsetMin) % 1440;
      const isHour = clockMin % 60 === 0;
      const isMidnightSeam = axisStartHour > 0 && clockMin === 0;
      ticks.push({
        offsetMin,
        isHour,
        isMidnightSeam,
        label: isMidnightSeam ? '00:00 +1' : formatAxisTimeLabel(clockMin),
      });
    }
    return ticks;
  }, [axisStartHour, axisTickStepMin]);

  const calendarBaseMinWidth = splitMode
    ? rangeMode === '7d' || rangeMode === 'last_7d'
      ? 560
      : rangeMode === '3d'
      ? 380
      : 260
    : rangeMode === '7d' || rangeMode === 'last_7d'
    ? 700
    : rangeMode === '3d'
    ? 440
    : 300;
  const minorGridPeriodPx = minorGridStepMin ? (minorGridStepMin / 60) * pxPerHour : 0;

  const isDraggingAny = Boolean(resizeDraft?.moved || moveDraft?.moved || slotDrag);
  const categorizedSegments = useMemo(
    () => summary.segments.filter((seg) => seg.categoryId !== null),
    [summary.segments]
  );
  const uncatSegment = useMemo(
    () => summary.segments.find((seg) => seg.categoryId === null) || null,
    [summary.segments]
  );
  const hasAnyFilter = Boolean(filterCatKey || filterFocusOnly);
  const activeDragBadge = useMemo(() => {
    if (resizeDraft?.moved) {
      const durMin = Math.max(1, Math.round((resizeDraft.previewEndMs - resizeDraft.previewStartMs) / 60_000));
      return {
        entryId: resizeDraft.entryId,
        startMs: resizeDraft.previewStartMs,
        endMs: resizeDraft.previewEndMs,
        label: `${formatIsoToHHMM(new Date(resizeDraft.previewStartMs).toISOString())} – ${formatIsoToHHMM(new Date(resizeDraft.previewEndMs).toISOString())} · ${formatMinutesCompact(durMin)}`,
      };
    }
    if (moveDraft?.moved) {
      const durMin = Math.max(1, Math.round((moveDraft.previewEndMs - moveDraft.previewStartMs) / 60_000));
      return {
        entryId: moveDraft.entryId,
        startMs: moveDraft.previewStartMs,
        endMs: moveDraft.previewEndMs,
        label: `${formatIsoToHHMM(new Date(moveDraft.previewStartMs).toISOString())} – ${formatIsoToHHMM(new Date(moveDraft.previewEndMs).toISOString())} · ${formatMinutesCompact(durMin)}`,
      };
    }
    return null;
  }, [moveDraft, resizeDraft]);

  const zoomPct = Math.round((pxPerHour / BASE_PX_PER_HOUR) * 100);
  const ctrlBtnSize = isTouchOrCompact ? 'h-8 min-w-8' : 'h-7 min-w-7';

  const closeEditForm = () => {
    setSelectedBlock(null);
    setEditForm(null);
  };
  const closeCreateForm = () => {
    setCreateDraft(null);
    setCreateForm(null);
  };

  const renderEditBlockForm = (variant: 'popover' | 'sheet' | 'inspector') => {
    if (!activeEditEntry || !editForm) return null;
    return (
      <LedgerBlockForm
        kind="edit"
        variant={variant}
        subtitle={format(parseISO(activeEditEntry.settlementDate), 'EEE, MMM d')}
        value={editForm}
        onChange={(patch) => setEditForm((prev) => (prev ? { ...prev, ...patch } : prev))}
        categories={categories}
        tags={tags}
        dungeons={dungeons}
        majorDungeons={majorDungeons}
        timePerRoom={timePerRoom}
        bindingAllowed={isLedgerEntryBindingAllowed(
          {
            ...activeEditEntry,
            ...buildLedgerEntryKindPatch(activeEditEntry, editForm.entryKind),
            categoryId: editForm.categoryId,
          },
          categories
        )}
        liveEndOriginal={!activeEditEntry.endedAt}
        submitLabel="Save"
        onSubmit={handleSaveBlockEdits}
        onCreateTag={onCreateTag}
        onClose={closeEditForm}
        leftActions={
          <>
            {onResumeEntry && (
              <button
                type="button"
                onClick={() => {
                  const boundName = activeEditEntry.dungeonId
                    ? dungeonNameMap.get(activeEditEntry.dungeonId)
                    : undefined;
                  onResumeEntry({
                    event: boundName || activeEditEntry.event,
                    categoryId: activeEditEntry.categoryId,
                    tagId: activeEditEntry.tagId,
                    dungeonId: activeEditEntry.dungeonId,
                  });
                  closeEditForm();
                }}
                className="w-8 h-8 rounded-lg flex items-center justify-center text-slate-400 hover:text-indigo-500 hover:bg-slate-800/70 transition-colors cursor-pointer"
                title="Continue in Stopwatch"
                aria-label="Continue in Stopwatch"
              >
                <Play size={14} />
              </button>
            )}
            {onLocateEntryInList && (
              <button
                type="button"
                onClick={() => {
                  onLocateEntryInList(activeEditEntry.settlementDate, activeEditEntry.id);
                  closeEditForm();
                }}
                className="w-8 h-8 rounded-lg flex items-center justify-center text-slate-400 hover:text-indigo-500 hover:bg-slate-800/70 transition-colors cursor-pointer"
                title="Locate in List"
                aria-label="Locate in List"
              >
                <List size={14} />
              </button>
            )}
            {isTouchOrCompact && onDuplicateEntry && (
              <button
                type="button"
                onClick={() => {
                  onDuplicateEntry(activeEditEntry.id);
                  closeEditForm();
                }}
                className="w-8 h-8 rounded-lg flex items-center justify-center text-slate-400 hover:text-indigo-500 hover:bg-slate-800/70 transition-colors cursor-pointer"
                title="Duplicate after"
                aria-label="Duplicate after"
              >
                <Copy size={14} />
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                onSplitEntry(activeEditEntry);
                closeEditForm();
              }}
              className="w-8 h-8 rounded-lg flex items-center justify-center text-slate-400 hover:text-amber-500 hover:bg-slate-800/70 transition-colors cursor-pointer"
              title="Split interval"
              aria-label="Split interval"
            >
              <Scissors size={14} />
            </button>
            <button
              type="button"
              onClick={() => {
                onDeleteEntry(activeEditEntry.id);
                closeEditForm();
              }}
              className="w-8 h-8 rounded-lg flex items-center justify-center text-slate-400 hover:text-rose-500 hover:bg-slate-800/70 transition-colors cursor-pointer"
              title="Delete entry"
              aria-label="Delete entry"
            >
              <Trash2 size={14} />
            </button>
          </>
        }
      />
    );
  };

  const renderCreateBlockForm = (variant: 'popover' | 'sheet' | 'inspector') => {
    if (!createDraft || !createForm) return null;
    return (
      <LedgerBlockForm
        kind="create"
        variant={variant}
        subtitle={format(parseISO(createDraft.dayStr), 'EEE, MMM d')}
        value={createForm}
        onChange={(patch) => setCreateForm((prev) => (prev ? { ...prev, ...patch } : prev))}
        categories={categories}
        tags={tags}
        dungeons={dungeons}
        majorDungeons={majorDungeons}
        timePerRoom={timePerRoom}
        bindingAllowed={isLedgerEntryBindingAllowed(
          {
            ...buildLedgerEntryKindPatch(
              { source: 'point', isPause: undefined, dungeonId: undefined },
              createForm.entryKind
            ),
            categoryId: createForm.categoryId,
          },
          categories
        )}
        autoCategoryHint
        autoFocusTitle
        submitLabel="Add Block"
        submitDisabled={!createForm.event.trim() && !createForm.dungeonId}
        onSubmit={handleConfirmCreateBlock}
        onCreateTag={onCreateTag}
        onClose={closeCreateForm}
      />
    );
  };

  const showInspector =
    useDockedInspector &&
    Boolean((selectedBlock && activeEditEntry && editForm) || (createDraft && createForm));

  return (
    <div className="flex flex-col gap-2 md:flex-1 md:min-h-0">
      {/* Main Toggl-style Calendar Grid Card + Floating Desktop Inspector (xl+, never squeezes grid) */}
      <div className="relative flex items-stretch gap-2.5 md:flex-1 md:min-h-0">
        <section
          ref={sectionRef}
          data-cal-busy={isDraggingAny || Boolean(selectedBlock || createDraft || contextMenu) ? 'true' : undefined}
          className="flex-1 min-w-0 md:min-h-0 flex flex-col rounded-xl bg-slate-900 border border-slate-800 overflow-hidden select-none shadow-sm"
        >
          {/* Google/Outlook-style Unified Slim Top Strip: Logged Bar + Controls + Collapsible Filters */}
          <div className="shrink-0 border-b border-slate-800 bg-slate-950/65 px-2.5 sm:px-3 py-1.5 space-y-1.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              {/* Left: Slim Logged Summary Bar + Expand Chips Toggle */}
              <div className="flex items-center gap-2 flex-1 min-w-[200px]">
                <button
                  type="button"
                  onClick={() => setShowLegendChips((v) => !v)}
                  className={cn(
                    'inline-flex items-center gap-1 h-7 px-2 rounded-md text-[10.5px] font-bold uppercase tracking-wider transition-colors cursor-pointer shrink-0',
                    showLegendChips || hasAnyFilter
                      ? 'bg-indigo-500/15 ld-indigo'
                      : 'text-slate-400 hover:text-slate-100 hover:bg-slate-800/70'
                  )}
                  aria-expanded={showLegendChips}
                  title={showLegendChips ? 'Hide category filters' : 'Show category filters & legend'}
                >
                  <span>Logged</span>
                  {hasAnyFilter && (
                    <span className="w-1.5 h-1.5 rounded-full bg-indigo-400 shrink-0" />
                  )}
                  <ChevronDown
                    size={12}
                    className={cn('transition-transform duration-150', showLegendChips && 'rotate-180')}
                  />
                </button>

                <div
                  className="flex-1 min-w-[80px] max-w-[340px] flex items-center gap-[2px] h-2.5 rounded-full bg-slate-950/80 overflow-hidden p-[1.5px]"
                  onMouseLeave={() => setHoveredSummaryKey(null)}
                >
                  {summary.segments.length === 0 ? (
                    <div className="w-full h-full rounded-full bg-slate-800/70" />
                  ) : (
                    summary.segments.map((seg) => {
                      const segKey = seg.categoryId ?? '__uncat__';
                      const isSelectedFilter = filterCatKey === segKey;
                      const isHovered = hoveredSummaryKey === segKey;
                      const activeHighlightKey = hoveredSummaryKey ?? filterCatKey;
                      const isDimmed = Boolean(activeHighlightKey && activeHighlightKey !== segKey);
                      return (
                        <button
                          key={segKey}
                          type="button"
                          onClick={() =>
                            setFilterCatKey((cur) => (cur === segKey ? null : segKey))
                          }
                          onMouseEnter={() => setHoveredSummaryKey(segKey)}
                          style={{
                            width: `${Math.max(1.2, seg.pct)}%`,
                            backgroundColor: seg.hex,
                          }}
                          className={cn(
                            'h-full first:rounded-l-full last:rounded-r-full rounded-[2px] transition-opacity duration-150 cursor-pointer focus:outline-none',
                            isDimmed ? 'opacity-25' : isHovered || isSelectedFilter ? 'opacity-100' : 'opacity-90'
                          )}
                          aria-label={`${seg.name}: ${formatMinutesCompact(seg.minutes)} (${Math.round(seg.pct)}%)`}
                        />
                      );
                    })
                  )}
                </div>

                <span className="text-[11px] font-extrabold text-slate-100 font-mono tabular-nums shrink-0">
                  {formatMinutesCompact(summary.totalMinutes)}
                </span>
              </div>

              {/* Right: Flat borderless control group separated by hairline dividers */}
              <div className="flex items-center gap-0.5 shrink-0">
                <div className="inline-flex items-center rounded-md hover:bg-slate-800/35 transition-colors">
                  <button
                    type="button"
                    onClick={() => requestTimelineZoom(pxPerHourRef.current / ZOOM_STEP_FACTOR)}
                    disabled={pxPerHour <= MIN_PX_PER_HOUR + 0.05}
                    className={cn(
                      ctrlBtnSize,
                      'px-1.5 rounded-md flex items-center justify-center text-slate-400 hover:text-slate-100 hover:bg-slate-800/70 disabled:opacity-30 transition-colors cursor-pointer'
                    )}
                    title={`Zoom out timeline (${zoomPct}%) · Ctrl + Wheel`}
                    aria-label="Zoom out timeline"
                  >
                    <Minus size={13} />
                  </button>
                  <button
                    type="button"
                    onClick={() => requestTimelineZoom(BASE_PX_PER_HOUR)}
                    className={cn(
                      ctrlBtnSize,
                      'px-1.5 rounded-md flex items-center justify-center text-[10.5px] font-mono font-semibold tabular-nums text-slate-400 hover:text-slate-100 hover:bg-slate-800/70 transition-colors cursor-pointer'
                    )}
                    title="Reset zoom to 100%"
                    aria-label="Reset timeline zoom"
                  >
                    {zoomPct}%
                  </button>
                  <button
                    type="button"
                    onClick={() => requestTimelineZoom(pxPerHourRef.current * ZOOM_STEP_FACTOR)}
                    disabled={pxPerHour >= MAX_PX_PER_HOUR - 0.05}
                    className={cn(
                      ctrlBtnSize,
                      'px-1.5 rounded-md flex items-center justify-center text-slate-400 hover:text-slate-100 hover:bg-slate-800/70 disabled:opacity-30 transition-colors cursor-pointer'
                    )}
                    title={`Zoom in timeline (${zoomPct}%) · Ctrl + Wheel`}
                    aria-label="Zoom in timeline"
                  >
                    <Plus size={13} />
                  </button>
                </div>

                <span className="h-3.5 w-px bg-slate-800 mx-1 shrink-0" aria-hidden="true" />

                <button
                  type="button"
                  onClick={() => setUseNightOwlAxis((v) => !v)}
                  className={cn(
                    ctrlBtnSize,
                    'px-2 rounded-md inline-flex items-center justify-center gap-1 text-[10.5px] font-semibold transition-colors cursor-pointer',
                    useNightOwlAxis
                      ? 'bg-indigo-500/12 ld-indigo'
                      : 'text-slate-400 hover:text-slate-100 hover:bg-slate-800/70'
                  )}
                  title={
                    useNightOwlAxis
                      ? `Night-owl axis (${String(nightOwlHour).padStart(2, '0')}:00 start) — click for 00:00`
                      : `Switch to night-owl axis (${String(nightOwlHour).padStart(2, '0')}:00–${String(nightOwlHour).padStart(2, '0')}:00)`
                  }
                  aria-label="Toggle night-owl day start axis"
                >
                  <Moon size={12} className="shrink-0" />
                  <span className="font-mono tabular-nums hidden sm:inline">
                    {useNightOwlAxis ? `${String(nightOwlHour).padStart(2, '0')}:00` : '00:00'}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={handleJumpToNow}
                  className={cn(
                    ctrlBtnSize,
                    'px-2 rounded-md inline-flex items-center justify-center gap-1 text-[10.5px] font-semibold text-slate-300 hover:text-indigo-400 hover:bg-slate-800/70 transition-colors cursor-pointer'
                  )}
                  title="Jump to current time"
                  aria-label="Jump to current time"
                >
                  <LocateFixed size={12} className="shrink-0" />
                  <span>Now</span>
                </button>

                {isTouchOrCompact && (
                  <button
                    type="button"
                    onClick={triggerQuickCreateAtOpenSlot}
                    className={cn(
                      ctrlBtnSize,
                      'ml-0.5 px-2 rounded-md inline-flex items-center gap-1 bg-indigo-600 hover:bg-indigo-500 text-white text-[10.5px] font-semibold transition-colors cursor-pointer'
                    )}
                    title="Add new time block"
                  >
                    <Plus size={12} />
                    <span>Add</span>
                  </button>
                )}

                <span className="hidden sm:inline-block h-3.5 w-px bg-slate-800 mx-1 shrink-0" aria-hidden="true" />

                <button
                  type="button"
                  onClick={onViewReport}
                  className="hidden sm:inline-flex items-center gap-0.5 h-7 px-2 rounded-md text-[11px] font-semibold text-slate-400 hover:text-slate-100 hover:bg-slate-800/70 transition-colors cursor-pointer"
                  title="View Analytics Report"
                >
                  <span>Report</span>
                  <ChevronRight size={12} />
                </button>
              </div>
            </div>

            {/* Collapsible Category Legend & Filter Chips (default collapsed for max calendar height) */}
            {(showLegendChips || hasAnyFilter) && summary.totalMinutes > 0 && (
              <div
                className="flex flex-wrap items-center gap-1.5 pt-1 border-t border-slate-800/70"
                onMouseLeave={() => setHoveredSummaryKey(null)}
              >
                {categorizedSegments.map((seg) => {
                  const segKey = seg.categoryId ?? '__uncat__';
                  const isSelected = filterCatKey === segKey;
                  const isHovered = hoveredSummaryKey === segKey;
                  const isDimmed = Boolean(filterCatKey && !isSelected && !isHovered);
                  return (
                    <button
                      key={segKey}
                      type="button"
                      onClick={() => setFilterCatKey((cur) => (cur === segKey ? null : segKey))}
                      onMouseEnter={() => setHoveredSummaryKey(segKey)}
                      className={cn(
                        'inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md text-[10.5px] font-semibold border transition-colors duration-150 cursor-pointer tabular-nums',
                        isSelected
                          ? 'bg-slate-800 border-indigo-500/70 text-slate-100'
                          : isHovered
                          ? 'bg-slate-800/80 border-slate-600 text-slate-100'
                          : isDimmed
                          ? 'bg-slate-950/20 border-slate-800/40 text-slate-500 opacity-55'
                          : 'bg-slate-950/40 border-slate-800/80 text-slate-300'
                      )}
                    >
                      <span
                        className="w-2 h-2 rounded-full shrink-0"
                        style={{ backgroundColor: seg.hex }}
                      />
                      <span>{seg.name}</span>
                      <span className="text-slate-400 font-mono text-[10px]">
                        {formatMinutesCompact(seg.minutes)}
                      </span>
                      <span className="text-slate-500 font-mono text-[10px]">
                        {Math.round(seg.pct)}%
                      </span>
                    </button>
                  );
                })}

                <button
                  type="button"
                  onClick={() =>
                    setFilterCatKey((cur) => (cur === '__uncat__' ? null : '__uncat__'))
                  }
                  onMouseEnter={() => uncatSegment && setHoveredSummaryKey('__uncat__')}
                  className={cn(
                    'inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md text-[10.5px] font-semibold border transition-colors duration-150 cursor-pointer tabular-nums',
                    filterCatKey === '__uncat__'
                      ? 'bg-amber-500/15 border-amber-500/60 ld-amber'
                      : uncatSegment
                      ? 'bg-slate-950/40 border-slate-800/80 text-slate-300 hover:border-amber-500/40'
                      : 'bg-slate-950/20 border-slate-800/50 text-slate-500 opacity-65'
                  )}
                  title="Filter unclassified blocks"
                >
                  <span
                    className={cn(
                      'w-2 h-2 rounded-full shrink-0',
                      uncatSegment ? 'bg-amber-500' : 'bg-slate-600'
                    )}
                  />
                  <span>Unclassified</span>
                  {uncatSegment && (
                    <span className="text-slate-400 font-mono text-[10px]">
                      {formatMinutesCompact(uncatSegment.minutes)}
                    </span>
                  )}
                </button>

                <button
                  type="button"
                  onClick={() => setFilterFocusOnly((v) => !v)}
                  className={cn(
                    'inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10.5px] font-semibold border transition-colors duration-150 cursor-pointer',
                    filterFocusOnly
                      ? 'bg-indigo-500/15 border-indigo-500/60 ld-indigo'
                      : 'bg-slate-950/40 border-slate-800/80 text-slate-300 hover:border-indigo-500/40'
                  )}
                  aria-pressed={filterFocusOnly}
                  title="Show only Focus blocks (dim Rest and Pause)"
                >
                  <Target size={10.5} className="shrink-0" />
                  <span>Focus</span>
                </button>

                {hasAnyFilter && (
                  <button
                    type="button"
                    onClick={() => {
                      setFilterCatKey(null);
                      setFilterFocusOnly(false);
                    }}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10.5px] font-bold text-slate-400 hover:text-slate-100 bg-slate-800/60 hover:bg-slate-800 border border-slate-700/70 transition-colors cursor-pointer"
                    title="Clear filters (Esc)"
                  >
                    <X size={10} />
                    <span>Clear</span>
                  </button>
                )}
              </div>
            )}
          </div>

          {/* Unified Single Scroll Container (fills remaining viewport via flex-1 min-h-0) */}
          <div
            ref={scrollContainerRef}
            data-ledger-scroll="calendar"
            onScroll={() => hoverCard && setHoverCard(null)}
            className="flex-1 min-h-[380px] md:min-h-0 max-h-[72dvh] md:max-h-none overflow-auto relative custom-scrollbar"
          >
            <div
              className="w-full"
              style={{
                minWidth: `${calendarBaseMinWidth}px`,
              }}
            >
              {/* Sticky Day Columns Header */}
              <div
                ref={gridHeaderRef}
                className="sticky top-0 z-40 flex border-b border-slate-800 bg-slate-950/95 backdrop-blur-sm"
              >
                {/* Sticky Top-Left Corner Gutter */}
                <div className="sticky left-0 z-50 w-[64px] sm:w-[76px] shrink-0 flex items-center justify-center border-r border-slate-800/80 bg-slate-950">
                  <span className="text-[10px] font-mono font-bold text-slate-500 tabular-nums">
                    {String(axisStartHour).padStart(2, '0')}:00
                  </span>
                </div>

                {/* Day Column Headers */}
                <div className="flex-1 flex">
                  {columns.map((col, idx) => {
                    const isSelectedCol = Boolean(splitMode && selectedDate === col.dayStr);
                    return (
                      <button
                        key={col.dayStr}
                        type="button"
                        onClick={() => onSelectDayForList(col.dayStr)}
                        className={cn(
                          'flex-1 min-w-0 py-1.5 flex items-center justify-center hover:bg-slate-800/45 transition-colors cursor-pointer text-left',
                          splitMode ? 'px-1 gap-1' : 'px-2 gap-1.5',
                          idx > 0 && 'border-l border-slate-800/70',
                          col.isToday && 'bg-indigo-500/[0.08]',
                          isSelectedCol && 'ring-1 ring-inset ring-indigo-500/50 bg-indigo-500/[0.12]'
                        )}
                        title={
                          splitMode
                            ? `Show ${col.dayStr} in side list`
                            : `Open ${col.dayStr} in List view`
                        }
                      >
                        <span
                          className={cn(
                            splitMode ? 'text-base font-black tabular-nums leading-none' : 'text-lg sm:text-xl font-black tabular-nums leading-none',
                            col.isToday
                              ? cn(
                                  'inline-flex items-center justify-center rounded-lg bg-indigo-600 text-white-pure shadow-sm',
                                  splitMode ? 'w-6 h-6 text-sm' : 'w-8 h-8 text-base'
                                )
                              : 'text-slate-100'
                          )}
                        >
                          {col.dayNum}
                        </span>
                        <div className="min-w-0 leading-tight">
                          <div
                            className={cn(
                              'text-[11px] font-bold uppercase tracking-wide',
                              col.isToday ? 'ld-indigo' : 'text-slate-300'
                            )}
                          >
                            {col.weekdayShort}
                          </div>
                          <div className="text-[11px] font-mono font-semibold text-slate-400 tabular-nums truncate">
                            {col.totalMinutes > 0 ? formatMinutesCompact(col.totalMinutes) : '0m'}
                          </div>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* 24h Time Grid */}
              <div className="flex relative" style={{ height: `${gridHeight}px` }}>
                {/* Sticky Left Hour Labels Gutter */}
                <div className="sticky left-0 z-30 w-[64px] sm:w-[76px] shrink-0 border-r border-slate-800/80 bg-slate-900">
                  {axisTicks.map((tick) => (
                    <div
                      key={tick.offsetMin}
                      style={{ top: `${(tick.offsetMin / 60) * pxPerHour}px` }}
                      className="absolute inset-x-0 pr-2 flex items-start justify-end pointer-events-none"
                    >
                      <span
                        className={cn(
                          '-translate-y-1/2 font-mono tabular-nums whitespace-nowrap',
                          tick.isMidnightSeam
                            ? 'text-[10px] font-extrabold ld-indigo'
                            : tick.isHour
                            ? 'text-[10px] font-semibold text-slate-400'
                            : 'text-[9px] font-medium text-slate-500'
                        )}
                      >
                        {tick.label}
                      </span>
                    </div>
                  ))}
                </div>

                {/* Day Columns */}
                <div ref={columnsContainerRef} className="flex-1 flex relative">
                  {columns.map((col, colIdx) => {
                    const nowWithinCol =
                      nowMs >= col.dayStartMs && nowMs < col.dayStartMs + 24 * 60 * 60_000;
                    const nowOffsetPx = nowWithinCol
                      ? ((nowMs - col.dayStartMs) / 3_600_000) * pxPerHour
                      : -1;

                    return (
                      <div
                        key={col.dayStr}
                        ref={(el) => {
                          if (el) columnElMapRef.current.set(col.dayStr, el);
                          else columnElMapRef.current.delete(col.dayStr);
                        }}
                        onPointerMove={(ev) => {
                          if (ev.pointerType === 'touch') {
                            const active = touchLongPressRef.current;
                            if (
                              active &&
                              active.pointerId === ev.pointerId &&
                              Math.hypot(ev.clientX - active.startX, ev.clientY - active.startY) > 8
                            ) {
                              cancelTouchLongPress();
                            }
                            return;
                          }
                          if (isDraggingAny || selectedBlock || createDraft || contextMenu) {
                            if (hoveredGap) setHoveredGap(null);
                            return;
                          }
                          const target = ev.target as HTMLElement;
                          if (target.closest('[data-cal-block="true"]')) {
                            if (hoveredGap) setHoveredGap(null);
                            return;
                          }
                          if (target.closest('[data-cal-gap-fill="true"]')) return;
                          const rect = ev.currentTarget.getBoundingClientRect();
                          const relY = Math.max(0, Math.min(rect.height, ev.clientY - rect.top));
                          const hoverMin = (relY / pxPerHour) * 60;
                          const gap = findCalendarGapAtMinute(col.blocks, hoverMin, {
                            snapStepMin,
                          });
                          if (
                            gap &&
                            gap.boundedBoth &&
                            gap.endMin - gap.startMin >= 1 &&
                            gap.endMin - gap.startMin <= 480
                          ) {
                            setHoveredGap((prev) =>
                              prev &&
                              prev.dayStr === col.dayStr &&
                              prev.startMin === gap.startMin &&
                              prev.endMin === gap.endMin
                                ? prev
                                : {
                                    dayStr: col.dayStr,
                                    dayStartMs: col.dayStartMs,
                                    startMin: gap.startMin,
                                    endMin: gap.endMin,
                                  }
                            );
                          } else if (hoveredGap) {
                            setHoveredGap(null);
                          }
                        }}
                        onPointerUp={() => cancelTouchLongPress()}
                        onPointerCancel={() => cancelTouchLongPress()}
                        onPointerLeave={() => {
                          cancelTouchLongPress();
                          setHoveredGap((cur) => (cur?.dayStr === col.dayStr ? null : cur));
                        }}
                        onPointerDown={(ev) => {
                          if (ev.button !== 0) return;
                          const target = ev.target as HTMLElement;
                          if (
                            target.closest('[data-cal-block="true"]') ||
                            target.closest('[data-cal-gap-fill="true"]')
                          ) {
                            return;
                          }
                          const colEl = ev.currentTarget;
                          const rect = colEl.getBoundingClientRect();
                          const relY = Math.max(0, Math.min(rect.height, ev.clientY - rect.top));
                          const { minute: snapped } = snapMinuteToNeighbors(
                            (relY / pxPerHour) * 60,
                            col.blocks,
                            { snapStepMin, pxPerHour }
                          );

                          // On touch devices, preserve smooth vertical scrolling and use a
                          // stationary long-press to create a block or fill the tapped gap.
                          if (ev.pointerType === 'touch') {
                            cancelTouchLongPress();
                            const startX = ev.clientX;
                            const startY = ev.clientY;
                            const pointerId = ev.pointerId;
                            const colDayStr = col.dayStr;
                            const colDayStartMs = col.dayStartMs;
                            const colBlocks = col.blocks;
                            const timerId = window.setTimeout(() => {
                              touchLongPressRef.current = null;
                              if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
                                navigator.vibrate(12);
                              }
                              const gap = findCalendarGapAtMinute(colBlocks, snapped, {
                                snapStepMin,
                                fallbackDurationMin: 30,
                              });
                              const startMin =
                                gap && gap.boundedBoth && gap.endMin - gap.startMin <= 240
                                  ? gap.startMin
                                  : Math.min(23 * 60 + 45, snapped);
                              const endMin =
                                gap && gap.boundedBoth && gap.endMin - gap.startMin <= 240
                                  ? gap.endMin
                                  : Math.min(24 * 60, startMin + 30);
                              openCreateDraftForSpan(
                                colDayStr,
                                colDayStartMs,
                                startMin,
                                endMin,
                                colEl
                              );
                            }, 380);
                            touchLongPressRef.current = { timerId, pointerId, startX, startY };
                            return;
                          }

                          setContextMenu(null);
                          setSelectedBlock(null);
                          setCreateDraft(null);
                          setHoverCard(null);
                          setHoveredGap(null);
                          setSlotDrag({
                            dayStr: col.dayStr,
                            dayStartMs: col.dayStartMs,
                            anchorMin: snapped,
                            currentMin: snapped,
                            columnEl: colEl,
                          });
                        }}
                        onDoubleClick={(ev) => {
                          if (isTouchOrCompact) return;
                          const target = ev.target as HTMLElement;
                          if (
                            target.closest('[data-cal-block="true"]') ||
                            target.closest('[data-cal-gap-fill="true"]')
                          ) {
                            return;
                          }
                          const colEl = ev.currentTarget;
                          const rect = colEl.getBoundingClientRect();
                          const relY = Math.max(0, Math.min(rect.height, ev.clientY - rect.top));
                          const rawMin = (relY / pxPerHour) * 60;
                          const gap = findCalendarGapAtMinute(col.blocks, rawMin, {
                            snapStepMin,
                            fallbackDurationMin: 30,
                          });
                          const { minute: snapped } = snapMinuteToNeighbors(rawMin, col.blocks, {
                            snapStepMin,
                            pxPerHour,
                          });
                          const startMin =
                            gap && gap.boundedBoth && gap.endMin - gap.startMin <= 240
                              ? gap.startMin
                              : Math.min(23 * 60 + 30, snapped);
                          const endMin =
                            gap && gap.boundedBoth && gap.endMin - gap.startMin <= 240
                              ? gap.endMin
                              : Math.min(24 * 60, startMin + 30);
                          openCreateDraftForSpan(col.dayStr, col.dayStartMs, startMin, endMin, colEl);
                        }}
                        className={cn(
                          'flex-1 min-w-0 relative',
                          !isTouchOrCompact && 'cursor-crosshair',
                          colIdx > 0 && 'border-l border-slate-800/70',
                          col.isToday && 'bg-indigo-500/[0.028]'
                        )}
                      >
                        {minorGridStepMin && minorGridPeriodPx > 1 && (
                          <div
                            className="absolute inset-0 pointer-events-none"
                            style={{
                              backgroundImage: `repeating-linear-gradient(to bottom, transparent 0px, transparent ${minorGridPeriodPx - 1}px, rgba(148,163,184,0.12) ${minorGridPeriodPx - 1}px, rgba(148,163,184,0.12) ${minorGridPeriodPx}px)`,
                            }}
                          />
                        )}

                        {/* Hour & half-hour horizontal gridlines */}
                        {HOUR_OFFSETS.map((offset) => {
                          const clockHour = (axisStartHour + offset) % 24;
                          const isMidnightSeam =
                            axisStartHour > 0 && offset > 0 && clockHour === 0;
                          return (
                            <React.Fragment key={offset}>
                              {offset > 0 && (
                                <div
                                  style={{ top: `${offset * pxPerHour}px` }}
                                  className={cn(
                                    'absolute inset-x-0 pointer-events-none',
                                    isMidnightSeam
                                      ? 'border-t border-dashed border-indigo-500/45'
                                      : 'border-t border-slate-800/60'
                                  )}
                                />
                              )}
                              {pxPerHour >= 60 && (
                                <div
                                  style={{ top: `${(offset + 0.5) * pxPerHour}px` }}
                                  className="absolute inset-x-0 border-t border-dashed border-slate-800/30 pointer-events-none"
                                />
                              )}
                            </React.Fragment>
                          );
                        })}

                        {/* Current Time Line */}
                        {nowWithinCol && nowOffsetPx >= 0 && (
                          <div
                            style={{ top: `${nowOffsetPx}px` }}
                            className="absolute inset-x-0 z-20 pointer-events-none flex items-center"
                          >
                            <span className="w-2 h-2 rounded-full bg-indigo-500 -ml-1 shrink-0 shadow-sm" />
                            <div className="flex-1 h-[1.5px] bg-indigo-500/85" />
                          </div>
                        )}

                        {/* Bounded Empty-Gap Quick Fill Preview */}
                        {hoveredGap &&
                          hoveredGap.dayStr === col.dayStr &&
                          !activeGhostRange &&
                          !isDraggingAny &&
                          !selectedBlock &&
                          !contextMenu && (
                            <div
                              style={{
                                top: `${(hoveredGap.startMin / 60) * pxPerHour}px`,
                                height: `${Math.max(2, ((hoveredGap.endMin - hoveredGap.startMin) / 60) * pxPerHour)}px`,
                              }}
                              className="absolute left-1 right-1 z-[25] rounded-lg border border-dashed border-indigo-500/45 bg-indigo-500/[0.06] pointer-events-none flex items-center justify-center"
                            >
                              <button
                                type="button"
                                data-cal-gap-fill="true"
                                onClick={(ev) => {
                                  ev.stopPropagation();
                                  openCreateDraftForSpan(
                                    hoveredGap.dayStr,
                                    hoveredGap.dayStartMs,
                                    hoveredGap.startMin,
                                    hoveredGap.endMin,
                                    ev.currentTarget
                                  );
                                }}
                                className="pointer-events-auto inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-slate-900/95 hover:bg-indigo-600/15 border border-indigo-500/45 text-[10px] font-semibold ld-indigo shadow-md whitespace-nowrap transition-colors cursor-pointer tabular-nums"
                                title={`Fill exact gap ${minutesToHHMM(axisStartHour * 60 + hoveredGap.startMin)}–${minutesToHHMM(axisStartHour * 60 + hoveredGap.endMin)}`}
                              >
                                <Plus size={10} className="shrink-0" />
                                <span>
                                  Fill gap · {formatMinutesCompact(hoveredGap.endMin - hoveredGap.startMin)}
                                </span>
                              </button>
                            </div>
                          )}

                        {/* Empty-Slot Ghost Draft Preview + Floating Pill Above Finger */}
                        {activeGhostRange && activeGhostRange.dayStr === col.dayStr && (
                          <div
                            ref={ghostSlotRef}
                            style={{
                              top: `${(activeGhostRange.startMin / 60) * pxPerHour}px`,
                              height: `${Math.max(
                                20,
                                ((activeGhostRange.endMin - activeGhostRange.startMin) / 60) *
                                  pxPerHour
                              )}px`,
                            }}
                            className="absolute left-1 right-1 z-20 rounded-lg bg-indigo-500/20 border border-indigo-500/80 px-2 py-0.5 pointer-events-none flex items-start justify-between"
                          >
                            {slotDrag && (
                              <div className="absolute -top-7 left-1/2 -translate-x-1/2 whitespace-nowrap px-2 py-0.5 rounded-full bg-indigo-600 text-white text-[10px] font-mono font-bold tabular-nums shadow-lg">
                                {minutesToHHMM(axisStartHour * 60 + activeGhostRange.startMin)} –{' '}
                                {minutesToHHMM(axisStartHour * 60 + activeGhostRange.endMin)} ·{' '}
                                {formatMinutesCompact(
                                  activeGhostRange.endMin - activeGhostRange.startMin
                                )}
                              </div>
                            )}
                            <span className="text-[10px] font-mono font-bold ld-indigo tabular-nums">
                              {minutesToHHMM(axisStartHour * 60 + activeGhostRange.startMin)} –{' '}
                              {minutesToHHMM(axisStartHour * 60 + activeGhostRange.endMin)}
                            </span>
                            <span className="text-[10px] font-mono font-bold ld-indigo tabular-nums">
                              {formatMinutesCompact(
                                activeGhostRange.endMin - activeGhostRange.startMin
                              )}
                            </span>
                          </div>
                        )}

                        {/* Floating Drag Time Pill (Move / Resize, positioned above block so finger never covers it) */}
                        {activeDragBadge &&
                          activeDragBadge.endMs > col.dayStartMs &&
                          activeDragBadge.startMs < col.dayStartMs + 24 * 60 * 60_000 && (
                            <div
                              style={{
                                top: `${Math.max(
                                  24,
                                  ((Math.max(activeDragBadge.startMs, col.dayStartMs) - col.dayStartMs) /
                                    3_600_000) *
                                    pxPerHour
                                )}px`,
                              }}
                              className="absolute left-1/2 -translate-x-1/2 -translate-y-full -mt-1.5 z-[29] pointer-events-none whitespace-nowrap px-2.5 py-1 rounded-full bg-indigo-600 text-white text-[10.5px] font-mono font-bold tabular-nums shadow-xl border border-indigo-400/50"
                            >
                              {activeDragBadge.label}
                            </div>
                          )}

                        {/* Magnetic Neighbor Edge Snap Guide Line */}
                        {resizeDraft?.moved &&
                          resizeDraft.snappedEdgeMs !== null &&
                          resizeDraft.snappedEdgeMs >= col.dayStartMs &&
                          resizeDraft.snappedEdgeMs <= col.dayStartMs + 24 * 60 * 60_000 && (
                            <div
                              style={{
                                top: `${((resizeDraft.snappedEdgeMs - col.dayStartMs) / 3_600_000) * pxPerHour}px`,
                              }}
                              className="absolute inset-x-0 z-[28] pointer-events-none -translate-y-1/2 flex items-center"
                            >
                              <span className="ml-1 px-1.5 py-0.5 rounded bg-indigo-600 text-white text-[9.5px] font-mono font-bold leading-none tabular-nums shadow-sm shrink-0">
                                {formatIsoToHHMM(new Date(resizeDraft.snappedEdgeMs).toISOString())}
                              </span>
                              <div className="flex-1 h-[2px] bg-indigo-500 shadow-[0_0_6px_rgba(99,102,241,0.65)]" />
                            </div>
                          )}

                        {/* Positioned Time Blocks */}
                        {col.blocks.map((block) => {
                          const cat = block.entry.categoryId
                            ? catMap.get(block.entry.categoryId)
                            : undefined;
                          const tag = block.entry.tagId
                            ? tagMap.get(block.entry.tagId)
                            : undefined;
                          const tone = getCalendarTone(cat?.color);
                          const dungeonName = block.entry.dungeonId
                            ? dungeonNameMap.get(block.entry.dungeonId)
                            : undefined;
                          const blockKind = getLedgerEntryKind(block.entry);
                          const isLiveTimer = isLiveTimerLedgerEntry(block.entry);
                          const displayEvent = dungeonName || block.entry.event;
                          const isSelected = selectedBlock?.entryId === block.entry.id;
                          const isActiveDrag =
                            (resizeDraft?.entryId === block.entry.id && resizeDraft.moved) ||
                            (moveDraft?.entryId === block.entry.id && moveDraft.moved);

                          const entryCatKey = block.entry.categoryId ?? '__uncat__';
                          const isFilteredOut = Boolean(
                            (filterCatKey && filterCatKey !== entryCatKey) ||
                              (filterFocusOnly && blockKind !== 'focus')
                          );

                          const boxHeight = Math.max(19, block.visualHeightPx - 1);
                          const isUltraCompact = boxHeight < 29;
                          const isMedium = boxHeight >= 29 && boxHeight < 58;
                          const isTall = boxHeight >= 58;

                          const catLabel = cat ? cat.name : 'Uncategorized';
                          const durationLabel = formatMinutesCompact(block.totalEntryMin);

                          return (
                            <div
                              key={block.sliceId}
                              data-cal-block="true"
                              data-entry-id={block.entry.id}
                              onPointerDown={(ev) => {
                                if (ev.pointerType === 'touch') return;
                                if (ev.button !== 0 || block.isLive || isLiveTimer) return;
                                const target = ev.target as HTMLElement;
                                if (target.closest('[data-cal-action="true"]')) return;
                                const sMs = new Date(block.entry.startedAt).getTime();
                                const eMs = block.entry.endedAt
                                  ? new Date(block.entry.endedAt).getTime()
                                  : nowMs;
                                setHoverCard(null);
                                setContextMenu(null);
                                setMoveDraft({
                                  entryId: block.entry.id,
                                  origStartMs: sMs,
                                  origEndMs: eMs,
                                  durationMs: Math.max(60_000, eMs - sMs),
                                  origColIdx: colIdx,
                                  startClientX: ev.clientX,
                                  startClientY: ev.clientY,
                                  previewStartMs: sMs,
                                  previewEndMs: eMs,
                                  moved: false,
                                });
                              }}
                              onClick={(ev) => {
                                ev.stopPropagation();
                                setContextMenu(null);
                                if (isLiveTimer) {
                                  onClickLiveEntry?.(ev.currentTarget);
                                  return;
                                }
                                openBlockPopover(block, ev.currentTarget);
                              }}
                              onContextMenu={(ev) => {
                                ev.preventDefault();
                                ev.stopPropagation();
                                if (isLiveTimer) {
                                  onClickLiveEntry?.(ev.currentTarget);
                                  return;
                                }
                                setHoverCard(null);
                                setHoveredGap(null);
                                setSelectedBlock(null);
                                setEditForm(null);
                                setCreateDraft(null);
                                setContextMenu({
                                  block,
                                  colDayStr: col.dayStr,
                                  x: ev.clientX,
                                  y: ev.clientY,
                                });
                              }}
                              onMouseEnter={(ev) => {
                                if (
                                  isTouchOrCompact ||
                                  isDraggingAny ||
                                  selectedBlock ||
                                  createDraft ||
                                  contextMenu
                                ) {
                                  return;
                                }
                                setHoverCard({
                                  block,
                                  rect: ev.currentTarget.getBoundingClientRect(),
                                });
                              }}
                              onMouseLeave={() => {
                                setHoverCard((cur) =>
                                  cur?.block.sliceId === block.sliceId ? null : cur
                                );
                              }}
                              style={{
                                top: `${block.topPx + 0.5}px`,
                                height: `${boxHeight}px`,
                                left: `calc(${block.leftPct}% + 2px)`,
                                width: `calc(${block.widthPct}% - 4px)`,
                              }}
                              className={cn(
                                'cal-block group absolute z-10 border overflow-hidden transition-[opacity,filter,box-shadow]',
                                `cal-tone-${tone.key}`,
                                isLiveTimer
                                  ? 'cal-block-live cursor-default'
                                  : 'cursor-grab active:cursor-grabbing',
                                block.continuesBefore && block.continuesAfter
                                  ? 'rounded-none'
                                  : block.continuesBefore
                                  ? 'rounded-b-lg rounded-t-xs'
                                  : block.continuesAfter
                                  ? 'rounded-t-lg rounded-b-xs'
                                  : 'rounded-lg',
                                isFilteredOut && 'opacity-20 saturate-50',
                                isSelected && 'cal-block-selected z-[25] shadow-md opacity-100',
                                isActiveDrag &&
                                  'cal-block-selected z-[25] shadow-xl opacity-95 cursor-grabbing',
                                !isSelected && !isActiveDrag && 'hover:z-[15]'
                              )}
                            >
                              {/* Top Resize Handle */}
                              {!block.continuesBefore && !isLiveTimer && (
                                <div
                                  data-cal-action="true"
                                  onPointerDown={(ev) => {
                                    ev.stopPropagation();
                                    setHoverCard(null);
                                    if (
                                      ev.pointerType === 'touch' &&
                                      typeof navigator !== 'undefined' &&
                                      typeof navigator.vibrate === 'function'
                                    ) {
                                      navigator.vibrate(12);
                                    }
                                    const sMs = new Date(block.entry.startedAt).getTime();
                                    const eMs = block.entry.endedAt
                                      ? new Date(block.entry.endedAt).getTime()
                                      : nowMs;
                                    setResizeDraft({
                                      entryId: block.entry.id,
                                      edge: 'top',
                                      origStartMs: sMs,
                                      origEndMs: eMs,
                                      startClientY: ev.clientY,
                                      previewStartMs: sMs,
                                      previewEndMs: eMs,
                                      snappedEdgeMs: null,
                                      moved: false,
                                    });
                                  }}
                                  className={cn(
                                    'absolute top-0 inset-x-0 cursor-ns-resize z-20',
                                    isTouchOrCompact ? 'h-2.5 touch-none' : 'h-1.5'
                                  )}
                                  title="Drag to adjust start time"
                                />
                              )}

                              {/* Live Timer Badge */}
                              {isLiveTimer && !isUltraCompact && (
                                <span className="cal-block-chip absolute top-1 right-1 z-20 px-1.5 py-0.5 rounded text-[8.5px] font-bold uppercase tracking-wider leading-none pointer-events-none">
                                  {block.isLive ? 'Live' : 'Pending'}
                                </span>
                              )}

                              {/* Tablet/Mobile-only Block Action Menu Trigger (never shown on desktop) */}
                              {isTouchOrCompact && !isActiveDrag && !isLiveTimer && boxHeight >= 24 && (
                                <button
                                  type="button"
                                  data-cal-action="true"
                                  onPointerDown={(ev) => ev.stopPropagation()}
                                  onClick={(ev) => {
                                    ev.stopPropagation();
                                    const rect = ev.currentTarget.getBoundingClientRect();
                                    setHoverCard(null);
                                    setHoveredGap(null);
                                    setSelectedBlock(null);
                                    setEditForm(null);
                                    setCreateDraft(null);
                                    setContextMenu({
                                      block,
                                      colDayStr: col.dayStr,
                                      x: rect.left,
                                      y: rect.bottom + 4,
                                    });
                                  }}
                                  className="cal-block-chip absolute top-1 right-1 z-20 w-6 h-6 rounded-md flex items-center justify-center cursor-pointer transition-colors"
                                  title="Block actions"
                                  aria-label="Block actions"
                                >
                                  <MoreHorizontal size={12} />
                                </button>
                              )}

                              {/* Desktop 1-Click Quick Resume Button on Hover (for blocks >= 32px) */}
                              {!isTouchOrCompact &&
                                onResumeEntry &&
                                !isUltraCompact &&
                                !isActiveDrag &&
                                !isLiveTimer && (
                                  <button
                                    type="button"
                                    data-cal-action="true"
                                    onClick={(ev) => {
                                      ev.stopPropagation();
                                      onResumeEntry({
                                        event: displayEvent,
                                        categoryId: block.entry.categoryId,
                                        tagId: block.entry.tagId,
                                        dungeonId: block.entry.dungeonId,
                                      });
                                    }}
                                    className="cal-block-chip absolute top-1 right-1 z-20 w-5 h-5 rounded-md flex items-center justify-center opacity-0 group-hover:opacity-100 focus:opacity-100 transition-opacity cursor-pointer"
                                    title="Continue in Stopwatch"
                                    aria-label="Continue in Stopwatch"
                                  >
                                    <Play size={10} fill="currentColor" />
                                  </button>
                                )}

                              {/* Live Drag Time Pill */}
                              {isActiveDrag && (
                                <div className="cal-block-chip absolute top-0.5 right-1 z-30 px-1.5 py-0.5 rounded text-[9.5px] font-mono font-bold tabular-nums pointer-events-none">
                                  {formatIsoToHHMM(block.entry.startedAt)}–
                                  {formatIsoToHHMM(block.entry.endedAt)}
                                </div>
                              )}

                              {/* Adaptive Block Inner Layout */}
                              <div
                                className={cn(
                                  'h-full w-full flex flex-col justify-between pointer-events-none',
                                  isUltraCompact
                                    ? 'pl-2 pr-1.5 py-0 justify-center'
                                    : 'pl-2.5 pr-2 py-1'
                                )}
                              >
                                {isUltraCompact ? (
                                  <div className="flex items-center gap-1 min-w-0 text-[10.5px] leading-none">
                                    {block.isLive && (
                                      <span className="w-1.5 h-1.5 rounded-full bg-current animate-pulse shrink-0" />
                                    )}
                                    {blockKind === 'pause' && (
                                      <Pause size={9} className="shrink-0 opacity-90" />
                                    )}
                                    {blockKind === 'rest' && (
                                      <Coffee size={9} className="shrink-0 opacity-90" />
                                    )}
                                    {dungeonName && blockKind === 'focus' && (
                                      <Sword size={9} className="shrink-0 opacity-90" />
                                    )}
                                    <span className="font-bold truncate">{displayEvent}</span>
                                    <span className="opacity-70 shrink-0">·</span>
                                    <span className="opacity-80 truncate shrink">{catLabel}</span>
                                  </div>
                                ) : isMedium ? (
                                  <div className="min-w-0 space-y-0.5 pr-4">
                                    <div className="flex items-center gap-1 min-w-0">
                                      {block.isLive && (
                                        <span className="w-1.5 h-1.5 rounded-full bg-current animate-pulse shrink-0" />
                                      )}
                                      {blockKind === 'pause' && (
                                        <Pause size={10} className="shrink-0 opacity-90" />
                                      )}
                                      {blockKind === 'rest' && (
                                        <Coffee size={10} className="shrink-0 opacity-90" />
                                      )}
                                      {dungeonName && blockKind === 'focus' && (
                                        <Sword size={10} className="shrink-0 opacity-90" />
                                      )}
                                      <span className="text-[11px] font-bold leading-tight truncate">
                                        {displayEvent}
                                      </span>
                                    </div>
                                    <div className="text-[10px] leading-tight opacity-75 truncate">
                                      {catLabel}
                                      {tag ? ` · #${tag.name}` : ''}
                                    </div>
                                  </div>
                                ) : (
                                  <>
                                    <div className="min-w-0 space-y-0.5 pr-4">
                                      <div className="flex items-center gap-1 min-w-0">
                                        {block.isLive && (
                                          <span className="w-1.5 h-1.5 rounded-full bg-current animate-pulse shrink-0" />
                                        )}
                                        {blockKind === 'pause' && (
                                          <Pause size={10} className="shrink-0 opacity-90" />
                                        )}
                                        {blockKind === 'rest' && (
                                          <Coffee size={10} className="shrink-0 opacity-90" />
                                        )}
                                        {dungeonName && blockKind === 'focus' && (
                                          <Sword size={10} className="shrink-0 opacity-90" />
                                        )}
                                        <span className="text-[11.5px] font-bold leading-snug line-clamp-2 break-words">
                                          {displayEvent}
                                        </span>
                                      </div>
                                      <div className="text-[10.5px] leading-tight opacity-85 truncate flex items-center gap-1">
                                        <span className="truncate">{catLabel}</span>
                                        {tag && (
                                          <span className="opacity-85 truncate">· #{tag.name}</span>
                                        )}
                                      </div>
                                    </div>

                                    {isTall && (
                                      <div className="mt-auto pt-1 flex items-center justify-between gap-1 text-[10px] font-semibold opacity-90 tabular-nums">
                                        <span className="inline-flex items-center gap-1 truncate">
                                          <Clock size={10} className="shrink-0" />
                                          <span>{durationLabel}</span>
                                          {block.isLive && <span className="opacity-80">live</span>}
                                        </span>
                                        <span className="inline-flex items-center gap-1 shrink-0 opacity-85">
                                          {block.entry.output && <BookOpenCheck size={10} />}
                                          {tag && <TagIcon size={10} />}
                                        </span>
                                      </div>
                                    )}
                                  </>
                                )}
                              </div>

                              {/* Bottom Resize Handle */}
                              {!block.continuesAfter && !block.isLive && !isLiveTimer && (
                                <div
                                  data-cal-action="true"
                                  onPointerDown={(ev) => {
                                    ev.stopPropagation();
                                    setHoverCard(null);
                                    if (
                                      ev.pointerType === 'touch' &&
                                      typeof navigator !== 'undefined' &&
                                      typeof navigator.vibrate === 'function'
                                    ) {
                                      navigator.vibrate(12);
                                    }
                                    const sMs = new Date(block.entry.startedAt).getTime();
                                    const eMs = block.entry.endedAt
                                      ? new Date(block.entry.endedAt).getTime()
                                      : nowMs;
                                    setResizeDraft({
                                      entryId: block.entry.id,
                                      edge: 'bottom',
                                      origStartMs: sMs,
                                      origEndMs: eMs,
                                      startClientY: ev.clientY,
                                      previewStartMs: sMs,
                                      previewEndMs: eMs,
                                      snappedEdgeMs: null,
                                      moved: false,
                                    });
                                  }}
                                  className={cn(
                                    'absolute bottom-0 inset-x-0 cursor-ns-resize z-20',
                                    isTouchOrCompact ? 'h-2.5 touch-none' : 'h-1.5'
                                  )}
                                  title="Drag to adjust end time"
                                />
                              )}
                            </div>
                          );
                        })}
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Desktop Right-Side Floating Block Inspector (xl+, fine pointer, non-split — never squeezes grid) */}
        {showInspector && (
          <aside className="hidden xl:flex xl:flex-col absolute top-12 right-3 z-[80] w-[328px] max-h-[calc(100%-3.75rem)] overflow-y-auto custom-scrollbar gap-2">
            {selectedBlock && activeEditEntry && editForm
              ? renderEditBlockForm('inspector')
              : renderCreateBlockForm('inspector')}
            {selectedBlock && activeEditEntry && !isLiveTimerLedgerEntry(activeEditEntry) && (
              <div className="px-2.5 py-1 rounded-lg bg-slate-900/95 border border-slate-800 shadow-lg flex flex-wrap items-center justify-center gap-x-2 gap-y-0.5 text-[10px] font-mono text-slate-400">
                <span>↑/↓ block</span>
                <span>·</span>
                <span>Alt+↑/↓ ±15m</span>
                <span>·</span>
                <span>Del delete</span>
              </div>
            )}
          </aside>
        )}
      </div>

      {/* Rich Floating Hover Tooltip (portal, never clipped by scroll container) */}
      {hoverCard &&
        !isDraggingAny &&
        !selectedBlock &&
        !createDraft &&
        !contextMenu &&
        createPortal(
          (() => {
            const { block, rect } = hoverCard;
            const cat = block.entry.categoryId ? catMap.get(block.entry.categoryId) : undefined;
            const tag = block.entry.tagId ? tagMap.get(block.entry.tagId) : undefined;
            const tone = getCalendarTone(cat?.color);
            const dungeonName = block.entry.dungeonId
              ? dungeonNameMap.get(block.entry.dungeonId)
              : undefined;
            const hoverKind = getLedgerEntryKind(block.entry);
            const displayEvent = dungeonName || block.entry.event;

            const cardWidth = 248;
            const preferRight = rect.right + 10 + cardWidth < window.innerWidth;
            const left = preferRight
              ? rect.right + 10
              : Math.max(8, rect.left - cardWidth - 10);
            const top = Math.max(12, Math.min(window.innerHeight - 150, rect.top));

            return (
              <div
                style={{ left: `${left}px`, top: `${top}px`, width: `${cardWidth}px` }}
                className="fixed z-[130] pointer-events-none rounded-xl bg-slate-900 border border-slate-700/80 shadow-2xl p-3 space-y-1.5"
              >
                <div className="flex items-start gap-2">
                  <span
                    className="w-1.5 self-stretch rounded-full shrink-0 mt-0.5"
                    style={{ backgroundColor: tone.bar }}
                  />
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex items-center gap-1.5 text-xs font-bold text-slate-100 leading-snug break-words">
                      {dungeonName && hoverKind === 'focus' && (
                        <Sword size={11} className="text-indigo-500 shrink-0" />
                      )}
                      {hoverKind === 'rest' && (
                        <Coffee size={11} className="text-emerald-500 shrink-0" />
                      )}
                      {hoverKind === 'pause' && (
                        <Pause size={11} className="text-amber-500 shrink-0" />
                      )}
                      <span className="truncate">{displayEvent}</span>
                    </div>
                    <div className="flex items-center justify-between gap-2 text-[11px] font-mono tabular-nums text-slate-400">
                      <span>
                        {formatIsoToHHMM(block.entry.startedAt)} –{' '}
                        {block.entry.endedAt ? formatIsoToHHMM(block.entry.endedAt) : 'now'}
                      </span>
                      <span className="font-bold text-slate-200">
                        {formatMinutesCompact(block.totalEntryMin)}
                      </span>
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-1.5 pt-1 border-t border-slate-800/80 text-[10.5px]">
                  <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-slate-800 text-slate-200 font-semibold">
                    <span
                      className="w-1.5 h-1.5 rounded-full"
                      style={{ backgroundColor: tone.bar }}
                    />
                    {cat ? cat.name : 'Uncategorized'}
                  </span>
                  {tag && (
                    <span className="px-1.5 py-0.5 rounded bg-slate-800 text-slate-300 font-semibold">
                      #{tag.name}
                    </span>
                  )}
                  {hoverKind !== 'focus' && (
                    <span
                      className={cn(
                        'inline-flex items-center gap-1 px-1.5 py-0.5 rounded font-semibold',
                        hoverKind === 'rest'
                          ? 'bg-emerald-500/15 ld-emerald'
                          : 'bg-amber-500/15 text-amber-500'
                      )}
                    >
                      {hoverKind === 'rest' ? <Coffee size={9.5} /> : <Pause size={9.5} />}
                      {hoverKind === 'rest' ? 'Rest' : 'Pause'}
                    </span>
                  )}
                </div>

                {block.entry.output && (
                  <div className="flex items-center gap-1 text-[10.5px] ld-indigo font-medium truncate">
                    <BookOpenCheck size={10} className="shrink-0" />
                    <span className="truncate">{block.entry.output}</span>
                  </div>
                )}
              </div>
            );
          })(),
          document.body
        )}

      {/* Block Right-Click Context Menu */}
      {contextMenu &&
        (() => {
          const { block, colDayStr, x, y } = contextMenu;
          const col = columns.find((c) => c.dayStr === colDayStr);
          const adjacent = col
            ? findAdjacentCalendarBlocks(col.blocks, block.entry.id, 15)
            : { prev: null, next: null };
          const dungeonName = block.entry.dungeonId
            ? dungeonNameMap.get(block.entry.dungeonId)
            : undefined;
          const displayEvent = dungeonName || block.entry.event;
          const prevLabel = adjacent.prev
            ? (adjacent.prev.entry.dungeonId && dungeonNameMap.get(adjacent.prev.entry.dungeonId)) ||
              adjacent.prev.entry.event
            : '';
          const nextLabel = adjacent.next
            ? (adjacent.next.entry.dungeonId && dungeonNameMap.get(adjacent.next.entry.dungeonId)) ||
              adjacent.next.entry.event
            : '';

          const ctxKind = getLedgerEntryKind(block.entry);
          const applyCtxKind = (nextKind: LedgerEntryKind) => {
            if (nextKind !== ctxKind) {
              if (onSetEntryKind) {
                onSetEntryKind(block.entry.id, nextKind);
              } else {
                onPatchEntry(block.entry.id, buildLedgerEntryKindPatch(block.entry, nextKind));
              }
            }
            setContextMenu(null);
          };

          return (
            <PopoverPortal
              anchorPoint={{ x, y }}
              onRequestClose={() => setContextMenu(null)}
              preferPlacement="below"
              showArrow={false}
              zIndexClassName="z-[10040]"
            >
              <div className="w-56 rounded-xl bg-slate-900 border border-slate-800 shadow-2xl overflow-hidden py-1">
                <div className="px-3 py-2 border-b border-slate-800/80">
                  <div className="text-xs font-semibold text-slate-100 truncate">
                    {displayEvent}
                  </div>
                  <div className="text-[10.5px] font-mono text-slate-500 tabular-nums mt-0.5">
                    {formatIsoToHHMM(block.entry.startedAt)}–
                    {block.entry.endedAt ? formatIsoToHHMM(block.entry.endedAt) : 'now'} ·{' '}
                    {formatMinutesCompact(block.totalEntryMin)}
                  </div>
                </div>

                {/* Quick Mode Switcher: Focus / Rest / Pause */}
                <div className="px-2 py-1.5 border-b border-slate-800/80">
                  <div className="grid grid-cols-3 gap-0.5 p-0.5 rounded-lg bg-slate-950/70 border border-slate-800">
                    {(
                      [
                        { key: 'focus', label: 'Focus', Icon: Target, tone: 'text-indigo-500' },
                        { key: 'rest', label: 'Rest', Icon: Coffee, tone: 'text-emerald-500' },
                        { key: 'pause', label: 'Pause', Icon: Pause, tone: 'text-amber-500' },
                      ] as const
                    ).map(({ key, label, Icon, tone }) => {
                      const active = ctxKind === key;
                      return (
                        <button
                          key={key}
                          type="button"
                          onClick={() => applyCtxKind(key)}
                          className={cn(
                            'h-6 rounded-md inline-flex items-center justify-center gap-1 text-[10.5px] font-semibold transition-colors cursor-pointer',
                            active
                              ? 'bg-slate-800 text-slate-100 ring-1 ring-slate-700/80'
                              : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800/40'
                          )}
                        >
                          <Icon size={10.5} className={active ? tone : 'text-slate-500'} />
                          <span>{label}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="p-1 space-y-0.5">
                  {onResumeEntry && (
                    <button
                      type="button"
                      onClick={() => {
                        onResumeEntry({
                          event: displayEvent,
                          categoryId: block.entry.categoryId,
                          tagId: block.entry.tagId,
                          dungeonId: block.entry.dungeonId,
                        });
                        setContextMenu(null);
                      }}
                      className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-xs font-medium text-slate-200 hover:bg-slate-800 hover:text-slate-100 transition-colors cursor-pointer"
                    >
                      <Play size={13} className="text-indigo-500 shrink-0" />
                      <span>Continue in Stopwatch</span>
                    </button>
                  )}

                  {onLocateEntryInList && (
                    <button
                      type="button"
                      onClick={() => {
                        onLocateEntryInList(block.entry.settlementDate, block.entry.id);
                        setContextMenu(null);
                      }}
                      className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-xs font-medium text-slate-200 hover:bg-slate-800 hover:text-slate-100 transition-colors cursor-pointer"
                    >
                      <List size={13} className="text-slate-400 shrink-0" />
                      <span>Locate in List</span>
                    </button>
                  )}

                  {onDuplicateEntry && (
                    <button
                      type="button"
                      onClick={() => {
                        onDuplicateEntry(block.entry.id);
                        setContextMenu(null);
                      }}
                      className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-xs font-medium text-slate-200 hover:bg-slate-800 hover:text-slate-100 transition-colors cursor-pointer"
                    >
                      <Copy size={13} className="text-slate-400 shrink-0" />
                      <span>Duplicate after</span>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => {
                      onSplitEntry(block.entry);
                      setContextMenu(null);
                    }}
                    className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-xs font-medium text-slate-200 hover:bg-slate-800 hover:text-slate-100 transition-colors cursor-pointer"
                  >
                    <Scissors size={13} className="text-amber-500 shrink-0" />
                    <span>Split interval</span>
                  </button>

                  {onMergeEntries && adjacent.prev && (
                    <button
                      type="button"
                      onClick={() => {
                        onMergeEntries([adjacent.prev!.entry.id, block.entry.id], {
                          preferredPrimaryId: adjacent.prev!.entry.id,
                          label: 'Merged with previous block',
                        });
                        setContextMenu(null);
                      }}
                      className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-xs font-medium text-slate-200 hover:bg-slate-800 hover:text-slate-100 transition-colors cursor-pointer text-left"
                      title={`Merge with "${prevLabel}"`}
                    >
                      <GitMerge size={13} className="text-indigo-500 shrink-0" />
                      <span className="truncate">Merge with previous</span>
                    </button>
                  )}

                  {onMergeEntries && adjacent.next && (
                    <button
                      type="button"
                      onClick={() => {
                        onMergeEntries([block.entry.id, adjacent.next!.entry.id], {
                          preferredPrimaryId: adjacent.next!.entry.id,
                          label: 'Merged with next block',
                        });
                        setContextMenu(null);
                      }}
                      className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-xs font-medium text-slate-200 hover:bg-slate-800 hover:text-slate-100 transition-colors cursor-pointer text-left"
                      title={`Merge with "${nextLabel}"`}
                    >
                      <GitMerge size={13} className="text-indigo-500 shrink-0" />
                      <span className="truncate">Merge with next</span>
                    </button>
                  )}

                  <div className="my-1 border-t border-slate-800/80" />

                  <button
                    type="button"
                    onClick={() => {
                      onDeleteEntry(block.entry.id);
                      setContextMenu(null);
                    }}
                    className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-xs font-medium text-rose-400 hover:bg-rose-500/15 transition-colors cursor-pointer"
                  >
                    <Trash2 size={13} className="shrink-0" />
                    <span>Delete block</span>
                  </button>
                </div>
              </div>
            </PopoverPortal>
          );
        })()}

      {/* Block Edit: Bottom Sheet (touch/compact) or PopoverPortal (lg..xl non-touch / splitMode) */}
      {selectedBlock && activeEditEntry && editForm && !useDockedInspector &&
        (isTouchOrCompact
          ? createPortal(
              <div
                className="fixed inset-0 z-[10020] flex flex-col justify-end bg-slate-950/60 backdrop-blur-[2px]"
                onClick={closeEditForm}
              >
                <div
                  className="w-full max-w-lg mx-auto max-h-[85dvh] overflow-y-auto custom-scrollbar rounded-t-3xl bg-slate-900 border-t border-slate-800 shadow-2xl pb-[max(1rem,env(safe-area-inset-bottom))]"
                  onClick={(e) => e.stopPropagation()}
                >
                  <div className="w-10 h-1 rounded-full bg-slate-700 mx-auto mt-2.5 mb-1.5" />
                  {renderEditBlockForm('sheet')}
                </div>
              </div>,
              document.body
            )
          : (
              <PopoverPortal
                anchorElement={selectedBlock.anchor}
                onRequestClose={closeEditForm}
                preferPlacement="below"
                showArrow={false}
              >
                {renderEditBlockForm('popover')}
              </PopoverPortal>
            ))}

      {/* New Calendar Block Creation: Bottom Sheet (touch/compact) or PopoverPortal (lg..xl non-touch / splitMode) */}
      {createDraft && createForm && !useDockedInspector &&
        (isTouchOrCompact
          ? createPortal(
              <div
                className="fixed inset-0 z-[10020] flex flex-col justify-end bg-slate-950/60 backdrop-blur-[2px]"
                onClick={closeCreateForm}
              >
                <div
                  className="w-full max-w-lg mx-auto max-h-[85dvh] overflow-y-auto custom-scrollbar rounded-t-3xl bg-slate-900 border-t border-slate-800 shadow-2xl pb-[max(1rem,env(safe-area-inset-bottom))]"
                  onClick={(e) => e.stopPropagation()}
                >
                  <div className="w-10 h-1 rounded-full bg-slate-700 mx-auto mt-2.5 mb-1.5" />
                  {renderCreateBlockForm('sheet')}
                </div>
              </div>,
              document.body
            )
          : (
              <PopoverPortal
                anchorElement={createDraft.anchorEl}
                onRequestClose={closeCreateForm}
                preferPlacement="below"
                showArrow={false}
              >
                {renderCreateBlockForm('popover')}
              </PopoverPortal>
            ))}
    </div>
  );
};
