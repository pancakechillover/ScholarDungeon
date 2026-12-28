import React from 'react';
import {
  AlertTriangle,
  BookOpenCheck,
  Check,
  Coffee,
  Pause,
  Play,
  Scissors,
  Sword,
  Target,
  Trash2,
} from 'lucide-react';
import type {
  Dungeon,
  LedgerCategory,
  LedgerEntry,
  MajorDungeon,
  Tag,
} from '../../types';
import {
  formatIsoToHHMM,
  formatMinutesCompact,
  type LedgerChainAnomaly,
} from '../../lib/ledgerUtils';
import { getLedgerEntryKind } from '../../lib/ledgerRewards';
import { getCalendarTone } from '../../lib/ledgerCalendar';
import { cn } from '../../lib/utils';
import { DurationText } from '../common/DurationText';
import { ExpeditionSelect, type ExpeditionSelection } from '../common/ExpeditionSelect';

export type LedgerListCellKey = 'time' | 'event' | 'note' | 'output';

export interface LedgerListRowActions {
  toggleRowSelection: (id: string, shiftKey: boolean) => void;
  setEditingTimeVal: (val: string) => void;
  setEditingTimeRowId: (id: string | null) => void;
  handleCommitTimeEdit: (entry: LedgerEntry) => void;
  stepListCell: (entryId: string, cell: LedgerListCellKey, dir: 1 | -1) => void;
  stepListRowSameCell: (entryId: string, cell: 'note' | 'output') => void;
  focusListCell: (entry: LedgerEntry, cell: LedgerListCellKey, anchor?: HTMLElement | null) => void;
  openLiveEntryControl: (anchor: HTMLElement) => void;
  toggleKindPicker: (entryId: string, anchor: HTMLElement) => void;
  toggleCategoryPicker: (entryId: string, anchor: HTMLElement) => void;
  handleBindEntryExpedition: (entry: LedgerEntry, selection: ExpeditionSelection) => void;
  setEditingEventVal: (val: string) => void;
  setEditingEventRowId: (id: string | null) => void;
  setEditingNoteVal: (val: string) => void;
  setEditingNoteRowId: (id: string | null) => void;
  setEditingOutputVal: (val: string) => void;
  setEditingOutputRowId: (id: string | null) => void;
  commitInlineTextEdit: (entry: LedgerEntry, field: 'event' | 'note' | 'output', rawVal: string) => void;
  markSkipInlineBlur: () => void;
  consumeSkipInlineBlur: () => boolean;
  onResumeEntry?: (payload: {
    event: string;
    categoryId?: string | null;
    tagId?: string;
    dungeonId?: string | null;
  }) => void;
  openSplitModal: (entry: LedgerEntry) => void;
  handleDeleteEntry: (id: string) => void;
}

export interface LedgerListRowProps {
  entry: LedgerEntry;
  isFirst: boolean;
  hasRowBelow: boolean;
  isLiveTimer: boolean;
  isLive: boolean;
  mins: number;
  cat: LedgerCategory | undefined;
  tag: Tag | undefined;
  dungeonName: string | undefined;
  canBindExpedition: boolean;
  dungeons: Dungeon[];
  majorDungeons: MajorDungeon[];
  timePerRoom: number;
  rowAnomaly: LedgerChainAnomaly | undefined;
  isSelected: boolean;
  isHighlighted: boolean;
  isKindPickerOpen: boolean;
  isEditingTime: boolean;
  isEditingEvent: boolean;
  isEditingNote: boolean;
  isEditingOutput: boolean;
  editingTimeVal: string;
  editingEventVal: string;
  editingNoteVal: string;
  editingOutputVal: string;
  hasResumeHandler: boolean;
  compact?: boolean;
  actionsRef: React.RefObject<LedgerListRowActions>;
}

