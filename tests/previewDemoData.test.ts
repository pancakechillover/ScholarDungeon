import test from 'node:test';
import assert from 'node:assert';
import { format, subDays } from 'date-fns';
import {
  buildPreviewDemoData,
  generateDemoDayBundle,
  ensureDemoDataUpToDate,
  DEMO_LAST_DATE_KEY,
} from '../src/lib/previewDemoData';

function countWords(text?: string): number {
  if (!text) return 0;
  return text.trim().split(/\s+/).filter(Boolean).length;
}

function createMemoryStorage(seed: Record<string, string> = {}): Storage {
  const map = new Map<string, string>(Object.entries(seed));
  return {
    get length() {
      return map.size;
    },
    clear() {
      map.clear();
    },
    getItem(key: string) {
      return map.has(key) ? map.get(key)! : null;
    },
    key(index: number) {
      return Array.from(map.keys())[index] ?? null;
    },
    removeItem(key: string) {
      map.delete(key);
    },
    setItem(key: string, value: string) {
      map.set(key, String(value));
    },
  };
}

test('buildPreviewDemoData populates every single day across 30 days including Ledger entries', () => {
  const now = new Date('2026-12-27T15:30:00');
  const demo = buildPreviewDemoData(now);

  assert.ok(Array.isArray(demo.state.ledgerEntries) && demo.state.ledgerEntries.length > 0);
  assert.ok(Array.isArray(demo.state.ledgerCategories) && demo.state.ledgerCategories.length > 0);
  assert.strictEqual(demo.state.ledgerDefaultsSeeded, true);

  for (let daysAgo = 0; daysAgo < 30; daysAgo++) {
    const dateStr = format(subDays(now, daysAgo), 'yyyy-MM-dd');
    const daySessions = demo.state.history.filter((s) => s.assignedDateStr === dateStr);
    const dayLedger = demo.state.ledgerEntries!.filter((e) => e.settlementDate === dateStr);
    assert.ok(daySessions.length > 0, `Missing sessions for ${dateStr}`);
    assert.ok(dayLedger.length > 0, `Missing ledger entries for ${dateStr}`);
    assert.ok(demo.state.dailyLogs?.[dateStr], `Missing daily log for ${dateStr}`);
  }
});

test('all demo labels, descriptions, rewards, and notes are <= 5 words', () => {
  const now = new Date('2026-12-27T18:00:00');
  const demo = buildPreviewDemoData(now);

  for (const m of demo.majorDungeons) {
    assert.ok(countWords(m.name) <= 5, `Major name too long: ${m.name}`);
    assert.ok(countWords(m.description) <= 5, `Major desc too long: ${m.description}`);
  }
  for (const d of demo.dungeons) {
    assert.ok(countWords(d.name) <= 5, `Dungeon name too long: ${d.name}`);
    assert.ok(countWords(d.description) <= 5, `Dungeon desc too long: ${d.description}`);
    for (const r of d.rewards || []) {
      assert.ok(countWords(r.rewardText) <= 5, `Reward text too long: ${r.rewardText}`);
    }
  }
  for (const s of demo.state.history) {
    assert.ok(countWords(s.rewardName) <= 5, `Session reward too long: ${s.rewardName}`);
    assert.ok(countWords(s.note) <= 5, `Session note too long: ${s.note}`);
  }
  for (const e of demo.state.ledgerEntries || []) {
    assert.ok(countWords(e.event) <= 5, `Ledger event too long: ${e.event}`);
    assert.ok(countWords(e.goal) <= 5, `Ledger goal too long: ${e.goal}`);
    assert.ok(countWords(e.output) <= 5, `Ledger output too long: ${e.output}`);
    assert.ok(countWords(e.note) <= 5, `Ledger note too long: ${e.note}`);
  }
  for (const rh of demo.state.rewardHistory) {
    assert.ok(countWords(rh.name) <= 5, `Reward history name too long: ${rh.name}`);
    assert.ok(countWords(rh.rewardText) <= 5, `Reward history text too long: ${rh.rewardText}`);
  }
  for (const item of demo.state.shopItems || []) {
    assert.ok(countWords(item.name) <= 5, `Shop item name too long: ${item.name}`);
    assert.ok(countWords(item.description) <= 5, `Shop item desc too long: ${item.description}`);
  }
  for (const log of Object.values(demo.state.dailyLogs || {})) {
    assert.ok(countWords(log.title) <= 5, `Daily title too long: ${log.title}`);
    assert.ok(countWords(log.reflection) <= 5, `Daily reflection too long: ${log.reflection}`);
  }
});

test('early-morning today generation creates valid non-overlapping non-future entries', () => {
  const earlyNow = new Date('2026-12-27T02:15:00');
  const day = generateDemoDayBundle(earlyNow, { now: earlyNow });

  assert.ok(day.sessions.length >= 1);
  assert.ok(day.ledgerEntries.length >= 1);

  for (const e of day.ledgerEntries) {
    const startMs = new Date(e.startedAt).getTime();
    const endMs = new Date(e.endedAt!).getTime();
    assert.ok(endMs > startMs, 'Ledger entry must have positive duration');
    assert.ok(endMs <= earlyNow.getTime(), 'Ledger entry must not be in the future');
  }
});

test('ensureDemoDataUpToDate auto-generates missing days when the calendar advances', () => {
  const day1 = new Date('2026-12-25T16:00:00');
  const day3 = new Date('2026-12-27T16:00:00');
  const demo = buildPreviewDemoData(day1);
  const storage = createMemoryStorage({
    scholars_dungeon_state: JSON.stringify(demo.state),
    [DEMO_LAST_DATE_KEY]: '2026-12-25',
  });

  const changed = ensureDemoDataUpToDate(day3, storage);
  assert.strictEqual(changed, true);

  const updated = JSON.parse(storage.getItem('scholars_dungeon_state')!);
  assert.strictEqual(storage.getItem(DEMO_LAST_DATE_KEY), '2026-12-27');
  assert.ok(updated.history.some((s: any) => s.assignedDateStr === '2026-12-26'));
  assert.ok(updated.history.some((s: any) => s.assignedDateStr === '2026-12-27'));
  assert.ok(updated.ledgerEntries.some((e: any) => e.settlementDate === '2026-12-26'));
  assert.ok(updated.ledgerEntries.some((e: any) => e.settlementDate === '2026-12-27'));
});
