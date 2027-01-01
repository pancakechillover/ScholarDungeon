import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Download,
  Globe,
  HardDriveDownload,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react';
import { cn } from '../../lib/utils';
import type {
  BrowserSaveSourceSummary,
  SdDesktopBridge,
} from '../../lib/desktopBridge';
import {
  applyCompleteBrowserStorageImport,
  buildDesktopLocalStorageSnapshot,
  isLocalDevOrigin,
  validateBrowserSaveEntries,
} from '../../utils/browserSaveImport';
import { ConfirmModal } from '../modals/ConfirmModal';

interface DesktopBrowserImportSectionProps {
  bridge: SdDesktopBridge;
  desktopDeviceCode: string;
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 KB';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatShortDate(iso: string): string {
  if (!iso) return 'Unknown date';
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return iso;
  return dt.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
}

function sortBrowserSources(a: BrowserSaveSourceSummary, b: BrowserSaveSourceSummary): number {
  if (a.hasMainState !== b.hasMainState) return a.hasMainState ? -1 : 1;
  const activityDiff =
    (b.sessionsCount + b.ledgerCount + b.dungeonsCount + b.journalCount) -
    (a.sessionsCount + a.ledgerCount + a.dungeonsCount + a.journalCount);
  if (activityDiff !== 0) return activityDiff;
  return (b.lastModified || '').localeCompare(a.lastModified || '');
}

function resolveDesktopDeviceCode(propCode: string): string {
  if (propCode && propCode.trim()) return propCode.trim();
  try {
    const stored = localStorage.getItem('scholars_dungeon_device_code');
    if (stored && stored.trim()) return stored.trim();
  } catch {
    // Ignore storage read issues
  }
  return `dsk_${Math.random().toString(36).slice(2, 10)}`;
}

