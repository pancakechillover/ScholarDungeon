import React, { useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Download,
  ExternalLink,
  Loader2,
  RefreshCw,
  Scroll,
  User,
} from 'lucide-react';
import { AppIcon } from '../icons/AppIcon';
import { APP_VERSION, LAST_UPDATE_DATE, LAST_UPDATE_TIME, RELEASE_HISTORY } from '../../version';
import {
  applyAppUpdate,
  fetchLatestVersionManifest,
  triggerServiceWorkerPrefetch,
  type VersionManifest,
} from '../../lib/pwaUpdateClient';

type CheckState = 'idle' | 'checking' | 'up-to-date' | 'available' | 'error';

function categoryTextClass(category: string): string {
  switch (category) {
    case 'Feature':
      return 'text-emerald-400';
    case 'UI':
    case 'UX':
      return 'text-indigo-400';
    case 'Math':
    case 'Sync':
      return 'text-amber-400';
    case 'Bug Fix':
      return 'text-rose-400';
    default:
      return 'text-slate-400';
  }
}

export const AboutSection: React.FC = () => {
  const [checkState, setCheckState] = useState<CheckState>('idle');
  const [lastCheckedAt, setLastCheckedAt] = useState<string>('');
  const [availableManifest, setAvailableManifest] = useState<VersionManifest | null>(null);
  const [isUpdating, setIsUpdating] = useState(false);
  const [updateStatusMessage, setUpdateStatusMessage] = useState('');
  const [showAllHistory, setShowAllHistory] = useState(false);
  const updatingRef = useRef(false);

  const handleCheckUpdates = async () => {
    if (checkState === 'checking' || isUpdating) return;
    setCheckState('checking');
    const result = await fetchLatestVersionManifest();
    const checkedTime = new Date().toLocaleTimeString([], { hour12: false });
    setLastCheckedAt(checkedTime);

    if (result.status === 'available') {
      setAvailableManifest(result.manifest);
      setCheckState('available');
      triggerServiceWorkerPrefetch();
    } else if (result.status === 'up-to-date') {
      setAvailableManifest(null);
      setCheckState('up-to-date');
    } else {
      setCheckState('error');
    }
  };

  const handleApplyUpdate = async () => {
    if (updatingRef.current) return;
    updatingRef.current = true;
    setIsUpdating(true);
    await applyAppUpdate(
      (msg) => setUpdateStatusMessage(msg),
      () => {
        updatingRef.current = false;
        setIsUpdating(false);
        setUpdateStatusMessage('');
      }
    );
  };

  const visibleHistory = showAllHistory ? RELEASE_HISTORY.slice(0, 15) : RELEASE_HISTORY.slice(0, 5);

  return (
    <div className="py-4">
      {/* First fold — spacious classic layout; scrolling down reveals Recent Changes */}
      <div className="min-h-[calc(100dvh-10rem)] flex flex-col justify-center space-y-8">
        {/* Hero — centered icon, title, and single-line plain version metadata */}
        <div className="flex flex-col items-center text-center space-y-4">
          <div className="w-20 h-20 bg-indigo-600 rounded-[22px] flex items-center justify-center shadow-2xl shadow-indigo-600/20 text-white-pure">
            <AppIcon size={48} />
          </div>
          <div>
            <h3 className="text-3xl font-black text-white tracking-tight">Scholar's Dungeon</h3>
            <p className="mt-2 text-xs font-mono text-slate-500">
              {APP_VERSION} · Updated {LAST_UPDATE_DATE} {LAST_UPDATE_TIME.slice(0, 5)}
            </p>
          </div>
        </div>

        {/* Cards group — tighter gap between Software Updates and Project Info/Author */}
        <div className="space-y-4">
        {/* Updates */}
        <div className="bg-slate-800/30 border border-slate-700/50 rounded-xl p-6 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="flex items-start gap-3 min-w-0">
              <div className="mt-0.5 shrink-0">
                {checkState === 'checking' || isUpdating ? (
                  <Loader2 size={18} className="text-indigo-400 animate-spin" />
                ) : checkState === 'available' ? (
                  <Download size={18} className="text-indigo-400" />
                ) : checkState === 'up-to-date' ? (
                  <CheckCircle2 size={18} className="text-emerald-400" />
                ) : checkState === 'error' ? (
                  <AlertCircle size={18} className="text-amber-400" />
                ) : (
                  <RefreshCw size={18} className="text-slate-400" />
                )}
              </div>
              <div className="min-w-0">
                <div className="text-sm font-bold text-white leading-snug">
                  {isUpdating
                    ? updateStatusMessage || 'Updating...'
                    : checkState === 'checking'
                      ? 'Checking for updates...'
                      : checkState === 'available' && availableManifest
                        ? `Update available: ${availableManifest.version}`
                        : checkState === 'up-to-date'
                          ? "You're up to date"
                          : checkState === 'error'
                            ? 'Unable to check for updates'
                            : 'Software Updates'}
                </div>
                <p className="text-xs text-slate-400 mt-1">
                  {checkState === 'available' && availableManifest
                    ? `Installed ${APP_VERSION} → Latest ${availableManifest.version}`
                    : checkState === 'up-to-date'
                      ? `Running latest version ${APP_VERSION}${lastCheckedAt ? ` · Checked at ${lastCheckedAt}` : ''}`
                      : checkState === 'error'
                        ? 'Could not reach version server. Check your connection and try again.'
                        : 'Check manually for a newer build or refresh the app cache.'}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              {checkState === 'available' && availableManifest ? (
                <>
                  <button
                    type="button"
                    disabled={isUpdating}
                    onClick={handleCheckUpdates}
                    className="h-9 px-3 rounded-lg border border-slate-700/70 bg-slate-900/60 hover:bg-slate-800 text-slate-300 text-xs font-bold inline-flex items-center gap-1.5 transition-colors disabled:opacity-50"
                    title="Check again"
                  >
                    <RefreshCw size={13} />
                    Recheck
                  </button>
                  <button
                    type="button"
                    disabled={isUpdating}
                    onClick={handleApplyUpdate}
                    className="h-9 px-3.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold inline-flex items-center gap-1.5 transition-colors disabled:opacity-70"
                  >
                    {isUpdating ? (
                      <Loader2 size={13} className="animate-spin" />
                    ) : (
                      <Download size={13} />
                    )}
                    {isUpdating ? 'Updating...' : 'Refresh to Update'}
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  disabled={checkState === 'checking' || isUpdating}
                  onClick={handleCheckUpdates}
                  className="h-9 px-3.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold inline-flex items-center gap-1.5 transition-colors disabled:opacity-60"
                >
                  <RefreshCw
                    size={13}
                    className={checkState === 'checking' ? 'animate-spin' : ''}
                  />
                  {checkState === 'checking' ? 'Checking...' : 'Check for Updates'}
                </button>
              )}
            </div>
          </div>

          {checkState === 'available' && availableManifest?.latestRelease && (
            <div className="pt-3 border-t border-slate-700/40 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-bold text-slate-200 truncate">
                  {availableManifest.latestRelease.title || availableManifest.version}
                </span>
                {availableManifest.date && (
                  <span className="text-[11px] font-mono text-slate-500 shrink-0">
                    {availableManifest.date}
                  </span>
                )}
              </div>
              {availableManifest.latestRelease.items?.slice(0, 3).map((item, idx) => (
                <div key={idx} className="flex gap-2 text-xs leading-snug">
                  <span className={`shrink-0 font-mono ${categoryTextClass(item.category)}`}>
                    [{item.category}]
                  </span>
                  <span className="text-slate-300">{item.description}</span>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Project Info & Author — spacious cards matching the original About layout */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6 items-stretch">
          <div className="bg-slate-800/30 p-8 rounded-xl border border-slate-700/50 space-y-4">
            <div className="flex items-center gap-2.5 text-indigo-400 mb-4 pb-2">
              <Scroll size={20} />
              <h4 className="text-lg font-bold uppercase tracking-widest pr-1">Project Info</h4>
            </div>
            <p className="text-slate-400 leading-relaxed text-sm sm:text-[15px]">
              Scholar's Dungeon is a gamified learning system designed to turn study sessions into
              an immersive Roguelike adventure. By combining the Pomodoro technique, Expedition
              progression, and a Lyubishev-style time ledger, it helps lifelong learners maintain
              focus and motivation.
            </p>
          </div>

          <div className="bg-slate-800/30 p-8 rounded-xl border border-slate-700/50 space-y-6">
            <div className="flex items-center gap-2.5 text-indigo-400 mb-4 pb-2">
              <User size={20} />
              <h4 className="text-lg font-bold uppercase tracking-widest pr-1">Author &amp; Links</h4>
            </div>

            <div className="space-y-4">
              <div className="flex items-center justify-between gap-3">
                <span className="text-slate-500 text-sm font-bold uppercase tracking-wider leading-none">
                  Author
                </span>
                <span className="text-white font-bold leading-none">Karakn</span>
              </div>
              <div className="flex items-center justify-between gap-3">
                <span className="text-slate-500 text-sm font-bold uppercase tracking-wider leading-none">
                  Email
                </span>
                <a
                  href="mailto:pankechill@outlool.com"
                  className="text-indigo-400 hover:text-indigo-300 transition-colors font-mono text-sm leading-none truncate"
                >
                  pankechill@outlool.com
                </a>
              </div>
              <div className="pt-4 space-y-3">
                <a
                  href="https://github.com/pancakechillover/ScholarDungeon"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex items-center justify-between gap-3 p-3.5 bg-slate-900 rounded-xl border border-slate-700 hover:border-indigo-500 transition-all group"
                >
                  <span className="text-slate-300 text-sm font-bold inline-flex items-center gap-1.5 leading-none">
                    GitHub Repository
                    <ExternalLink size={13} className="text-slate-500 group-hover:text-indigo-400 transition-colors" />
                  </span>
                  <ChevronRight size={16} className="text-slate-500 group-hover:text-indigo-400 transition-colors shrink-0" />
                </a>
                <a
                  href="https://github.com/pancakechillover/ScholarDungeon/blob/main/README.md"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex items-center justify-between gap-3 p-3.5 bg-slate-900 rounded-xl border border-slate-700 hover:border-indigo-500 transition-all group"
                >
                  <span className="text-slate-300 text-sm font-bold inline-flex items-center gap-1.5 leading-none">
                    Documentation (README)
                    <ExternalLink size={13} className="text-slate-500 group-hover:text-indigo-400 transition-colors" />
                  </span>
                  <ChevronRight size={16} className="text-slate-500 group-hover:text-indigo-400 transition-colors shrink-0" />
                </a>
              </div>
            </div>
          </div>
        </div>
        </div>
      </div>

      {/* Recent Changes — placed below the first fold so scrolling reveals it */}
      <div className="mt-10 bg-slate-800/30 border border-slate-700/50 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-700/40 flex items-center justify-between">
          <div className="flex items-center gap-2 text-indigo-400">
            <Scroll size={16} />
            <h4 className="text-xs font-bold uppercase tracking-wider">Recent Changes</h4>
          </div>
          <span className="text-[11px] font-mono text-slate-500">
            {RELEASE_HISTORY.length} releases
          </span>
        </div>

        <div className="divide-y divide-slate-700/30">
          {visibleHistory.map((release) => {
            const shortTitle = release.title.replace(/^Version\s+[\d.]+\s*-\s*/i, '');
            return (
              <div key={release.version} className="px-6 py-3.5 space-y-1.5">
                <div className="flex items-baseline justify-between gap-3">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="text-[11px] font-mono font-bold text-indigo-400 shrink-0">
                      {release.version}
                    </span>
                    <span className="text-xs font-semibold text-slate-200 truncate">
                      {shortTitle}
                    </span>
                  </div>
                  <span className="text-[11px] font-mono text-slate-500 shrink-0">
                    {release.date}
                  </span>
                </div>
                <div className="space-y-1 pl-0.5">
                  {release.items.map((item, idx) => (
                    <div key={idx} className="flex gap-2 text-xs leading-snug">
                      <span className={`shrink-0 font-mono text-[11px] ${categoryTextClass(item.category)}`}>
                        [{item.category}]
                      </span>
                      <span className="text-slate-400">{item.description}</span>
                    </div>
                  ))}
                </div>
              </div>
            );
          })}
        </div>

        {RELEASE_HISTORY.length > 5 && (
          <button
            type="button"
            onClick={() => setShowAllHistory((prev) => !prev)}
            className="w-full py-3 border-t border-slate-700/40 text-xs font-bold text-slate-400 hover:text-white hover:bg-slate-800/40 transition-colors inline-flex items-center justify-center gap-1"
          >
            {showAllHistory ? (
              <>
                Show less <ChevronUp size={14} />
              </>
            ) : (
              <>
                Show more ({Math.min(RELEASE_HISTORY.length, 15) - 5} earlier) <ChevronDown size={14} />
              </>
            )}
          </button>
        )}
      </div>
    </div>
  );
};
