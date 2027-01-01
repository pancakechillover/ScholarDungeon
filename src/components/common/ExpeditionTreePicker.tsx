import React, { useState, useMemo, useEffect, useRef, useImperativeHandle, forwardRef } from 'react';
import { 
  Target, 
  ChevronRight, 
  ChevronDown, 
  Layers, 
  Search,
  Sparkles,
  Check,
  X,
  History
} from 'lucide-react';
import { Dungeon, MajorDungeon } from '../../types';
import { cn, getDungeonHierarchyStats, isDungeonRoutinePaused } from '../../lib/utils';
import {
  EXPANDED_MAJORS_KEY,
  EXPANDED_SUBS_KEY,
  EXPEDITION_EXPANSION_EVENT,
  areIdListsEqual,
  hasStoredExpandedIds,
  readExpandedIds,
  writeExpandedIds,
  type ExpeditionExpansionEventDetail,
} from '../../lib/expeditionExpansion';

type PickerFilterMode = 'all' | 'active' | 'recent';

const PICKER_MODE_KEY = 'sd_expedition_picker_mode';
const PICKER_RECENT_KEY = 'sd_expedition_picker_recent';
const MAX_RECENT_EXPEDITIONS = 12;

function readPickerMode(): PickerFilterMode {
  try {
    const raw = localStorage.getItem(PICKER_MODE_KEY);
    if (raw === 'all' || raw === 'active' || raw === 'recent') return raw;
  } catch {}
  return 'active';
}

function writePickerMode(mode: PickerFilterMode) {
  try {
    localStorage.setItem(PICKER_MODE_KEY, mode);
  } catch {}
}

function readRecentIds(): string[] {
  try {
    const raw = localStorage.getItem(PICKER_RECENT_KEY);
    const parsed = raw ? JSON.parse(raw) : null;
    return Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === 'string') : [];
  } catch {
    return [];
  }
}

function recordRecentId(id: string): string[] {
  const prev = readRecentIds().filter((x) => x !== id);
  const next = [id, ...prev].slice(0, MAX_RECENT_EXPEDITIONS);
  try {
    localStorage.setItem(PICKER_RECENT_KEY, JSON.stringify(next));
  } catch {}
  return next;
}

export interface ExpeditionTreePickerHandle {
  moveHighlight: (delta: 1 | -1) => void;
  selectHighlighted: () => boolean;
  resetHighlight: () => void;
}

interface ExpeditionTreePickerProps {
  dungeons: Dungeon[];
  majorDungeons?: MajorDungeon[];
  onSelect: (dungeon: { id: string; name: string; parentName?: string; depth?: number }) => void;
  onClose?: () => void;
  className?: string;
  selectedId?: string;
  includeCompleted?: boolean;
  allowFreeStudy?: boolean;
  /** Optional top option that clears the selection (emits id: '', name: ''). */
  clearOptionLabel?: string;
  /** Minutes per session, from getSessionUnitMinutes, so mixed subtrees agree with the rest of the app. */
  timePerRoom?: number;
  /** Render inline inside an existing popover/card without floating shadow or duplicate header. */
  embedded?: boolean;
  /** External search string controlled by an outside Activity input. */
  externalSearchTerm?: string;
  /** Hide the internal search input when driven by an outside Activity input. */
  hideSearch?: boolean;
}

