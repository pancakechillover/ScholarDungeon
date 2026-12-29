export const EXPANDED_MAJORS_KEY = 'expedition_expanded_majors';
export const EXPANDED_SUBS_KEY = 'expedition_expanded_subs';
export const EXPEDITION_EXPANSION_EVENT = 'sd:expedition-expansion-change';

export interface ExpeditionExpansionEventDetail {
  key: string;
  ids: string[];
}

export function hasStoredExpandedIds(key: string): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.localStorage.getItem(key) !== null;
  } catch {
    return false;
  }
}

export function readExpandedIds(key: string): string[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(key);
    const parsed = raw ? JSON.parse(raw) : null;
    return Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === 'string') : [];
  } catch {
    return [];
  }
}

export function areIdListsEqual(a: string[], b: string[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

export function writeExpandedIds(key: string, next: string[]): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(key, JSON.stringify(next));
    // Defer dispatch so calling writeExpandedIds from a React state updater never triggers cross-component update warnings.
    queueMicrotask(() => {
      window.dispatchEvent(
        new CustomEvent<ExpeditionExpansionEventDetail>(EXPEDITION_EXPANSION_EVENT, {
          detail: { key, ids: next },
        })
      );
    });
  } catch {
    /* storage disabled */
  }
}