export const DesktopBrowserImportSection: React.FC<DesktopBrowserImportSectionProps> = ({
  bridge,
  desktopDeviceCode,
}) => {
  const supportsScan =
    typeof bridge.scanBrowserSaves === 'function' &&
    typeof bridge.readBrowserSave === 'function';

  const [sources, setSources] = useState<BrowserSaveSourceSummary[]>([]);
  const [scanning, setScanning] = useState(false);
  const [scanError, setScanError] = useState<string | null>(null);
  const [showLocalDev, setShowLocalDev] = useState(false);
  const [pendingSource, setPendingSource] = useState<BrowserSaveSourceSummary | null>(null);
  const [importingId, setImportingId] = useState<string | null>(null);
  const [importFeedback, setImportFeedback] = useState<{
    kind: 'error' | 'info';
    message: string;
  } | null>(null);

  const runScan = useCallback(async () => {
    if (!supportsScan || !bridge.scanBrowserSaves) return;
    setScanning(true);
    setScanError(null);
    try {
      const res = await bridge.scanBrowserSaves();
      setSources(Array.isArray(res?.sources) ? res.sources : []);
    } catch (err) {
      setScanError((err as Error)?.message || 'Failed to scan browser saves.');
    } finally {
      setScanning(false);
    }
  }, [bridge, supportsScan]);

  useEffect(() => {
    if (supportsScan) {
      void runScan();
    }
  }, [supportsScan, runScan]);

  const { productionSources, localDevSources } = useMemo(() => {
    const prod: BrowserSaveSourceSummary[] = [];
    const local: BrowserSaveSourceSummary[] = [];
    for (const s of sources) {
      if (isLocalDevOrigin(s.origin)) {
        local.push(s);
      } else {
        prod.push(s);
      }
    }
    prod.sort(sortBrowserSources);
    local.sort(sortBrowserSources);
    return { productionSources: prod, localDevSources: local };
  }, [sources]);

  const handleConfirmImport = async () => {
    const target = pendingSource;
    if (!target || !bridge.readBrowserSave) return;
    setPendingSource(null);
    setImportingId(target.id);
    setImportFeedback(null);

    try {
      const readRes = await bridge.readBrowserSave(target.id);
      if (!readRes?.ok || !readRes.entries) {
        throw new Error(readRes?.error || 'Could not read browser storage entries.');
      }

      const validated = validateBrowserSaveEntries(readRes.entries);
      if (!validated) {
        throw new Error('Selected browser profile does not contain a valid Scholar\'s Dungeon main save.');
      }

      if (typeof bridge.backupDesktopLocalStorage === 'function') {
        const snapshot = buildDesktopLocalStorageSnapshot();
        const backupRes = await bridge.backupDesktopLocalStorage(JSON.stringify(snapshot));
        if (!backupRes?.ok) {
          throw new Error('Pre-import desktop backup failed. Import was cancelled to protect your current data.');
        }
      }

      const targetDeviceCode = resolveDesktopDeviceCode(desktopDeviceCode);
      window.__sdSuspendStorageFlush = true;

      try {
        applyCompleteBrowserStorageImport(readRes.entries, {
          desktopDeviceCode: targetDeviceCode,
        });
      } catch (applyErr) {
        window.__sdSuspendStorageFlush = false;
        throw applyErr;
      }

      setImportFeedback({
        kind: 'info',
        message: 'Import complete. Reloading desktop app with your browser save...',
      });
      window.location.reload();
    } catch (err) {
      window.__sdSuspendStorageFlush = false;
      setImportingId(null);
      setImportFeedback({
        kind: 'error',
        message: (err as Error)?.message || 'Browser save import failed.',
      });
    }
  };

  const renderSourceCard = (src: BrowserSaveSourceSummary) => {
    const isBusy = importingId === src.id;
    const isDisabled = Boolean(importingId) || !src.hasMainState;
    return (
      <div
        key={src.id}
        className="rounded-xl border border-slate-800 bg-slate-900/60 p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
      >
        <div className="min-w-0 flex-1 space-y-1.5">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="px-2 py-0.5 rounded-md bg-indigo-500/15 text-indigo-400 text-[11px] font-bold">
              {src.browser} · {src.profile}
            </span>
            {src.hasAuth && (
              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-slate-800 text-slate-300 text-[10px] font-semibold">
                <ShieldCheck size={11} className="text-indigo-400" />
                Passport Signed In
              </span>
            )}
            {!src.hasMainState && (
              <span className="px-1.5 py-0.5 rounded-md bg-amber-500/15 text-amber-400 text-[10px] font-semibold">
                Incomplete Save
              </span>
            )}
          </div>

          <div className="flex items-center gap-1.5 text-xs font-mono text-slate-300 truncate" title={src.origin}>
            <Globe size={12} className="text-slate-500 shrink-0" />
            <span className="truncate">{src.origin}</span>
          </div>

          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-400">
            {src.level !== null && (
              <span className="font-semibold text-slate-200">Lv. {src.level}</span>
            )}
            <span>{src.sessionsCount} sessions</span>
            <span>{src.ledgerCount} ledger</span>
            <span>{src.dungeonsCount} expeditions</span>
            <span>{src.journalCount} journals</span>
            <span className="text-slate-500">
              {src.keyCount} keys · {formatBytes(src.totalBytes)} · {formatShortDate(src.lastModified)}
            </span>
          </div>
        </div>

        <button
          type="button"
          disabled={isDisabled}
          onClick={() => setPendingSource(src)}
          className={cn(
            'shrink-0 inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors cursor-pointer',
            isDisabled
              ? 'bg-slate-800 text-slate-500 cursor-not-allowed'
              : 'bg-indigo-600 hover:bg-indigo-500 text-white shadow-sm'
          )}
        >
          {isBusy ? (
            <RefreshCw size={13} className="animate-spin" />
          ) : (
            <Download size={13} />
          )}
          <span>{isBusy ? 'Importing...' : 'Import Complete Save'}</span>
        </button>
      </div>
    );
  };

  return (
    <div id="setting-desktop-import" className="space-y-4 pt-6 border-t border-slate-800">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 text-indigo-400">
          <HardDriveDownload size={20} />
          <h4 className="text-lg font-bold uppercase tracking-widest pr-1">Import Browser Save</h4>
        </div>
        {supportsScan && (
          <button
            type="button"
            disabled={scanning || Boolean(importingId)}
            onClick={() => void runScan()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-800 bg-slate-900 hover:bg-slate-800 text-xs font-semibold text-slate-300 hover:text-slate-100 transition-colors cursor-pointer disabled:opacity-50"
          >
            <RefreshCw size={13} className={cn(scanning && 'animate-spin')} />
            <span>{scanning ? 'Scanning...' : 'Scan Browsers'}</span>
          </button>
        )}
      </div>

      <p className="text-xs text-slate-400 leading-relaxed">
        Read your complete Scholar&apos;s Dungeon save directly from local Chromium browsers (Chrome, Edge, Brave, Vivaldi, Opera, Arc), including progression, Ledger, journals, Expeditions, Passport login, API keys, and UI preferences. Your current desktop data is automatically backed up to disk before importing, and the desktop keeps its own device code and PiP preferences.
      </p>

      {!supportsScan ? (
        <div className="flex items-start gap-2.5 p-3.5 rounded-xl border border-amber-500/30 bg-amber-500/10 text-xs text-amber-400">
          <AlertTriangle size={16} className="shrink-0 mt-0.5" />
          <span>
            Your installed Windows desktop binary does not expose browser save scanning yet. Rebuild and launch the latest desktop shell to enable one-click browser save import.
          </span>
        </div>
      ) : (
        <div className="space-y-3">
          {scanError && (
            <div className="flex items-start gap-2.5 p-3 rounded-xl border border-amber-500/30 bg-amber-500/10 text-xs text-amber-400">
              <AlertTriangle size={15} className="shrink-0 mt-0.5" />
              <span>{scanError}</span>
            </div>
          )}

          {importFeedback && (
            <div
              className={cn(
                'flex items-start gap-2.5 p-3 rounded-xl border text-xs',
                importFeedback.kind === 'error'
                  ? 'border-amber-500/30 bg-amber-500/10 text-amber-400'
                  : 'border-indigo-500/30 bg-indigo-500/10 text-indigo-400'
              )}
            >
              {importFeedback.kind === 'error' ? (
                <AlertTriangle size={15} className="shrink-0 mt-0.5" />
              ) : (
                <CheckCircle2 size={15} className="shrink-0 mt-0.5" />
              )}
              <span>{importFeedback.message}</span>
            </div>
          )}

          {scanning && sources.length === 0 ? (
            <div className="py-6 text-center text-xs text-slate-500 rounded-xl border border-slate-800/80 bg-slate-900/30">
              Scanning local Chromium browser profiles...
            </div>
          ) : productionSources.length === 0 && localDevSources.length === 0 ? (
            <div className="py-6 px-4 text-center text-xs text-slate-500 rounded-xl border border-slate-800/80 bg-slate-900/30">
              No Scholar&apos;s Dungeon saves were found in local Chromium browsers. Open the web app in your browser at least once, then click Scan Browsers.
            </div>
          ) : (
            <>
              {productionSources.length > 0 ? (
                <div className="space-y-2.5">
                  {productionSources.map(renderSourceCard)}
                </div>
              ) : (
                <div className="py-4 px-4 text-xs text-slate-500 rounded-xl border border-slate-800/80 bg-slate-900/30">
                  No production browser saves detected. Local preview saves are listed below.
                </div>
              )}

              {localDevSources.length > 0 && (
                <div className="pt-1 space-y-2">
                  <button
                    type="button"
                    onClick={() => setShowLocalDev((v) => !v)}
                    className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-400 hover:text-slate-200 transition-colors cursor-pointer"
                  >
                    {showLocalDev ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                    <span>
                      {showLocalDev ? 'Hide' : 'Show'} {localDevSources.length} local preview/dev{' '}
                      {localDevSources.length === 1 ? 'save' : 'saves'} (localhost / 127.0.0.1)
                    </span>
                  </button>
                  {showLocalDev && (
                    <div className="space-y-2.5">
                      {localDevSources.map(renderSourceCard)}
                    </div>
                  )}
                </div>
              )}
            </>
          )}
        </div>
      )}

      <ConfirmModal
        isOpen={Boolean(pendingSource)}
        onClose={() => setPendingSource(null)}
        onConfirm={() => {
          void handleConfirmImport();
        }}
        title="Import Complete Browser Save?"
        message={
          pendingSource
            ? `This will replace the current desktop app storage with the save from ${pendingSource.browser} (${pendingSource.profile}) — ${pendingSource.origin} (${pendingSource.sessionsCount} sessions, ${pendingSource.ledgerCount} ledger entries, ${pendingSource.dungeonsCount} expeditions). A full rollback backup of your current desktop storage will be saved to disk first, and your desktop device code and PiP toolbar settings will be preserved.`
            : ''
        }
        confirmText="Backup & Import"
        cancelText="Cancel"
        type="warning"
      />
    </div>
  );
};