export const LedgerListRow = React.memo<LedgerListRowProps>(({
  entry,
  isFirst,
  hasRowBelow,
  isLiveTimer,
  isLive,
  mins,
  cat,
  tag,
  dungeonName,
  canBindExpedition,
  dungeons,
  majorDungeons,
  timePerRoom,
  rowAnomaly,
  isSelected,
  isHighlighted,
  isKindPickerOpen,
  isEditingTime,
  isEditingEvent,
  isEditingNote,
  isEditingOutput,
  editingTimeVal,
  editingEventVal,
  editingNoteVal,
  editingOutputVal,
  hasResumeHandler,
  compact = false,
  actionsRef,
}) => {
  const catTone = getCalendarTone(cat?.color);
  const entryKind = getLedgerEntryKind(entry);
  const displayEvent = dungeonName || entry.event;

  return (
    <div
      data-ledger-entry-id={entry.id}
      className={cn(
        'group/row transition-colors px-4 flex items-stretch gap-2.5',
        !compact &&
          'sm:px-6 md:grid md:grid-cols-[20px_44px_16px_minmax(140px,1.6fr)_minmax(108px,0.95fr)_56px_68px] lg:grid-cols-[20px_44px_16px_minmax(140px,1.4fr)_minmax(108px,0.85fr)_minmax(140px,1.25fr)_54px_64px] xl:grid-cols-[20px_44px_16px_minmax(150px,1.4fr)_minmax(115px,0.85fr)_minmax(150px,1.25fr)_minmax(130px,1.05fr)_54px_64px] md:gap-x-3',
        isLiveTimer
          ? 'bg-indigo-500/[0.06]'
          : isHighlighted
            ? 'bg-indigo-500/15 ring-1 ring-inset ring-indigo-500/45'
            : isSelected
              ? 'bg-indigo-500/[0.06]'
              : 'hover:bg-slate-800/20'
      )}
    >
      {/* Col 0: Multi-select checkbox (or live indicator) */}
      <div className={cn('w-5 shrink-0 py-2.5 flex items-start justify-center pt-[13px]', !compact && 'md:w-auto')}>
        {isLiveTimer ? (
          <span
            className={cn(
              'w-2 h-2 rounded-full bg-indigo-500 mt-0.5',
              isLive && 'animate-pulse'
            )}
            title="Active timer entry"
          />
        ) : (
          <button
            type="button"
            onClick={(e) => actionsRef.current?.toggleRowSelection(entry.id, e.shiftKey)}
            className={cn(
              'w-3.5 h-3.5 rounded border flex items-center justify-center transition-all cursor-pointer',
              isSelected
                ? 'bg-indigo-600 border-indigo-600 text-white'
                : 'border-slate-700/80 hover:border-slate-500 opacity-50 group-hover/row:opacity-100'
            )}
            title="Select row (Shift+Click for range)"
            aria-label={`Select ${displayEvent}`}
          >
            {isSelected && <Check size={10} strokeWidth={3} />}
          </button>
        )}
      </div>

      {/* Col 1: Single Start Time Point (No Endtime) */}
      <div className={cn('w-11 shrink-0 py-2.5 flex items-start justify-end', !compact && 'md:w-auto')}>
        {isEditingTime ? (
          <input
            type="text"
            autoFocus
            value={editingTimeVal}
            onChange={(e) => actionsRef.current?.setEditingTimeVal(e.target.value)}
            onBlur={() => actionsRef.current?.handleCommitTimeEdit(entry)}
            onKeyDown={(e) => {
              if (e.key === 'Tab') {
                e.preventDefault();
                actionsRef.current?.handleCommitTimeEdit(entry);
                actionsRef.current?.stepListCell(entry.id, 'time', e.shiftKey ? -1 : 1);
                return;
              }
              if (e.key === 'Enter') actionsRef.current?.handleCommitTimeEdit(entry);
              if (e.key === 'Escape') actionsRef.current?.setEditingTimeRowId(null);
            }}
            className="w-12 bg-slate-950 border border-indigo-500 rounded-md px-1 py-0.5 text-[11px] font-mono font-bold text-slate-100 text-right focus:outline-none theme-caret"
          />
        ) : (
          <button
            type="button"
            onClick={(e) => actionsRef.current?.focusListCell(entry, 'time', e.currentTarget)}
            className="font-mono text-xs font-semibold text-slate-400 hover:text-indigo-500 tabular-nums leading-5 cursor-pointer transition-colors"
            title={
              isLiveTimer
                ? 'Click to control active timer & live notes'
                : 'Click to edit start time (Tab to move across columns)'
            }
          >
            {formatIsoToHHMM(entry.startedAt)}
          </button>
        )}
      </div>

      {/* Col 2: Continuous Vertical Timeline Line + Colored Node */}
      <div className="relative w-4 shrink-0 flex justify-center">
        {!isFirst && (
          <span className="absolute top-0 h-[20px] left-1/2 -translate-x-1/2 w-[1.5px] bg-slate-800" />
        )}
        {hasRowBelow && (
          <span className="absolute top-[20px] bottom-0 left-1/2 -translate-x-1/2 w-[1.5px] bg-slate-800" />
        )}
        <span
          style={{ backgroundColor: catTone.bar }}
          className={cn(
            'relative z-10 mt-[15px] w-2.5 h-2.5 rounded-full ring-[3px] ring-slate-900 shrink-0',
            isLive && 'animate-pulse'
          )}
        />
      </div>

      {/* Mobile/Compact Wrapper vs Tablet/Desktop Flat Grid Cells (md:contents) */}
      <div
        className={cn(
          'flex-1 min-w-0 py-2.5 flex flex-col gap-1.5',
          !compact && 'md:contents',
          hasRowBelow && (compact ? 'border-b border-slate-800/45' : 'border-b border-slate-800/45 md:border-b-0')
        )}
      >
        {/* Col 3: Task Name */}
        <div
          className={cn(
            'min-w-0',
            !compact && 'md:py-2.5 md:flex md:flex-col md:justify-center md:gap-0.5',
            hasRowBelow && !compact && 'md:border-b md:border-slate-800/45'
          )}
        >
          <div className="flex items-center gap-1.5 min-w-0 w-full">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                if (isLiveTimer) {
                  actionsRef.current?.openLiveEntryControl(e.currentTarget);
                  return;
                }
                actionsRef.current?.toggleKindPicker(entry.id, e.currentTarget);
              }}
              className={cn(
                'inline-flex items-center gap-1 rounded-md shrink-0 transition-colors cursor-pointer',
                entryKind === 'pause'
                  ? 'px-1.5 py-0.5 text-[10px] font-semibold bg-amber-500/12 text-amber-500 border border-amber-500/25 hover:bg-amber-500/20'
                  : entryKind === 'rest'
                    ? 'px-1.5 py-0.5 text-[10px] font-semibold bg-emerald-500/12 ld-emerald border border-emerald-500/25 hover:bg-emerald-500/20'
                    : isKindPickerOpen
                      ? 'p-1 bg-slate-800 ld-indigo'
                      : 'p-1 text-slate-500 hover:text-indigo-500 hover:bg-slate-800/70'
              )}
              title={
                isLiveTimer
                  ? 'Active timer entry — controlled from the top timer bar'
                  : `Mode: ${entryKind === 'focus' ? 'Focus' : entryKind === 'rest' ? 'Rest' : 'Pause'} — click to change`
              }
              aria-label={`Entry mode ${entryKind}`}
            >
              {entryKind === 'pause' ? (
                <>
                  <Pause size={10} className="shrink-0" />
                  <span>Pause</span>
                </>
              ) : entryKind === 'rest' ? (
                <>
                  <Coffee size={10} className="shrink-0" />
                  <span>Rest</span>
                </>
              ) : (
                <Target size={11} className="shrink-0" />
              )}
            </button>
            {isLiveTimer && dungeonName && (
              <span
                className="inline-flex items-center px-1 py-0.5 rounded-md shrink-0 text-indigo-500/85 ld-indigo"
                title={`Expedition: ${dungeonName}`}
              >
                <Sword size={11} className="shrink-0" />
              </span>
            )}
            {canBindExpedition && !isLiveTimer && (
              <ExpeditionSelect
                dungeons={dungeons}
                majorDungeons={majorDungeons}
                includeCompleted
                selectedId={entry.dungeonId}
                clearOptionLabel="Misc / No Expedition"
                timePerRoom={timePerRoom}
                panelWidth={360}
                onSelect={(selection) => actionsRef.current?.handleBindEntryExpedition(entry, selection)}
                renderTrigger={({ open, toggle, triggerRef }) => (
                  <button
                    ref={triggerRef}
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      toggle();
                    }}
                    className={cn(
                      'inline-flex items-center gap-0.5 px-1 py-0.5 rounded-md shrink-0 transition-colors cursor-pointer',
                      dungeonName
                        ? open
                          ? 'bg-indigo-500/15 ld-indigo'
                          : 'text-indigo-500/85 hover:bg-indigo-500/10 ld-indigo'
                        : open
                          ? 'bg-slate-800 text-slate-200'
                          : 'text-slate-500 hover:bg-slate-800/70 hover:text-slate-200'
                    )}
                    title={dungeonName ? `Expedition: ${dungeonName}` : 'Bind Expedition'}
                    aria-label={dungeonName ? `Expedition ${dungeonName}` : 'Bind Expedition'}
                  >
                    <Sword size={11} className="shrink-0" />
                    {!dungeonName && (
                      <span className="hidden xl:inline text-[10px] font-semibold">Bind</span>
                    )}
                  </button>
                )}
              />
            )}
            {isEditingEvent && !dungeonName ? (
              <input
                type="text"
                autoFocus
                value={editingEventVal}
                onChange={(e) => actionsRef.current?.setEditingEventVal(e.target.value)}
                onBlur={() => {
                  if (actionsRef.current?.consumeSkipInlineBlur()) return;
                  actionsRef.current?.commitInlineTextEdit(entry, 'event', editingEventVal);
                }}
                onKeyDown={(e) => {
                  if (e.nativeEvent.isComposing) return;
                  if (e.key === 'Tab') {
                    e.preventDefault();
                    actionsRef.current?.markSkipInlineBlur();
                    actionsRef.current?.commitInlineTextEdit(entry, 'event', editingEventVal);
                    actionsRef.current?.stepListCell(entry.id, 'event', e.shiftKey ? -1 : 1);
                    return;
                  }
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    actionsRef.current?.markSkipInlineBlur();
                    actionsRef.current?.commitInlineTextEdit(entry, 'event', editingEventVal);
                    return;
                  }
                  if (e.key === 'Escape') {
                    actionsRef.current?.markSkipInlineBlur();
                    actionsRef.current?.setEditingEventRowId(null);
                  }
                }}
                className="w-full bg-slate-950 border border-indigo-500 rounded-md px-2 py-0.5 text-sm font-semibold text-slate-100 focus:outline-none theme-caret"
              />
            ) : dungeonName ? (
              <span
                className="text-left text-sm font-semibold leading-5 text-slate-100 truncate"
                title={dungeonName}
              >
                {displayEvent}
              </span>
            ) : (
              <button
                type="button"
                onClick={(e) => actionsRef.current?.focusListCell(entry, 'event', e.currentTarget)}
                className={cn(
                  'text-left text-sm font-semibold leading-5 hover:text-indigo-500 truncate transition-colors cursor-text',
                  entry.isPause ? 'text-slate-400 italic pr-1' : 'text-slate-100'
                )}
                title={
                  isLiveTimer ? 'Click to control active timer & live notes' : 'Click to rename task'
                }
              >
                {displayEvent}
              </button>
            )}
          </div>

          {/* Inline secondary Note/Output summary on iPad portrait (md) / Note+Output hidden columns */}
          {!compact && (entry.note || entry.output) && (
            <div className="hidden md:flex xl:hidden flex-wrap items-center gap-x-2.5 gap-y-0.5 pl-6 text-[11px] leading-tight min-w-0">
              {entry.note && (
                <button
                  type="button"
                  onClick={(e) => actionsRef.current?.focusListCell(entry, 'note', e.currentTarget)}
                  className="lg:hidden truncate text-slate-400 hover:text-slate-200 cursor-text max-w-full"
                  title={entry.note}
                >
                  {entry.note}
                </button>
              )}
              {entry.output && (
                <button
                  type="button"
                  onClick={(e) => actionsRef.current?.focusListCell(entry, 'output', e.currentTarget)}
                  className="inline-flex items-center gap-1 truncate ld-indigo hover:underline cursor-text max-w-full"
                  title={entry.output}
                >
                  <BookOpenCheck size={10} className="shrink-0 opacity-85" />
                  <span className="truncate">{entry.output}</span>
                </button>
              )}
            </div>
          )}
        </div>

        {/* Col 4: Category (& optional #Tag) */}
        <div
          className={cn(
            'min-w-0 flex items-center',
            !compact && 'md:py-2.5',
            hasRowBelow && !compact && 'md:border-b md:border-slate-800/45'
          )}
        >
          <button
            type="button"
            onClick={(e) => {
              if (isLiveTimer) {
                actionsRef.current?.openLiveEntryControl(e.currentTarget);
                return;
              }
              actionsRef.current?.toggleCategoryPicker(entry.id, e.currentTarget);
            }}
            className={cn(
              'inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md text-[11px] font-medium transition-colors cursor-pointer max-w-full',
              cat || tag
                ? 'text-slate-300 hover:text-slate-100 bg-slate-950 hover:bg-slate-800 border border-slate-800'
                : 'text-slate-500 hover:text-slate-200 hover:bg-slate-800/60'
            )}
            title="Click to assign Category & Tag"
          >
            {cat && (
              <span
                className="w-1.5 h-1.5 rounded-full shrink-0"
                style={{ backgroundColor: catTone.bar }}
              />
            )}
            <span className="truncate">
              {cat ? cat.name : 'Classify'}
              {tag ? ` · #${tag.name}` : ''}
            </span>
          </button>
        </div>

        {/* Col 5: Note (Goal / Think) — Inline Editable */}
        <div
          className={cn(
            'min-w-0 flex items-center',
            !compact &&
              (isEditingNote
                ? 'md:col-span-full md:order-last md:flex md:py-1.5 md:px-1 md:border-b md:border-slate-800/45 lg:col-span-1 lg:order-none lg:py-2.5 lg:px-0 lg:border-b-0'
                : 'md:hidden lg:flex lg:py-2.5'),
            hasRowBelow && !compact && 'lg:border-b lg:border-slate-800/45'
          )}
        >
          {isEditingNote ? (
            <input
              type="text"
              autoFocus
              value={editingNoteVal}
              onChange={(e) => actionsRef.current?.setEditingNoteVal(e.target.value)}
              onBlur={() => {
                if (actionsRef.current?.consumeSkipInlineBlur()) return;
                actionsRef.current?.commitInlineTextEdit(entry, 'note', editingNoteVal);
              }}
              onKeyDown={(e) => {
                if (e.nativeEvent.isComposing) return;
                if (e.key === 'Tab') {
                  e.preventDefault();
                  actionsRef.current?.markSkipInlineBlur();
                  actionsRef.current?.commitInlineTextEdit(entry, 'note', editingNoteVal);
                  actionsRef.current?.stepListCell(entry.id, 'note', e.shiftKey ? -1 : 1);
                  return;
                }
                if (e.key === 'Enter') {
                  e.preventDefault();
                  actionsRef.current?.markSkipInlineBlur();
                  actionsRef.current?.commitInlineTextEdit(entry, 'note', editingNoteVal);
                  actionsRef.current?.stepListRowSameCell(entry.id, 'note');
                  return;
                }
                if (e.key === 'Escape') {
                  actionsRef.current?.markSkipInlineBlur();
                  actionsRef.current?.setEditingNoteRowId(null);
                }
              }}
              placeholder="Goal or thoughts..."
              className="w-full bg-slate-950 border border-indigo-500 rounded-md px-2 py-0.5 text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none theme-caret"
            />
          ) : (
            <button
              type="button"
              onClick={(e) => actionsRef.current?.focusListCell(entry, 'note', e.currentTarget)}
              className={cn(
                'w-full text-left text-xs leading-5 truncate rounded px-1.5 py-0.5 -mx-1.5 hover:bg-slate-800/60 transition-colors cursor-text flex items-center gap-1.5',
                entry.note ? 'text-slate-300' : 'text-slate-600 hover:text-slate-400'
              )}
              title={
                isLiveTimer
                  ? 'Click to edit live Goal / Think / Output or control timer'
                  : entry.note || 'Click to add Goal / Think note (Enter for next row, Tab for Output)'
              }
            >
              <span className={cn('text-[10px] font-bold uppercase text-slate-500 shrink-0', !compact && 'lg:hidden')}>
                Note:
              </span>
              <span className="truncate">{entry.note || '—'}</span>
            </button>
          )}
        </div>

        {/* Col 6: Output (Deliverable) — Inline Editable */}
        <div
          className={cn(
            'min-w-0 flex items-center',
            !compact &&
              (isEditingOutput
                ? 'md:col-span-full md:order-last md:flex md:py-1.5 md:px-1 md:border-b md:border-slate-800/45 xl:col-span-1 xl:order-none xl:py-2.5 xl:px-0 xl:border-b-0'
                : 'md:hidden xl:flex xl:py-2.5'),
            hasRowBelow && !compact && 'xl:border-b xl:border-slate-800/45'
          )}
        >
          {isEditingOutput ? (
            <input
              type="text"
              autoFocus
              value={editingOutputVal}
              onChange={(e) => actionsRef.current?.setEditingOutputVal(e.target.value)}
              onBlur={() => {
                if (actionsRef.current?.consumeSkipInlineBlur()) return;
                actionsRef.current?.commitInlineTextEdit(entry, 'output', editingOutputVal);
              }}
              onKeyDown={(e) => {
                if (e.nativeEvent.isComposing) return;
                if (e.key === 'Tab') {
                  e.preventDefault();
                  actionsRef.current?.markSkipInlineBlur();
                  actionsRef.current?.commitInlineTextEdit(entry, 'output', editingOutputVal);
                  actionsRef.current?.stepListCell(entry.id, 'output', e.shiftKey ? -1 : 1);
                  return;
                }
                if (e.key === 'Enter') {
                  e.preventDefault();
                  actionsRef.current?.markSkipInlineBlur();
                  actionsRef.current?.commitInlineTextEdit(entry, 'output', editingOutputVal);
                  actionsRef.current?.stepListRowSameCell(entry.id, 'output');
                  return;
                }
                if (e.key === 'Escape') {
                  actionsRef.current?.markSkipInlineBlur();
                  actionsRef.current?.setEditingOutputRowId(null);
                }
              }}
              placeholder="Deliverable / output..."
              className="w-full bg-slate-950 border border-indigo-500 rounded-md px-2 py-0.5 text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none theme-caret"
            />
          ) : (
            <button
              type="button"
              onClick={(e) => actionsRef.current?.focusListCell(entry, 'output', e.currentTarget)}
              className={cn(
                'w-full text-left text-xs leading-5 truncate rounded px-1.5 py-0.5 -mx-1.5 hover:bg-slate-800/60 transition-colors cursor-text flex items-center gap-1',
                entry.output ? 'ld-indigo font-medium' : 'text-slate-600 hover:text-slate-400'
              )}
              title={
                isLiveTimer
                  ? 'Click to edit live Output or control timer'
                  : entry.output || 'Click to add Output (Enter for next row)'
              }
            >
              <span className={cn('text-[10px] font-bold uppercase text-slate-500 shrink-0', !compact && 'xl:hidden')}>
                Out:
              </span>
              {entry.output && <BookOpenCheck size={11} className="shrink-0 opacity-85" />}
              <span className="truncate">{entry.output || '—'}</span>
            </button>
          )}
        </div>

        {/* Col 7: Duration */}
        <div
          className={cn(
            'flex items-center justify-between font-mono text-xs font-semibold tabular-nums',
            !compact && 'md:justify-end md:py-2.5',
            hasRowBelow && !compact && 'md:border-b md:border-slate-800/45'
          )}
        >
          <div className="flex items-center gap-1">
            {rowAnomaly && (
              <span
                className={cn(
                  'shrink-0',
                  rowAnomaly.kind === 'gap' ? 'ld-amber' : 'ld-rose'
                )}
                title={
                  rowAnomaly.kind === 'gap'
                    ? `Duration (${formatMinutesCompact(rowAnomaly.recordedDurationMin)}) is ${formatMinutesCompact(rowAnomaly.diffMinutes)} shorter than the interval to the next entry (${formatMinutesCompact(rowAnomaly.spanToNextMin)}) — missing ${formatIsoToHHMM(rowAnomaly.gapStartIso)}–${formatIsoToHHMM(rowAnomaly.gapEndIso)}`
                    : `Duration (${formatMinutesCompact(rowAnomaly.recordedDurationMin)}) overlaps the next entry by ${formatMinutesCompact(rowAnomaly.diffMinutes)}`
                }
              >
                <AlertTriangle size={11} />
              </span>
            )}
            <span
              className={
                isLive
                  ? 'ld-indigo font-bold'
                  : rowAnomaly?.kind === 'gap'
                    ? 'ld-amber font-bold'
                    : rowAnomaly?.kind === 'overlap'
                      ? 'ld-rose font-bold'
                      : 'text-slate-300'
              }
            >
              <DurationText minutes={mins} />
            </span>
            {entry.estimated && (
              <span className="text-[10px] font-sans text-slate-500">split</span>
            )}
            {isLive && (
              <span className="text-[10px] font-sans ld-indigo">live</span>
            )}
          </div>

          {/* Mobile / Compact Actions */}
          <div className={cn('flex items-center gap-0.5', !compact && 'md:hidden')}>
            {isLiveTimer ? (
              <span className="px-1.5 py-0.5 rounded bg-indigo-500/15 ld-indigo text-[10px] font-sans font-bold uppercase tracking-wider">
                {isLive ? 'Live' : 'Pending'}
              </span>
            ) : (
              <>
                {hasResumeHandler && (
                  <button
                    type="button"
                    onClick={() =>
                      actionsRef.current?.onResumeEntry?.({
                        event: displayEvent,
                        categoryId: entry.categoryId,
                        tagId: entry.tagId,
                        dungeonId: entry.dungeonId,
                      })
                    }
                    className="p-1.5 rounded-md text-slate-500 hover:text-indigo-500 hover:bg-slate-800/70 transition-colors cursor-pointer"
                    title="Continue in Stopwatch"
                    aria-label="Continue activity"
                  >
                    <Play size={13} />
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => actionsRef.current?.openSplitModal(entry)}
                  className="p-1.5 rounded-md text-slate-500 hover:text-amber-500 hover:bg-slate-800/70 transition-colors cursor-pointer"
                  title="Split mixed block"
                  aria-label="Split block"
                >
                  <Scissors size={13} />
                </button>
                <button
                  type="button"
                  onClick={() => actionsRef.current?.handleDeleteEntry(entry.id)}
                  className="p-1.5 rounded-md text-slate-500 hover:text-rose-500 hover:bg-slate-800/70 transition-colors cursor-pointer"
                  title="Delete entry"
                  aria-label="Delete entry"
                >
                  <Trash2 size={13} />
                </button>
              </>
            )}
          </div>
        </div>

        {/* Col 8: Tablet/Desktop Actions */}
        <div
          className={cn(
            compact ? 'hidden' : 'hidden md:flex items-center justify-end gap-0.5 py-2.5',
            hasRowBelow && !compact && 'border-b border-slate-800/45'
          )}
        >
          {isLiveTimer ? (
            <span className="px-1.5 py-0.5 rounded bg-indigo-500/15 ld-indigo text-[10px] font-bold uppercase tracking-wider">
              {isLive ? 'Live' : 'Pending'}
            </span>
          ) : (
            <>
              {hasResumeHandler && (
                <button
                  type="button"
                  onClick={() =>
                    actionsRef.current?.onResumeEntry?.({
                      event: displayEvent,
                      categoryId: entry.categoryId,
                      tagId: entry.tagId,
                      dungeonId: entry.dungeonId,
                    })
                  }
                  className="p-1 rounded-md text-slate-500 hover:text-indigo-500 hover:bg-slate-800/70 transition-colors cursor-pointer"
                  title="Continue in Stopwatch"
                  aria-label="Continue activity"
                >
                  <Play size={13} />
                </button>
              )}
              <button
                type="button"
                onClick={() => actionsRef.current?.openSplitModal(entry)}
                className="p-1 rounded-md text-slate-500 hover:text-amber-500 hover:bg-slate-800/70 transition-colors cursor-pointer"
                title="Split mixed block"
                aria-label="Split block"
              >
                <Scissors size={13} />
              </button>
              <button
                type="button"
                onClick={() => actionsRef.current?.handleDeleteEntry(entry.id)}
                className="p-1 rounded-md text-slate-500 hover:text-rose-500 hover:bg-slate-800/70 transition-colors cursor-pointer"
                title="Delete entry"
                aria-label="Delete entry"
              >
                <Trash2 size={13} />
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
});

LedgerListRow.displayName = 'LedgerListRow';