export const ExpeditionTreePicker = forwardRef<ExpeditionTreePickerHandle, ExpeditionTreePickerProps>(({
  dungeons,
  majorDungeons = [],
  onSelect,
  onClose,
  className,
  selectedId,
  includeCompleted = false,
  allowFreeStudy = false,
  clearOptionLabel,
  timePerRoom = 25,
  embedded = false,
  externalSearchTerm,
  hideSearch = false,
}, ref) => {
  const [internalSearchTerm, setInternalSearchTerm] = useState('');
  const searchTerm = externalSearchTerm !== undefined ? externalSearchTerm : internalSearchTerm;
  const [expandedMajors, setExpandedMajors] = useState<string[]>(() =>
    readExpandedIds(EXPANDED_MAJORS_KEY)
  );
  const [expandedSubDungeons, setExpandedSubDungeons] = useState<string[]>(() =>
    readExpandedIds(EXPANDED_SUBS_KEY)
  );
  const [filterMode, setFilterMode] = useState<PickerFilterMode>(() => readPickerMode());
  const [recentIds, setRecentIds] = useState<string[]>(() => readRecentIds());
  const [highlightedIndex, setHighlightedIndex] = useState<number>(-1);
  const listRef = useRef<HTMLDivElement | null>(null);

  const handleSetFilterMode = (mode: PickerFilterMode) => {
    setFilterMode(mode);
    writePickerMode(mode);
  };

  const handlePick = (sel: { id: string; name: string; parentName?: string; depth?: number }) => {
    if (sel.id && sel.id !== 'free_study') {
      setRecentIds(recordRecentId(sel.id));
    }
    onSelect(sel);
    if (onClose) onClose();
  };

  // Filter dungeons based on status and mode
  const activeDungeons = useMemo(() => {
    return dungeons.filter(d => {
      if (d.status === 'archived') return false;
      if (isDungeonRoutinePaused(d.id, dungeons, majorDungeons)) return false;
      if (filterMode === 'active') {
        return d.status !== 'completed';
      }
      return true;
    });
  }, [dungeons, majorDungeons, filterMode]);

  const activeMajors = useMemo(() => {
    return majorDungeons.filter(m => {
      if (m.status === 'archived') return false;
      if (m.isRoutine && m.isRoutinePaused) return false;
      if (filterMode === 'active') {
        return m.status !== 'completed';
      }
      return true;
    });
  }, [majorDungeons, filterMode]);

  // Seed expanded defaults only on first visit (never stored yet). Once stored,
  // respect the exact same collapse/expand state as the main Expedition page.
  useEffect(() => {
    if (majorDungeons.length > 0 && !hasStoredExpandedIds(EXPANDED_MAJORS_KEY)) {
      const next = majorDungeons.map((m) => m.id);
      writeExpandedIds(EXPANDED_MAJORS_KEY, next);
      setExpandedMajors(next);
    }
    if (dungeons.length > 0 && !hasStoredExpandedIds(EXPANDED_SUBS_KEY)) {
      const next = dungeons.map((d) => d.id);
      writeExpandedIds(EXPANDED_SUBS_KEY, next);
      setExpandedSubDungeons(next);
    }
  }, [majorDungeons, dungeons]);

  // Keep in sync with the main Expedition page (same tab & across tabs).
  useEffect(() => {
    const syncFromDetail = (key: string, ids: string[]) => {
      if (key === EXPANDED_MAJORS_KEY) {
        setExpandedMajors((prev) => (areIdListsEqual(prev, ids) ? prev : ids));
      } else if (key === EXPANDED_SUBS_KEY) {
        setExpandedSubDungeons((prev) => (areIdListsEqual(prev, ids) ? prev : ids));
      }
    };
    const onCustom = (e: Event) => {
      const detail = (e as CustomEvent<ExpeditionExpansionEventDetail>).detail;
      if (!detail) return;
      syncFromDetail(detail.key, detail.ids);
    };
    const onStorage = (e: StorageEvent) => {
      if (e.key === EXPANDED_MAJORS_KEY || e.key === EXPANDED_SUBS_KEY) {
        syncFromDetail(e.key, readExpandedIds(e.key));
      }
    };
    window.addEventListener(EXPEDITION_EXPANSION_EVENT, onCustom);
    window.addEventListener('storage', onStorage);
    return () => {
      window.removeEventListener(EXPEDITION_EXPANSION_EVENT, onCustom);
      window.removeEventListener('storage', onStorage);
    };
  }, []);

  const toggleMajorExpand = (id: string, e?: React.MouseEvent) => {
    e?.stopPropagation();
    setExpandedMajors((prev) => {
      const next = prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id];
      writeExpandedIds(EXPANDED_MAJORS_KEY, next);
      return next;
    });
  };

  const toggleSubExpand = (id: string, e?: React.MouseEvent) => {
    e?.stopPropagation();
    setExpandedSubDungeons((prev) => {
      const next = prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id];
      writeExpandedIds(EXPANDED_SUBS_KEY, next);
      return next;
    });
  };

  // Helper to get child dungeons recursively
  const getSubTiers = (parentId: string): Dungeon[] => {
    return activeDungeons.filter(d => d.parentId === parentId);
  };

  // Calculate sub-dungeon depth for Tier numbering
  const getDepth = (subId: string): number => {
    let current = activeDungeons.find(d => d.id === subId);
    if (!current) return 1;
    let depth = 1;
    while (current && current.parentId) {
      const parent = activeDungeons.find(d => d.id === current.parentId);
      if (parent) {
        depth++;
        current = parent;
      } else {
        break;
      }
    }
    return depth;
  };

  // Check if a node or its children matches search
  const matchesSearch = (item: { id: string; name: string; description?: string }): boolean => {
    if (!searchTerm.trim()) return true;
    const term = searchTerm.toLowerCase();
    if (item.name.toLowerCase().includes(term) || (item.description && item.description.toLowerCase().includes(term))) {
      return true;
    }
    // Check if any descendants match
    const children = getSubTiers(item.id);
    return children.some(child => matchesSearch(child));
  };

  // Render a Sub-Dungeon (Tier) recursively
  const renderTier = (tier: Dungeon, parentName: string, depthLevel: number) => {
    const children = getSubTiers(tier.id);
    const hasChildren = children.length > 0;
    const isExpanded = expandedSubDungeons.includes(tier.id) || searchTerm.trim().length > 0;
    const tierDepth = getDepth(tier.id);

    if (searchTerm.trim() && !matchesSearch(tier)) {
      return null;
    }

    const isSelected = selectedId === tier.id;
    const isHighlighted = !hasChildren && highlightedKey === tier.id;
    const isCompleted = tier.status === 'completed';

    return (
      <div key={tier.id} className="space-y-1">
        <div
          data-picker-key={hasChildren ? undefined : tier.id}
          onMouseDown={hideSearch ? (e) => e.preventDefault() : undefined}
          className={cn(
            "group flex items-center justify-between gap-1.5 py-1.5 px-2 rounded-xl transition-all cursor-pointer select-none border",
            isHighlighted
              ? "bg-indigo-500/20 border-indigo-400/75 text-slate-100 ring-1 ring-indigo-500/35"
              : isSelected 
              ? "bg-indigo-500/12 border-indigo-500/55 text-slate-100 shadow-xs" 
              : "hover:bg-slate-800/70 hover:border-slate-700/70 border-transparent text-slate-200 hover:text-slate-100"
          )}
          style={{ paddingLeft: `${Math.max(8, depthLevel * 14)}px` }}
          onClick={(e) => {
            e.stopPropagation();
            if (hasChildren) {
              // A tier with children is a summary node — expand/collapse it
              // instead of picking it as an active timer target.
              toggleSubExpand(tier.id, e);
            } else {
              handlePick({ id: tier.id, name: tier.name, parentName, depth: tierDepth });
            }
          }}
        >
          <div className="flex items-center gap-2 min-w-0 flex-1">
            {hasChildren ? (
              <button 
                type="button"
                onClick={(e) => toggleSubExpand(tier.id, e)}
                className="w-4 h-4 rounded hover:bg-slate-700/60 flex items-center justify-center text-slate-400 hover:text-slate-100 transition-colors shrink-0"
              >
                {isExpanded ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
              </button>
            ) : (
              <div className="w-4 flex items-center justify-center shrink-0">
                <div className={cn(
                  "w-1.5 h-1.5 rounded-full transition-colors",
                  isSelected ? "bg-indigo-500" : (isCompleted ? "bg-emerald-500" : "bg-slate-500 group-hover:bg-indigo-500")
                )} />
              </div>
            )}

            <div className="min-w-0 flex-1 flex items-center gap-1.5">
              <span className={cn(
                "text-[10px] font-bold px-1.5 py-0.5 rounded transition-colors shrink-0 uppercase tracking-wider",
                isSelected
                  ? "bg-indigo-600 text-white"
                  : "bg-slate-800 text-slate-400 group-hover:bg-slate-700 group-hover:text-slate-200"
              )}>
                Tier {tierDepth}
              </span>
              <span className={cn("text-xs truncate", isSelected ? "font-bold text-slate-100" : "font-semibold text-slate-200")}>
                {tier.name}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0 text-[10px] font-mono tabular-nums pr-1">
            {isSelected && (
              <span className="ld-indigo flex items-center gap-0.5 font-bold mr-0.5">
                <Check size={13} strokeWidth={2.5} />
              </span>
            )}
            {(() => {
              const stats = getDungeonHierarchyStats(tier.id, dungeons, timePerRoom);
              if (stats.isOpenEnded) {
                return (
                  <span className={isSelected ? "ld-indigo font-bold" : stats.hasChildren ? "ld-indigo font-semibold" : "text-slate-400 group-hover:text-slate-200"}>
                    {Math.round(stats.completedMinutes)}m
                  </span>
                );
              }
              const fmt = (mins: number) => mins < 60
                ? `${Math.round(mins)}m`
                : `${Math.floor(mins / 60)}h${mins % 60 ? ` ${Math.round(mins % 60)}m` : ''}`;
              return (
                <span className={isSelected ? "ld-indigo font-bold" : stats.hasChildren ? "ld-indigo font-semibold" : "text-slate-400 group-hover:text-slate-200"}>
                  {fmt(stats.completedMinutes)}/{fmt(stats.targetMinutes)}
                </span>
              );
            })()}
          </div>
        </div>

        {/* Children tiers */}
        {hasChildren && isExpanded && (
          <div className="space-y-1 border-l border-slate-800/80 ml-3 pl-1">
            {children.map(child => renderTier(child, tier.name, depthLevel + 1))}
          </div>
        )}
      </div>
    );
  };

  // Resolve recent expedition items against live dungeons/majorDungeons (newest first)
  const recentItems = useMemo(() => {
    const out: Array<{
      id: string;
      name: string;
      parentName?: string;
      depth: number;
      isMajor: boolean;
      isCompleted: boolean;
    }> = [];
    for (const id of recentIds) {
      const sub = dungeons.find((d) => d.id === id);
      if (sub) {
        if (sub.status === 'archived' || isDungeonRoutinePaused(sub.id, dungeons, majorDungeons)) continue;
        // Skip summary nodes that currently have children
        if (dungeons.some((c) => c.parentId === sub.id && c.status !== 'archived')) continue;
        const parentMajor = sub.parentId ? majorDungeons.find((m) => m.id === sub.parentId) : undefined;
        const parentSub = !parentMajor && sub.parentId ? dungeons.find((d) => d.id === sub.parentId) : undefined;
        out.push({
          id: sub.id,
          name: sub.name,
          parentName: parentMajor?.name || parentSub?.name || 'General',
          depth: getDepth(sub.id),
          isMajor: false,
          isCompleted: sub.status === 'completed',
        });
        continue;
      }
      const maj = majorDungeons.find((m) => m.id === id);
      if (maj) {
        if (maj.status === 'archived' || (maj.isRoutine && maj.isRoutinePaused)) continue;
        if (dungeons.some((c) => c.parentId === maj.id && c.status !== 'archived')) continue;
        out.push({
          id: maj.id,
          name: maj.name,
          depth: 0,
          isMajor: true,
          isCompleted: maj.status === 'completed',
        });
      }
    }
    const q = searchTerm.trim().toLowerCase();
    if (!q) return out;
    return out.filter(
      (it) =>
        it.name.toLowerCase().includes(q) ||
        (it.parentName && it.parentName.toLowerCase().includes(q))
    );
  }, [recentIds, dungeons, majorDungeons, searchTerm]);

  // Suppress unused warning when caller passes includeCompleted
  void includeCompleted;

  // Find standalone sub-dungeons that don't belong to any major
  const standaloneDungeons = activeDungeons.filter(d => !d.parentId || !majorDungeons.some(m => m.id === d.parentId) && !dungeons.some(p => p.id === d.parentId));

  // Flat ordered list of currently visible selectable entries for ArrowUp/ArrowDown/Enter navigation.
  const selectableItems = useMemo(() => {
    const out: Array<{
      key: string;
      selection: { id: string; name: string; parentName?: string; depth?: number };
    }> = [];
    const q = searchTerm.trim().toLowerCase();

    if (clearOptionLabel && (!q || clearOptionLabel.toLowerCase().includes(q))) {
      out.push({ key: '__clear__', selection: { id: '', name: '', depth: 0 } });
    }
    if (allowFreeStudy && (!q || 'free study'.includes(q))) {
      out.push({ key: 'free_study', selection: { id: 'free_study', name: 'Free Study', depth: 0 } });
    }

    if (filterMode === 'recent') {
      for (const it of recentItems) {
        out.push({
          key: it.id,
          selection: { id: it.id, name: it.name, parentName: it.parentName, depth: it.depth },
        });
      }
      return out;
    }

    const collectTier = (tier: Dungeon, parentName: string) => {
      if (q && !matchesSearch(tier)) return;
      const children = getSubTiers(tier.id);
      if (children.length > 0) {
        const isExpanded = expandedSubDungeons.includes(tier.id) || q.length > 0;
        if (isExpanded) {
          for (const c of children) collectTier(c, tier.name);
        }
      } else {
        out.push({
          key: tier.id,
          selection: { id: tier.id, name: tier.name, parentName, depth: getDepth(tier.id) },
        });
      }
    };

    for (const major of activeMajors) {
      if (q && !matchesSearch(major)) continue;
      const rootTiers = activeDungeons.filter((d) => d.parentId === major.id);
      if (rootTiers.length === 0) {
        out.push({ key: major.id, selection: { id: major.id, name: major.name, depth: 0 } });
      } else if (expandedMajors.includes(major.id) || q.length > 0) {
        for (const tier of rootTiers) collectTier(tier, major.name);
      }
    }

    for (const d of standaloneDungeons) {
      collectTier(d, 'General');
    }

    return out;
  }, [
    searchTerm,
    clearOptionLabel,
    allowFreeStudy,
    filterMode,
    recentItems,
    activeMajors,
    activeDungeons,
    standaloneDungeons,
    expandedMajors,
    expandedSubDungeons,
  ]);

  useEffect(() => {
    setHighlightedIndex(-1);
  }, [searchTerm, filterMode]);

  useEffect(() => {
    if (highlightedIndex >= selectableItems.length) {
      setHighlightedIndex(selectableItems.length > 0 ? selectableItems.length - 1 : -1);
    }
  }, [highlightedIndex, selectableItems.length]);

  const highlightedKey =
    highlightedIndex >= 0 && highlightedIndex < selectableItems.length
      ? selectableItems[highlightedIndex].key
      : null;

  useEffect(() => {
    if (!highlightedKey || !listRef.current) return;
    const nodes = listRef.current.querySelectorAll<HTMLElement>('[data-picker-key]');
    for (const el of Array.from(nodes)) {
      if (el.getAttribute('data-picker-key') === highlightedKey) {
        el.scrollIntoView({ block: 'nearest' });
        break;
      }
    }
  }, [highlightedKey]);

  const selectEntry = (entry: {
    key: string;
    selection: { id: string; name: string; parentName?: string; depth?: number };
  }) => {
    if (entry.key === '__clear__' || entry.key === 'free_study') {
      onSelect(entry.selection);
      if (onClose) onClose();
    } else {
      handlePick(entry.selection);
    }
  };

  useImperativeHandle(
    ref,
    () => ({
      moveHighlight: (delta: 1 | -1) => {
        if (selectableItems.length === 0) return;
        setHighlightedIndex((prev) => {
          if (prev < 0) return delta > 0 ? 0 : selectableItems.length - 1;
          return (prev + delta + selectableItems.length) % selectableItems.length;
        });
      },
      selectHighlighted: () => {
        if (highlightedIndex < 0 || highlightedIndex >= selectableItems.length) return false;
        selectEntry(selectableItems[highlightedIndex]);
        return true;
      },
      resetHighlight: () => setHighlightedIndex(-1),
    }),
    [selectableItems, highlightedIndex]
  );

  const totalItemCount =
    activeMajors.length +
    activeDungeons.length +
    (allowFreeStudy ? 1 : 0) +
    (clearOptionLabel ? 1 : 0);

  return (
    <div
      className={cn(
        embedded
          ? "bg-slate-950/60 border border-slate-800 rounded-xl overflow-hidden flex flex-col"
          : "bg-slate-900 border border-slate-700/80 rounded-xl shadow-2xl overflow-hidden flex flex-col z-50",
        className
      )}
    >
      {/* Header */}
      <div
        className={cn(
          "border-b border-slate-800 flex flex-col gap-2 shrink-0",
          embedded ? "p-2 bg-slate-950/40" : "p-3 bg-slate-900/90"
        )}
      >
        {!embedded && (
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 shrink-0">
              <Layers size={14} className="text-indigo-400" />
              <span className="text-xs font-bold text-slate-300 uppercase tracking-wider whitespace-nowrap">
                Select from Expedition
              </span>
            </div>
            {onClose && (
              <button
                type="button"
                onClick={onClose}
                className="p-1 rounded-lg hover:bg-slate-800 text-slate-400 hover:text-white transition-colors"
                title="Close"
              >
                <X size={13} />
              </button>
            )}
          </div>
        )}

        {/* Unified persisted filter tabs: All / Incomplete / Recent */}
        <div className="grid grid-cols-3 gap-0.5 bg-slate-950/80 p-0.5 rounded-lg border border-slate-800 text-[10px]">
          {([
            ['active', 'Incomplete'],
            ['all', 'All'],
            ['recent', 'Recent'],
          ] as const).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onMouseDown={hideSearch ? (e) => e.preventDefault() : undefined}
              onClick={() => handleSetFilterMode(key)}
              className={cn(
                "px-2 py-1 rounded-md font-semibold transition-colors flex items-center justify-center gap-1 cursor-pointer whitespace-nowrap",
                filterMode === key
                  ? "bg-indigo-600 text-white"
                  : "text-slate-400 hover:text-slate-200 hover:bg-slate-800/60"
              )}
            >
              {key === 'recent' && <History size={10} className="shrink-0" />}
              <span>{label}</span>
              {key === 'recent' && recentItems.length > 0 && !searchTerm.trim() && (
                <span className={cn("tabular-nums opacity-75 text-[9px]", filterMode === 'recent' ? "text-indigo-100" : "text-slate-500")}>
                  {recentItems.length}
                </span>
              )}
            </button>
          ))}
        </div>

        {/* Search Bar (omitted when driven externally by an Activity input) */}
        {!hideSearch && (
          <div className="relative">
            <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-500" />
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => setInternalSearchTerm(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'ArrowDown') {
                  e.preventDefault();
                  if (selectableItems.length > 0) {
                    setHighlightedIndex((prev) => (prev < 0 ? 0 : (prev + 1) % selectableItems.length));
                  }
                } else if (e.key === 'ArrowUp') {
                  e.preventDefault();
                  if (selectableItems.length > 0) {
                    setHighlightedIndex((prev) => (prev < 0 ? selectableItems.length - 1 : (prev - 1 + selectableItems.length) % selectableItems.length));
                  }
                } else if (e.key === 'Enter' && highlightedIndex >= 0 && highlightedIndex < selectableItems.length) {
                  e.preventDefault();
                  selectEntry(selectableItems[highlightedIndex]);
                }
              }}
              placeholder="Search expedition or tier..."
              className="w-full bg-slate-950/70 border border-slate-800 rounded-lg pl-8 pr-3 py-1.5 text-xs text-slate-200 placeholder-slate-500 focus:outline-none focus:border-indigo-500/50 transition-colors theme-caret"
              autoFocus={!embedded}
            />
          </div>
        )}
      </div>

      {/* Content List */}
      <div ref={listRef} className={cn("p-2 overflow-y-auto custom-scrollbar space-y-2", embedded ? "max-h-48" : "max-h-72")}>
        {/* Optional Clear / Misc Option */}
        {clearOptionLabel && (!searchTerm.trim() || clearOptionLabel.toLowerCase().includes(searchTerm.toLowerCase())) && (
          <div
            data-picker-key="__clear__"
            role="button"
            tabIndex={0}
            onMouseDown={hideSearch ? (e) => e.preventDefault() : undefined}
            className={cn(
              "group flex items-center justify-between gap-1.5 py-1.5 px-2 rounded-xl transition-all cursor-pointer select-none border",
              highlightedKey === '__clear__'
                ? "bg-indigo-500/20 border-indigo-400/75 text-slate-100 ring-1 ring-indigo-500/35"
                : !selectedId
                ? "bg-indigo-500/12 border-indigo-500/55 text-slate-100"
                : "hover:bg-slate-800/70 hover:border-slate-700/70 border-transparent text-slate-200 hover:text-slate-100"
            )}
            onClick={(e) => {
              e.stopPropagation();
              onSelect({ id: '', name: '', depth: 0 });
              if (onClose) onClose();
            }}
          >
            <div className="flex items-center gap-2 min-w-0 flex-1">
              <div className="w-4 flex items-center justify-center shrink-0">
                <div className={cn("w-1.5 h-1.5 rounded-full", !selectedId ? "bg-indigo-500" : "bg-slate-500")} />
              </div>
              <span className={cn("text-xs truncate", !selectedId ? "font-bold text-slate-100" : "font-semibold")}>{clearOptionLabel}</span>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              {!selectedId && (
                <span className="text-[10px] font-bold ld-indigo flex items-center gap-0.5">
                  <Check size={13} strokeWidth={2.5} />
                </span>
              )}
              <span className="text-[10px] text-slate-400 font-mono">0 coins</span>
            </div>
          </div>
        )}

        {/* Free Study Option */}
        {allowFreeStudy && (!searchTerm.trim() || 'free study'.includes(searchTerm.toLowerCase())) && (
          <div
            data-picker-key="free_study"
            onMouseDown={hideSearch ? (e) => e.preventDefault() : undefined}
            className={cn(
              "group flex items-center justify-between gap-1.5 py-1.5 px-2 rounded-xl transition-all cursor-pointer select-none border",
              highlightedKey === 'free_study'
                ? "bg-indigo-500/20 border-indigo-400/75 text-slate-100 ring-1 ring-indigo-500/35"
                : selectedId === 'free_study'
                ? "bg-amber-500/15 border-amber-500/50 text-slate-100"
                : "hover:bg-amber-500/10 hover:border-amber-500/30 border-transparent text-slate-200 hover:text-slate-100"
            )}
            onClick={() => {
              onSelect({ id: 'free_study', name: 'Free Study', depth: 0 });
              if (onClose) onClose();
            }}
          >
            <div className="flex items-center gap-2 min-w-0 flex-1">
              <div className="w-4 flex items-center justify-center shrink-0">
                <Sparkles size={13} className="text-amber-500" />
              </div>
              <span className="text-xs font-semibold">Free Study</span>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              {selectedId === 'free_study' && (
                <span className="text-[10px] font-bold ld-amber flex items-center gap-0.5">
                  <Check size={12} strokeWidth={2.5} />
                  Current
                </span>
              )}
              <span className="text-[10px] text-slate-400 font-mono">No Tier</span>
            </div>
          </div>
        )}

        {filterMode === 'recent' ? (
          recentItems.length === 0 ? (
            <div className="py-8 text-center flex flex-col items-center justify-center">
              <History size={22} className="text-slate-600 mb-2" />
              <p className="text-xs text-slate-500 font-medium">No recent expeditions yet</p>
              <p className="text-[10px] text-slate-500 mt-0.5">Items you select will appear here</p>
            </div>
          ) : (
            <div className="space-y-1">
              {recentItems.map((it) => {
                const isSelected = selectedId === it.id;
                const isHighlighted = highlightedKey === it.id;
                return (
                  <div
                    key={it.id}
                    data-picker-key={it.id}
                    onMouseDown={hideSearch ? (e) => e.preventDefault() : undefined}
                    className={cn(
                      "group flex items-center justify-between gap-2 py-1.5 px-2 rounded-lg transition-colors cursor-pointer select-none border",
                      isHighlighted
                        ? "bg-indigo-500/20 border-indigo-400/75 text-slate-100 ring-1 ring-indigo-500/35"
                        : isSelected
                        ? "bg-indigo-500/12 border-indigo-500/55 text-slate-100"
                        : "hover:bg-slate-800/70 hover:border-slate-700/70 border-transparent text-slate-200"
                    )}
                    onClick={() => handlePick({ id: it.id, name: it.name, parentName: it.parentName, depth: it.depth })}
                  >
                    <div className="flex items-center gap-2 min-w-0 flex-1">
                      <span
                        className={cn(
                          "w-1.5 h-1.5 rounded-full shrink-0",
                          isSelected ? "bg-indigo-500" : it.isCompleted ? "bg-emerald-500" : "bg-slate-500 group-hover:bg-indigo-500"
                        )}
                      />
                      <span className={cn(
                        "text-[9.5px] font-bold px-1.5 py-0.5 rounded uppercase tracking-wider shrink-0",
                        it.isMajor
                          ? "bg-indigo-500/12 ld-indigo border border-indigo-500/25"
                          : "bg-slate-800 text-slate-400"
                      )}>
                        {it.isMajor ? 'GOAL' : `Tier ${it.depth}`}
                      </span>
                      <span className={cn("text-xs truncate", isSelected ? "font-bold text-slate-100" : "font-semibold text-slate-200")}>
                        {it.name}
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      {it.parentName && (
                        <span className="text-[10px] text-slate-500 truncate max-w-[110px]">
                          {it.parentName}
                        </span>
                      )}
                      {isSelected && <Check size={13} strokeWidth={2.5} className="ld-indigo shrink-0" />}
                    </div>
                  </div>
                );
              })}
            </div>
          )
        ) : totalItemCount === 0 ? (
          <div className="py-8 text-center flex flex-col items-center justify-center">
            <Target size={24} className="text-slate-600 mb-2" />
            <p className="text-xs text-slate-500 font-medium">No active expeditions found</p>
            <p className="text-[10px] text-slate-600 mt-0.5">Create an expedition in the Dungeons tab</p>
          </div>
        ) : (
          <>
            {/* Major Expeditions and their tiers */}
            {activeMajors.map(major => {
              const rootTiers = activeDungeons.filter(d => d.parentId === major.id);
              const isExpanded = expandedMajors.includes(major.id) || searchTerm.trim().length > 0;
              const hasTiers = rootTiers.length > 0;
              const isSelected = selectedId === major.id;

              if (searchTerm.trim() && !matchesSearch(major)) {
                return null;
              }

              return (
                <div key={major.id} className={cn(
                  "border rounded-xl p-1.5 space-y-1 transition-colors",
                  isSelected ? "border-indigo-500/50 bg-indigo-500/8" : "border-slate-800/80 bg-slate-950/30"
                )}>
                  <div
                    data-picker-key={hasTiers ? undefined : major.id}
                    onMouseDown={hideSearch ? (e) => e.preventDefault() : undefined}
                    className={cn(
                      "group flex items-center justify-between gap-1.5 py-1 px-2 rounded-lg transition-colors cursor-pointer select-none border",
                      !hasTiers && highlightedKey === major.id
                        ? "bg-indigo-500/20 border-indigo-400/75 text-slate-100 ring-1 ring-indigo-500/35"
                        : isSelected
                        ? "bg-indigo-500/15 border-transparent text-slate-100"
                        : "border-transparent hover:bg-slate-800/70 text-slate-100"
                    )}
                    onClick={(e) => {
                      if (hasTiers) {
                        toggleMajorExpand(major.id, e);
                      } else {
                        // Allow picking major if no tiers
                        handlePick({ id: major.id, name: major.name, depth: 0 });
                      }
                    }}
                  >
                    <div className="flex items-center gap-1.5 min-w-0 flex-1">
                      {hasTiers ? (
                        <button 
                          type="button"
                          onClick={(e) => toggleMajorExpand(major.id, e)}
                          className="w-4 h-4 rounded hover:bg-slate-700/60 flex items-center justify-center text-slate-400 hover:text-slate-100 transition-colors shrink-0"
                        >
                          {isExpanded ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                        </button>
                      ) : (
                        <Target size={13} className="ld-indigo shrink-0" />
                      )}
                      
                      <span className="text-[10px] font-black uppercase tracking-widest ld-indigo bg-indigo-500/12 px-1.5 py-0.5 rounded border border-indigo-500/25 shrink-0">
                        GOAL
                      </span>
                      <span className="text-xs font-bold text-slate-100 truncate group-hover:text-indigo-500 transition-colors">
                        {major.name}
                      </span>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      {isSelected && (
                        <span className="ld-indigo flex items-center">
                          <Check size={13} strokeWidth={2.5} />
                        </span>
                      )}
                      <span className="text-[10px] text-slate-400 font-medium shrink-0">
                        {rootTiers.length} {rootTiers.length === 1 ? 'Tier' : 'Tiers'}
                      </span>
                    </div>
                  </div>

                  {/* Root Tiers list */}
                  {hasTiers && isExpanded && (
                    <div className="space-y-1 pt-1 border-t border-slate-800/50">
                      {rootTiers.map(tier => renderTier(tier, major.name, 1))}
                    </div>
                  )}
                </div>
              );
            })}

            {/* Standalone Tiers / Expeditions without major */}
            {standaloneDungeons.length > 0 && (
              <div className="border border-slate-800/80 bg-slate-950/20 rounded-xl p-1.5 space-y-1">
                <div className="px-2 py-1 text-[10px] font-bold text-slate-500 uppercase tracking-wider">
                  Other Tasks
                </div>
                {standaloneDungeons.map(d => renderTier(d, 'General', 0))}
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
});

ExpeditionTreePicker.displayName = 'ExpeditionTreePicker';
