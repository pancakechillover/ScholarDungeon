import type { AppState } from '../types';
import { getSessionSettlementDate, getSettlementDay } from './utils';

export type DatePickerIndicatorMap = Record<string, { highlight?: boolean; star?: boolean }>;

/**
 * Builds a unified map of dates that contain any user record (Ledger entry,
 * focus session, daily log / reflection / sleep, or agenda item) so every
 * DatePicker across the app highlights recorded days consistently.
 */
export function buildDateRecordIndicators(
  state: Pick<AppState, 'ledgerEntries' | 'history' | 'dailyLogs' | 'todayTodos' | 'timeSettings'>
): DatePickerIndicatorMap {
  const map: DatePickerIndicatorMap = {};

  const markHighlight = (dateStr?: string | null) => {
    if (!dateStr || !/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return;
    if (!map[dateStr]) map[dateStr] = { highlight: true };
    else if (!map[dateStr].highlight) map[dateStr] = { ...map[dateStr], highlight: true };
  };

  const markStar = (dateStr?: string | null) => {
    if (!dateStr || !/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return;
    map[dateStr] = { highlight: true, star: true };
  };

  for (const entry of state.ledgerEntries || []) {
    const day =
      entry.settlementDate ||
      (entry.startedAt ? getSettlementDay(new Date(entry.startedAt), state.timeSettings) : '');
    markHighlight(day);
  }

  for (const session of state.history || []) {
    markHighlight(getSessionSettlementDate(session, state.timeSettings));
  }

  for (const [dateStr, log] of Object.entries(state.dailyLogs || {})) {
    if (!log) continue;
    const hasJournal = Boolean(
      log.reflection?.trim() || log.title?.trim() || (log.rating && log.rating > 0)
    );
    const hasSleep = Boolean(log.sleepDurationMin && log.sleepDurationMin > 0) || Boolean(log.wakeTime);
    if (hasJournal) markStar(dateStr);
    else if (hasSleep || log.mood) markHighlight(dateStr);
  }

  for (const todo of state.todayTodos || []) {
    if (todo?.date) markHighlight(todo.date);
  }

  return map;
}
