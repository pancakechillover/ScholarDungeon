import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { motion, AnimatePresence } from 'motion/react';
import { Download, Loader2, X } from 'lucide-react';
import { APP_VERSION } from '../../version';
import { RELOAD_PARAM } from '../../lib/pwaUpdate';
import {
  applyAppUpdate,
  fetchLatestVersionManifest,
  triggerServiceWorkerPrefetch,
  type VersionManifest,
} from '../../lib/pwaUpdateClient';

const UPDATE_CHECK_THROTTLE_MS = 5000;

export interface UpdateCheckerProps {
  /** Gates modal visibility (e.g. wait until splash finishes). */
  canShow?: boolean;
  /** Reports initial `/version.json` check completion and whether the modal is open & blocking. */
  onStatusChange?: (status: { initialCheckDone: boolean; isBlocking: boolean }) => void;
}

export function UpdateChecker({ canShow = true, onStatusChange }: UpdateCheckerProps = {}) {
  const [updateAvailable, setUpdateAvailable] = useState<VersionManifest | null>(null);
  const [isOpen, setIsOpen] = useState(false);
  const [initialCheckDone, setInitialCheckDone] = useState(false);
  const [isUpdating, setIsUpdating] = useState(false);
  const [statusMessage, setStatusMessage] = useState('');
  const updatingRef = useRef(false);
  const lastCheckAtRef = useRef(0);
  const initialDoneRef = useRef(false);

  useEffect(() => {
    // Clean up any cache-busting param left by the iOS reload fallback.
    try {
      const url = new URL(window.location.href);
      if (url.searchParams.has(RELOAD_PARAM)) {
        url.searchParams.delete(RELOAD_PARAM);
        window.history.replaceState(null, '', url.toString());
      }
    } catch {
      // Ignore malformed location edge cases.
    }

    let mounted = true;
    const checkForUpdate = async (force = false) => {
      const now = Date.now();
      if (!force && now - lastCheckAtRef.current < UPDATE_CHECK_THROTTLE_MS) return;
      lastCheckAtRef.current = now;

      try {
        const result = await fetchLatestVersionManifest();
        if (result.status === 'available') {
          if (mounted) {
            setUpdateAvailable(result.manifest);
            setIsOpen(true);
          }
          // Start downloading the new SW right away so tapping Refresh is fast.
          triggerServiceWorkerPrefetch();
        }
      } finally {
        if (!initialDoneRef.current) {
          initialDoneRef.current = true;
          if (mounted) setInitialCheckDone(true);
        }
      }
    };

    // Check initially
    checkForUpdate(true);

    // Check again on resume, iOS BFCache restore, window focus, or reconnect
    const handleVisibilityChange = () => {
      if (!document.hidden) {
        checkForUpdate();
      }
    };
    const handlePageShow = (event: PageTransitionEvent) => {
      checkForUpdate(Boolean(event.persisted));
    };
    const handleFocus = () => checkForUpdate();
    const handleOnline = () => checkForUpdate(true);

    // Allow manual triggers (e.g. sidebar version button) to open the modal immediately.
    const handleManualShow = (event: Event) => {
      const detail = (event as CustomEvent<VersionManifest | undefined>).detail;
      if (detail?.version) {
        if (mounted) {
          setUpdateAvailable(detail);
          setIsOpen(true);
        }
        triggerServiceWorkerPrefetch();
      } else {
        checkForUpdate(true);
      }
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('pageshow', handlePageShow);
    window.addEventListener('focus', handleFocus);
    window.addEventListener('online', handleOnline);
    window.addEventListener('sd:show-update-modal', handleManualShow);
    return () => {
      mounted = false;
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('pageshow', handlePageShow);
      window.removeEventListener('focus', handleFocus);
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('sd:show-update-modal', handleManualShow);
    };
  }, []);

  const handleUpdate = async () => {
    if (updatingRef.current) return;
    updatingRef.current = true;

    setIsUpdating(true);
    await applyAppUpdate(
      (msg) => setStatusMessage(msg),
      () => {
        updatingRef.current = false;
        setIsUpdating(false);
        setStatusMessage('');
      }
    );
  };

  const modalVisible = canShow && isOpen && Boolean(updateAvailable);

  useEffect(() => {
    onStatusChange?.({ initialCheckDone, isBlocking: modalVisible });
  }, [initialCheckDone, modalVisible, onStatusChange]);

  if (!updateAvailable) return null;

  return createPortal(
    <AnimatePresence>
      {modalVisible && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center p-4 sm:p-6">
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="absolute inset-0 bg-black/60"
          />
          <motion.div
            initial={{ opacity: 0, scale: 0.95, y: 20 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.95, y: 20 }}
            className="relative flex max-h-[calc(100dvh-2rem)] w-full max-w-md flex-col overflow-hidden rounded-3xl border border-indigo-500/30 bg-slate-900 shadow-2xl sm:max-h-[calc(100dvh-3rem)]"
          >
            {/* Ambient Background Glow */}
            <div className="pointer-events-none absolute inset-x-0 top-0 z-0 h-32 rounded-full bg-indigo-500/10 blur-3xl" />

            <div className="relative z-10 flex shrink-0 items-start justify-between gap-3 px-5 pb-4 pt-5 sm:px-6 sm:pt-6">
              <div className="flex min-w-0 items-center gap-3">
                <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-indigo-500/20 text-indigo-400">
                  {isUpdating ? <Loader2 size={24} className="animate-spin" /> : <Download size={24} />}
                </div>
                <div className="min-w-0">
                  <h3 className="text-xl font-bold tracking-tight text-white">Update Available</h3>
                  <p className="text-xs font-bold text-slate-400">
                    {APP_VERSION} <span className="text-slate-600">→</span>{' '}
                    <span className="text-indigo-400">{updateAvailable.version}</span>
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={isUpdating}
                onClick={() => setIsOpen(false)}
                className="-mr-1 shrink-0 p-2 text-slate-500 transition-colors hover:text-white disabled:opacity-40 disabled:cursor-not-allowed touch-manipulation"
                aria-label="Close"
              >
                <X size={20} />
              </button>
            </div>

            <div className="relative z-10 min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 pb-1 custom-scrollbar sm:px-6">
              {updateAvailable.latestRelease && (
                <div className="mb-4 rounded-2xl border border-slate-700/50 bg-slate-800/50 p-4">
                  <div className="mb-3 flex items-start justify-between gap-3 border-b border-slate-700/50 pb-2">
                    <h4 className="min-w-0 text-sm font-bold leading-snug text-white">
                      {updateAvailable.latestRelease.title}
                    </h4>
                    <span className="shrink-0 font-mono text-[10px] text-slate-400">
                      {updateAvailable.date}
                    </span>
                  </div>
                  <div className="space-y-2">
                    {updateAvailable.latestRelease.items?.slice(0, 3).map((item, idx) => (
                      <div key={idx} className="flex gap-2 text-xs">
                        <span
                          className={`shrink-0 ${
                            item.category === 'Feature'
                              ? 'text-emerald-400'
                              : item.category === 'UI'
                                ? 'text-indigo-400'
                                : item.category === 'Math'
                                  ? 'text-amber-400'
                                  : item.category === 'Bug Fix'
                                    ? 'text-rose-400'
                                    : 'text-slate-400'
                          }`}
                        >
                          [{item.category}]
                        </span>
                        <span className="leading-snug text-slate-300">{item.description}</span>
                      </div>
                    ))}
                    {(updateAvailable.latestRelease.items?.length ?? 0) > 3 && (
                      <p className="mt-2 text-[10px] italic text-slate-500">And more changes...</p>
                    )}
                  </div>
                </div>
              )}
            </div>

            <div className="relative z-20 flex shrink-0 gap-3 px-5 pb-5 pt-2 sm:px-6 sm:pb-6">
              <button
                type="button"
                disabled={isUpdating}
                onClick={() => setIsOpen(false)}
                className="flex-1 min-h-[44px] rounded-xl py-3 text-sm font-bold text-slate-400 transition-colors hover:text-white disabled:opacity-40 disabled:cursor-not-allowed touch-manipulation"
              >
                Later
              </button>
              <button
                type="button"
                disabled={isUpdating}
                aria-busy={isUpdating}
                onClick={handleUpdate}
                className="flex-[2] min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl bg-indigo-600 px-4 py-3 text-sm font-bold text-white shadow-lg shadow-indigo-600/20 transition-all hover:bg-indigo-500 active:scale-[0.98] active:bg-indigo-500 disabled:cursor-wait disabled:opacity-90 touch-manipulation select-none"
              >
                {isUpdating ? (
                  <>
                    <Loader2 size={16} className="animate-spin shrink-0" />
                    <span>{statusMessage || 'Updating...'}</span>
                  </>
                ) : (
                  'Refresh to Update'
                )}
              </button>
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>,
    document.body
  );
}
