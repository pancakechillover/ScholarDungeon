import React from 'react';
import {
  Sword, 
  Plus, 
  CheckSquare,
  Undo2,
  Archive,
  FileText,
  Tags,
  SlidersHorizontal,
  ListFilter,
  X
} from 'lucide-react';
import { PageHeader } from '../common/PageHeader';
import { DungeonManager } from './DungeonManager';
import { TagBadge } from '../common/TagBadge';
import { buildTagNodes } from '../../lib/tags';
import { AppState, Dungeon, MajorDungeon, DungeonReward, Tag, LedgerCategory } from '../../types';
import { cn } from '../../lib/utils';
import { exportExpeditionsToMarkdown, importExpeditionsFromMarkdown } from '../../lib/expeditionMarkdown';
import { ImportExportModal } from './ImportExportModal';
import { TagRegistryModal } from '../common/TagRegistryModal';
import { computeTagUsage, createTagRegistryMigrator } from '../../lib/tagRegistry';
import {
  applyRematchUnclassifiedLedgerEntries,
  getActiveLedgerCategories,
} from '../../lib/ledgerUtils';
import { getWorkstationLocations } from '../../lib/workstationUtils';
import { setExpeditionViewPrefs, useExpeditionViewPrefs } from '../../hooks/useExpeditionViewPrefs';
import { useTimerStore } from '../../hooks/useTimerStore';

interface DungeonsViewProps {
  state: AppState;
  dungeons: Dungeon[];
  majorDungeons: MajorDungeon[];
  isDungeonEditMode: boolean;
  setIsDungeonEditMode: (mode: boolean) => void;
  isAddingMajor: boolean;
  setIsAddingMajor: (adding: boolean) => void;
  isArchiveView: boolean;
  setIsArchiveView: (view: boolean) => void;
  setState: React.Dispatch<React.SetStateAction<AppState>>;
  handleCreateMajor: (name: string, description: string, rewards?: DungeonReward[], isRoutine?: boolean, routineType?: 'daily' | 'weekly' | 'monthly', deadline?: string, tags?: string[], defaultLocation?: string) => void;
  handleCreateSub: (dungeon: Omit<Dungeon, 'id' | 'totalSessions' | 'completedSessions' | 'status'>) => void;
  handleUpdateMajor: (id: string, updates: Partial<MajorDungeon>) => void;
  handleUpdateSub: (id: string, updates: Partial<Dungeon>) => void;
  handleDeleteMajor: (id: string) => void;
  handleDeleteSub: (id: string) => void;
  reorderMajorDungeon: (id: string, direction: 'up' | 'down' | 'top' | 'bottom') => void;
  reorderSubDungeon: (id: string, direction: 'up' | 'down' | 'top' | 'bottom') => void;
  onMoveDungeonItem: (itemId: string, newParentId: string | null) => void;
  onDragStart: () => void;
  undoDungeonDrag: () => void;
  canUndoDrag: boolean;
  setMajorDungeons: React.Dispatch<React.SetStateAction<MajorDungeon[]>>;
  setDungeons: React.Dispatch<React.SetStateAction<Dungeon[]>>;
  finalizeMajorDungeon: (id: string) => void;
  archiveMajorDungeon: (id: string) => void;
  forceCompleteSubDungeon: (id: string) => void;
}

