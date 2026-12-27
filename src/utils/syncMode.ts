/**
 * Auto-sync preference resolver.
 *
 * `autoSyncMode` is optional on the save format because it was added after the
 * sync system shipped, so every older save carries no value at all. The loops
 * in App compared it against 'manual' and then branched on 'debounce' or
 * 'interval' — `undefined` matched neither branch, so nothing was ever
 * scheduled, while Settings displayed the blank value as "Manual".
 *
 * Furthermore, Settings now exposes only "Manual" and "Immediate" (`debounce`),
 * treating legacy `'interval'` saves as "Immediate" visually. Resolve legacy
 * `'interval'` to `'debounce'` here too so runtime behavior matches the UI
 * instead of silently deferring edits for 60 minutes.
 */
export type AutoSyncMode = 'manual' | 'debounce';

export const DEFAULT_AUTO_SYNC_MODE: AutoSyncMode = 'debounce';
export const DEFAULT_AUTO_SYNC_DEBOUNCE_SECONDS = 1;

export function resolveAutoSyncMode(state?: { autoSyncMode?: string } | null): AutoSyncMode {
  return state?.autoSyncMode === 'manual' ? 'manual' : 'debounce';
}