export const DungeonsView: React.FC<DungeonsViewProps> = ({
  state,
  dungeons,
  majorDungeons,
  isDungeonEditMode,
  setIsDungeonEditMode,
  isAddingMajor,
  setIsAddingMajor,
  isArchiveView,
  setIsArchiveView,
  setState,
  handleCreateMajor,
  handleCreateSub,
  handleUpdateMajor,
  handleUpdateSub,
  handleDeleteMajor,
  handleDeleteSub,
  reorderMajorDungeon,
  reorderSubDungeon,
  onMoveDungeonItem,
  onDragStart,
  undoDungeonDrag,
  canUndoDrag,
  setMajorDungeons,
  setDungeons,
  finalizeMajorDungeon,
  archiveMajorDungeon,
  forceCompleteSubDungeon,
}) => {
  const [isImportExportOpen, setIsImportExportOpen] = React.useState(false);
  const [isTagManagerOpen, setIsTagManagerOpen] = React.useState(false);
  const [isViewSettingsOpen, setIsViewSettingsOpen] = React.useState(false);
  const [isFilterMenuOpen, setIsFilterMenuOpen] = React.useState(false);
  const [filterTagIds, setFilterTagIds] = React.useState<string[]>([]);
  const [filterUntagged, setFilterUntagged] = React.useState(false);
  const viewSettingsRef = React.useRef<HTMLDivElement>(null);
  const filterMenuRef = React.useRef<HTMLDivElement>(null);
  const viewPrefs = useExpeditionViewPrefs();

  React.useEffect(() => {
    if (!isViewSettingsOpen && !isFilterMenuOpen) return;
    const handleOutside = (e: MouseEvent | TouchEvent) => {
      const target = e.target as Node;
      if (isViewSettingsOpen && viewSettingsRef.current && !viewSettingsRef.current.contains(target)) {
        setIsViewSettingsOpen(false);
      }
      if (isFilterMenuOpen && filterMenuRef.current && !filterMenuRef.current.contains(target)) {
        setIsFilterMenuOpen(false);
      }
    };
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setIsViewSettingsOpen(false);
        setIsFilterMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside, true);
    document.addEventListener('touchstart', handleOutside, true);
    document.addEventListener('keydown', handleEsc);
    return () => {
      document.removeEventListener('mousedown', handleOutside, true);
      document.removeEventListener('touchstart', handleOutside, true);
      document.removeEventListener('keydown', handleEsc);
    };
  }, [isViewSettingsOpen, isFilterMenuOpen]);

  const handleUpdateTags = React.useCallback((tags: Tag[]) => {
    const clean = (Array.isArray(tags) ? tags : []).filter(
      (t): t is Tag => Boolean(t && typeof t === 'object' && typeof t.id === 'string' && typeof t.name === 'string')
    );
    setState(prev => ({ ...prev, tags: clean }));
  }, [setState]);

  const ledgerCategories = React.useMemo(
    () => getActiveLedgerCategories({ ledgerCategories: state.ledgerCategories }),
    [state.ledgerCategories]
  );

  const visibleTagNodes = React.useMemo(() => {
    const clean = (Array.isArray(state.tags) ? state.tags : []).filter(
      (t): t is Tag => Boolean(t && typeof t === 'object' && typeof t.id === 'string' && typeof t.name === 'string')
    );
    return buildTagNodes(clean, ledgerCategories).filter((t) => !t.archived);
  }, [state.tags, ledgerCategories]);

  React.useEffect(() => {
    const validIds = new Set(visibleTagNodes.map((t) => t.id));
    setFilterTagIds((prev) => {
      const next = prev.filter((id) => validIds.has(id));
      return next.length === prev.length ? prev : next;
    });
  }, [visibleTagNodes]);

  const activeFilterCount = filterTagIds.length + (filterUntagged ? 1 : 0);

  const tagUsage = React.useMemo(
    () => computeTagUsage({
      majorDungeons,
      dungeons,
      todayTodos: state.todayTodos,
      history: state.history,
      ledgerEntries: state.ledgerEntries,
      ledgerFavorites: state.ledgerFavorites,
    }),
    [majorDungeons, dungeons, state.todayTodos, state.history, state.ledgerEntries, state.ledgerFavorites]
  );

  const handleSaveTagRegistry = React.useCallback((nextTags: Tag[], nextCategories: LedgerCategory[]) => {
    const prevTags = (state.tags || []).filter(
      (t): t is Tag => Boolean(t && typeof t === 'object' && typeof t.id === 'string' && typeof t.name === 'string')
    );
    const migrator = createTagRegistryMigrator({
      prevTags,
      prevCategories: ledgerCategories,
      nextTags,
      nextCategories,
    });

    // Migrate whatever is in state at save time so entries, sessions or tasks
    // created while the modal was open are preserved instead of overwritten
    // by the snapshot captured when the modal opened.
    setMajorDungeons((prev) => migrator.migrateMajorDungeons(prev));
    setDungeons((prev) => migrator.migrateDungeons(prev));
    setState((prev) => ({
      ...prev,
      tags: nextTags,
      ledgerCategories: nextCategories,
      todayTodos: migrator.migrateTodayTodos(prev.todayTodos || []),
      history: migrator.migrateHistory(prev.history || []),
      ledgerEntries: migrator.migrateLedgerEntries(prev.ledgerEntries || []),
      ledgerFavorites: migrator.migrateLedgerFavorites(prev.ledgerFavorites || []),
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
  }, [state.tags, ledgerCategories, setMajorDungeons, setDungeons, setState]);

  const handleImportExpeditions = (mdText: string) => {
    const { majors: importedMajors, subs: importedSubs, updatedTags } = importExpeditionsFromMarkdown(mdText, state.tags || [], ledgerCategories);
    
    setMajorDungeons(prev => [...prev, ...importedMajors]);
    setDungeons(prev => [...prev, ...importedSubs]);
    setState(prev => ({ ...prev, tags: updatedTags }));
  };

  const archivedCount = React.useMemo(
    () => majorDungeons.filter((m) => m.status === 'archived').length,
    [majorDungeons]
  );

  const exportText = React.useMemo(() => {
    return exportExpeditionsToMarkdown(majorDungeons, dungeons, state.tags || [], ledgerCategories);
  }, [majorDungeons, dungeons, state.tags, ledgerCategories, isImportExportOpen]);

  // One spacing value for the whole page: PageHeader carries its own mb-8,
  // which stacked on top of the section gap and left 43px above the filter
  // bar while every block below it sat on 24px.
  return (
    <div className="w-full sd-page-pad flex flex-col gap-4">
      <PageHeader 
        title="Expedition"
        description="Manage your study goals"
        icon={Sword}
        action={
          <div className="flex flex-wrap items-center gap-0.5">
            <button
              onClick={undoDungeonDrag}
              disabled={!canUndoDrag}
              className={cn(
                "flex items-center justify-center w-8 h-8 rounded-md transition-colors shrink-0",
                canUndoDrag
                  ? "text-indigo-400 hover:bg-slate-800/70 hover:text-indigo-300 cursor-pointer"
                  : "text-slate-600 cursor-not-allowed opacity-45"
              )}
              title="Undo Last Operation"
              aria-label="Undo Last Operation"
            >
              <Undo2 size={16} />
            </button>

            <button
              onClick={() => setIsDungeonEditMode(!isDungeonEditMode)}
              className={cn(
                "flex items-center justify-center w-8 h-8 rounded-md transition-colors shrink-0 cursor-pointer",
                isDungeonEditMode 
                  ? "bg-indigo-500/15 ld-indigo" 
                  : "text-slate-400 hover:text-slate-100 hover:bg-slate-800/70"
              )}
              title={isDungeonEditMode ? "Done selecting" : "Select tasks for batch actions"}
              aria-label={isDungeonEditMode ? "Done selecting" : "Select tasks for batch actions"}
            >
              <CheckSquare size={16} />
            </button>

            <button
              onClick={() => setIsAddingMajor(true)}
              className="flex items-center justify-center w-8 h-8 bg-indigo-600 hover:bg-indigo-500 text-white rounded-md transition-colors shrink-0 cursor-pointer mx-0.5"
              title="CREATE EXPEDITION GOAL"
              aria-label="Create expedition goal"
            >
              <Plus size={16} />
            </button>

            <span className="h-4 w-px bg-slate-800 mx-1 shrink-0" aria-hidden="true" />

            {!isArchiveView && !viewPrefs.hideTags && (visibleTagNodes.length > 0 || activeFilterCount > 0) && (
              <div className="relative shrink-0" ref={filterMenuRef}>
                <button
                  onClick={() => setIsFilterMenuOpen(v => !v)}
                  className={cn(
                    "relative flex items-center justify-center gap-1 h-8 rounded-md transition-colors shrink-0 cursor-pointer",
                    activeFilterCount > 0 ? "px-2 bg-indigo-500/15 ld-indigo" : "w-8",
                    isFilterMenuOpen
                      ? "bg-indigo-500/15 ld-indigo"
                      : activeFilterCount === 0 && "text-slate-400 hover:text-slate-100 hover:bg-slate-800/70"
                  )}
                  title="Filter by Tag"
                  aria-label="Filter by Tag"
                  aria-expanded={isFilterMenuOpen}
                >
                  <ListFilter size={16} />
                  {activeFilterCount > 0 && (
                    <span className="text-[11px] font-bold tabular-nums leading-none">
                      {activeFilterCount}
                    </span>
                  )}
                </button>

                {isFilterMenuOpen && (
                  <div className="absolute right-0 top-full mt-2 z-50 w-[290px] max-w-[calc(100vw-24px)] rounded-xl border border-slate-700/80 bg-slate-900 p-3 shadow-2xl animate-popover-enter space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[10px] font-black uppercase tracking-widest text-slate-500">
                        Filter by Tag
                      </span>
                      {activeFilterCount > 0 && (
                        <button
                          type="button"
                          onClick={() => { setFilterTagIds([]); setFilterUntagged(false); }}
                          className="inline-flex items-center gap-1 text-[10px] font-bold text-indigo-400 hover:text-indigo-300 cursor-pointer"
                        >
                          <X size={11} />
                          Clear
                        </button>
                      )}
                    </div>

                    <div className="flex flex-wrap gap-1.5">
                      <button
                        type="button"
                        onClick={() => { setFilterTagIds([]); setFilterUntagged(false); }}
                        className={cn(
                          "h-[26px] px-2.5 rounded-lg text-[10px] font-bold uppercase tracking-wider transition-colors border flex items-center shrink-0 cursor-pointer",
                          activeFilterCount === 0
                            ? "bg-indigo-500/20 text-indigo-300 border-indigo-500/40"
                            : "bg-slate-950/60 text-slate-400 border-slate-800 hover:text-slate-200"
                        )}
                      >
                        All
                      </button>
                      {visibleTagNodes.map(tag => (
                        <TagBadge
                          key={tag.id}
                          tag={tag}
                          size="sm"
                          selected={filterTagIds.includes(tag.id)}
                          onClick={() =>
                            setFilterTagIds(prev =>
                              prev.includes(tag.id) ? prev.filter(id => id !== tag.id) : [...prev, tag.id]
                            )
                          }
                        />
                      ))}
                      <button
                        type="button"
                        onClick={() => setFilterUntagged(v => !v)}
                        title="Tasks with no tag (own or inherited)"
                        className={cn(
                          "h-[26px] px-2.5 rounded-lg text-[10px] font-bold transition-colors border flex items-center gap-1 shrink-0 cursor-pointer",
                          filterUntagged
                            ? "bg-indigo-500/25 text-white border-indigo-500"
                            : "bg-slate-950/60 text-slate-400 border-slate-800 border-dashed hover:text-slate-200"
                        )}
                      >
                        Untagged
                      </button>
                    </div>

                    <div className="pt-2 border-t border-slate-800/80 flex justify-end">
                      <button
                        type="button"
                        onClick={() => {
                          setIsFilterMenuOpen(false);
                          setIsTagManagerOpen(true);
                        }}
                        className="text-[10px] font-bold uppercase tracking-wider text-indigo-400 hover:text-indigo-300 cursor-pointer"
                      >
                        Manage Tags →
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}

            <button
              onClick={() => setIsTagManagerOpen(true)}
              className="flex items-center justify-center w-8 h-8 rounded-md transition-colors text-slate-400 hover:text-slate-100 hover:bg-slate-800/70 shrink-0 cursor-pointer"
              title="Manage Tags"
              aria-label="Manage Tags"
            >
              <Tags size={16} />
            </button>
            
            <button
              onClick={() => setIsArchiveView(!isArchiveView)}
              className={cn(
                "relative flex items-center justify-center w-8 h-8 rounded-md transition-colors shrink-0 cursor-pointer",
                isArchiveView
                  ? "bg-indigo-500/15 ld-indigo"
                  : "text-slate-400 hover:text-slate-100 hover:bg-slate-800/70"
              )}
              title={isArchiveView ? `Back to active (${archivedCount} archived)` : `View archive (${archivedCount})`}
              aria-label={isArchiveView ? "Back to active" : "View archive"}
            >
              <Archive size={16} />
            </button>

            <button
              onClick={() => setIsImportExportOpen(true)}
              className="flex items-center justify-center w-8 h-8 rounded-md transition-colors text-slate-400 hover:text-slate-100 hover:bg-slate-800/70 shrink-0 cursor-pointer"
              title="Import/Export Expeditions"
              aria-label="Import/Export Expeditions"
            >
              <FileText size={16} />
            </button>

            <div className="relative shrink-0" ref={viewSettingsRef}>
              <button
                onClick={() => setIsViewSettingsOpen(v => !v)}
                className={cn(
                  "flex items-center justify-center w-8 h-8 rounded-md transition-colors shrink-0 cursor-pointer",
                  isViewSettingsOpen
                    ? "bg-indigo-500/15 ld-indigo"
                    : "text-slate-400 hover:text-slate-100 hover:bg-slate-800/70"
                )}
                title="Expedition View Settings"
                aria-label="Expedition View Settings"
              >
                <SlidersHorizontal size={16} />
              </button>

              {isViewSettingsOpen && (
                <div className="absolute right-0 top-full mt-2 z-50 w-[248px] max-w-[calc(100vw-24px)] rounded-xl border border-slate-700/80 bg-slate-900 p-1.5 shadow-2xl animate-popover-enter">
                  <p className="px-2.5 pt-1 pb-1.5 text-[10px] font-black uppercase tracking-widest text-slate-500">
                    View
                  </p>
                  {([
                    {
                      key: 'hideTags' as const,
                      label: 'Hide tags',
                      hint: 'Also hidden in the Agenda',
                    },
                    {
                      key: 'hideCompleted' as const,
                      label: 'Hide completed tasks',
                      hint: 'Finished tasks leave the list',
                    },
                  ]).map((row) => {
                    const on = viewPrefs[row.key];
                    return (
                      <button
                        key={row.key}
                        type="button"
                        role="switch"
                        aria-checked={on}
                        onClick={() => setExpeditionViewPrefs({ [row.key]: !on })}
                        className="w-full flex items-center justify-between gap-3 px-2.5 py-2 rounded-lg text-left transition-colors hover:bg-slate-800/60"
                      >
                        <span className="min-w-0">
                          <span className="block text-xs font-bold text-slate-200">{row.label}</span>
                          <span className="block text-[10px] font-medium text-slate-500 leading-tight">
                            {row.hint}
                          </span>
                        </span>
                        <span
                          className={cn(
                            'relative w-8 h-[18px] rounded-full transition-colors shrink-0',
                            on ? 'bg-indigo-500' : 'bg-slate-700'
                          )}
                        >
                          <span
                            className={cn(
                              'absolute top-[2px] left-[2px] w-3.5 h-3.5 rounded-full bg-white shadow transition-transform',
                              on ? 'translate-x-[14px]' : 'translate-x-0'
                            )}
                          />
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        }
      />

      <DungeonManager 
          dungeons={dungeons}
          majorDungeons={majorDungeons}
          tags={state.tags || []}
          categories={ledgerCategories}
          filterTagIds={filterTagIds}
          onChangeFilterTagIds={setFilterTagIds}
          filterUntagged={filterUntagged}
          onChangeFilterUntagged={setFilterUntagged}
          onUpdateTags={handleUpdateTags}
          onOpenTagManager={() => setIsTagManagerOpen(true)}
          currentDungeonId={state.currentDungeonId}
          defaultOpenEndedDungeon={state.defaultOpenEndedDungeon}
          isAddingMajor={isAddingMajor}
          setIsAddingMajor={setIsAddingMajor}
          isEditMode={isDungeonEditMode}
          activeTab={isArchiveView ? 'archive' : 'active'}
          onSelect={(id) => setState(prev => ({ ...prev, currentDungeonId: prev.currentDungeonId === id ? null : id }))}
          onCreateMajor={handleCreateMajor}
          onCreateSub={handleCreateSub}
          onUpdateMajor={handleUpdateMajor}
          onUpdateSub={handleUpdateSub}
          onDeleteMajor={handleDeleteMajor}
          onDeleteSub={handleDeleteSub}
          _onReorderMajor={reorderMajorDungeon}
          _onReorderSub={reorderSubDungeon}
          onMoveItem={onMoveDungeonItem}
          onDragStart={onDragStart}
          setMajorDungeons={setMajorDungeons}
          setDungeons={setDungeons}
          onFinalizeMajor={finalizeMajorDungeon}
          onArchiveMajor={archiveMajorDungeon}
          onForceCompleteSub={forceCompleteSubDungeon}
          timeSettings={state.timeSettings}
          locations={getWorkstationLocations(state)}
          locationIcons={state.workstationLocationIcons}
          hideWorkstationCheckIn={Boolean(state.hideWorkstationCheckIn)}
      />

      <ImportExportModal 
        isOpen={isImportExportOpen}
        onClose={() => setIsImportExportOpen(false)}
        onImport={handleImportExpeditions}
        exportData={exportText}
      />

      <TagRegistryModal
        isOpen={isTagManagerOpen}
        onClose={() => setIsTagManagerOpen(false)}
        tags={state.tags || []}
        categories={ledgerCategories}
        usage={tagUsage}
        onSave={handleSaveTagRegistry}
        ledgerEntries={state.ledgerEntries || []}
        timeSettings={state.timeSettings}
        onRematchEntries={(matches, nextCats) => {
          setState((prev) => ({
            ...prev,
            ledgerEntries: applyRematchUnclassifiedLedgerEntries(
              prev.ledgerEntries || [],
              matches,
              nextCats,
              prev.timeSettings
            ),
            lastUpdated: new Date().toISOString(),
          }));
        }}
        onRestoreEntries={(prevEntries) => {
          setState((prev) => ({
            ...prev,
            ledgerEntries: prevEntries,
            lastUpdated: new Date().toISOString(),
          }));
        }}
      />
    </div>
  );
};
