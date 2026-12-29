import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyRematchUnclassifiedLedgerEntries,
  applySleepRecordToLedgerAndLogs,
  applyStartOfDaySleepEntry,
  buildInitialLedgerDefaults,
  buildLedgerListRowsForDay,
  buildListPointIso,
  buildLiveTimerLedgerEntries,
  buildPointIso,
  closeOpenEntriesBeforeWake,
  computeCategoryTagBreakdown,
  computeDayLedgerStats,
  DEFAULT_LEDGER_CATEGORIES,
  detectLedgerDayAnomalies,
  detectLedgerListRowAnomalies,
  getDaySleepSummaryFromLedger,
  getEntryDurationMinutes,
  getLedgerEntrySettlementDate,
  getLeisureCategoryId,
  getTrailingEndAnchor,
  insertPointEntry,
  isLiveTimerLedgerEntry,
  LEDGER_CAT_IDS,
  matchTagByLabel,
  mergeImportedLedgerEntries,
  normalizeSleepEntrySettlementDates,
  parseClockInput,
  parseShorthandLedgerText,
  previewRematchUnclassifiedLedgerEntries,
  resolveCategoryFromTag,
  resolveSleepStartIsoBeforeEnd,
  splitLedgerEntry,
  splitLedgerEntryIntoParts,
  summarizeLedgerDayAudit,
  syncDailyLogsFromLedgerSleepChange,
  updateEntryEndTime,
  updatePointStartTime,
} from '../src/lib/ledgerUtils';
import JSZip from 'jszip';
import {
  excelFractionToHHMM,
  excelSerialToDateString,
  parseLyubishevXlsxBuffer,
} from '../src/lib/ledgerExcelImport';
import { readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';

test('buildInitialLedgerDefaults seeds 7 categories and 9 linked starter tags', () => {
  const init = buildInitialLedgerDefaults([]);
  assert.equal(init.ledgerCategories.length, 7);
  assert.deepEqual(
    init.ledgerCategories.map((c) => c.name),
    ['Work', 'Study', 'Life', 'Leisure', 'Social', 'Sleep', 'Drift']
  );
  assert.equal(init.tags.length, 9);
  const thesis = init.tags.find((t) => t.name === 'Thesis');
  assert.equal(thesis?.categoryId, LEDGER_CAT_IDS.work);
  assert.equal(resolveCategoryFromTag(thesis?.id, init.tags), LEDGER_CAT_IDS.work);
});

test('parseClockInput normalizes compact and colon time strings', () => {
  assert.equal(parseClockInput('1018'), '10:18');
  assert.equal(parseClockInput('9:5'), '09:05');
  assert.equal(parseClockInput('0:24'), '00:24');
  assert.equal(parseClockInput('23:59'), '23:59');
  assert.equal(parseClockInput('25:00'), null);
});

test('insertPointEntry auto-chains previous entry and updatePointStartTime ripples cleanly', () => {
  const t1 = buildPointIso('2026-12-15', '10:00');
  const t2 = buildPointIso('2026-12-15', '11:00', t1);
  const t3 = buildPointIso('2026-12-15', '12:30', t2);

  let list = insertPointEntry([], {
    settlementDate: '2026-12-15',
    startedAt: t1,
    event: 'Thesis',
    categoryId: LEDGER_CAT_IDS.work,
    source: 'point',
  }).entries;

  list = insertPointEntry(list, {
    settlementDate: '2026-12-15',
    startedAt: t2,
    event: 'Lunch',
    categoryId: LEDGER_CAT_IDS.life,
    source: 'point',
  }).entries;

  list = insertPointEntry(list, {
    settlementDate: '2026-12-15',
    startedAt: t3,
    event: 'Reading',
    categoryId: LEDGER_CAT_IDS.study,
    source: 'point',
  }).entries;

  assert.equal(list.length, 3);
  assert.equal(getEntryDurationMinutes(list[0]), 60);
  assert.equal(getEntryDurationMinutes(list[1]), 90);

  // Ripple second entry start from 11:00 -> 11:15
  const t2Updated = buildPointIso('2026-12-15', '11:15', t1);
  const rippled = updatePointStartTime(list, list[1].id, t2Updated);
  assert.equal(getEntryDurationMinutes(rippled[0]), 75);
  assert.equal(getEntryDurationMinutes(rippled[1]), 75);

  // Moving start time across a settlement day boundary updates settlementDate
  const nightOwlSettings = {
    morning: { start: 4, end: 12 },
    afternoon: { start: 12, end: 18 },
    night: { start: 18, end: 4 },
  };
  const crossDayIso = new Date(2026, 11, 16, 5, 30, 0, 0).toISOString();
  const shifted = updatePointStartTime(list, list[2].id, crossDayIso, nightOwlSettings);
  const shiftedEntry = shifted.find((e) => e.id === list[2].id)!;
  assert.equal(shiftedEntry.settlementDate, '2026-12-16');

  // Moving start time to 02:30 (before 04:00 reset) stays on 2026-12-15
  const preResetIso = new Date(2026, 11, 16, 2, 30, 0, 0).toISOString();
  const stayed = updatePointStartTime(shifted, list[2].id, preResetIso, nightOwlSettings);
  assert.equal(stayed.find((e) => e.id === list[2].id)?.settlementDate, '2026-12-15');
});

test('splitLedgerEntry splits a mixed block into two estimated contiguous segments', () => {
  const t1 = buildPointIso('2026-12-15', '19:00');
  const t2 = buildPointIso('2026-12-15', '20:20', t1);
  const splitIso = buildPointIso('2026-12-15', '19:45', t1);

  const split = splitLedgerEntry(
    [
      {
        id: 'e1',
        settlementDate: '2026-12-15',
        startedAt: t1,
        endedAt: t2,
        event: 'Dinner + Gaming',
        categoryId: LEDGER_CAT_IDS.life,
        source: 'point',
      },
    ],
    'e1',
    splitIso,
    { event: 'Gaming', categoryId: LEDGER_CAT_IDS.leisure }
  );

  assert.equal(split.length, 2);
  assert.equal(getEntryDurationMinutes(split[0]), 45);
  assert.equal(getEntryDurationMinutes(split[1]), 35);
  assert.equal(split[0].estimated, true);
  assert.equal(split[1].estimated, true);
  assert.equal(split[1].categoryId, LEDGER_CAT_IDS.leisure);
});

test('splitLedgerEntryIntoParts splits a mixed block into multiple contiguous estimated segments', () => {
  const t1 = buildPointIso('2026-12-15', '19:00');
  const t2 = buildPointIso('2026-12-15', '20:20', t1);
  const original = {
    id: 'e1',
    settlementDate: '2026-12-15',
    startedAt: t1,
    endedAt: t2,
    event: 'Dinner + Gaming + Walk',
    categoryId: LEDGER_CAT_IDS.life,
    tagId: 'tag_dinner',
    goal: 'Keep the evening',
    note: 'Estimate the split',
    output: 'none',
    location: 'Home',
    source: 'point' as const,
    linkedSessionId: 's1',
  };
  const unrelated = {
    id: 'e2',
    settlementDate: '2026-12-15',
    startedAt: buildPointIso('2026-12-15', '21:00', t2),
    endedAt: buildPointIso('2026-12-15', '22:00', t2),
    event: 'Reading',
    categoryId: LEDGER_CAT_IDS.study,
    source: 'point' as const,
  };

  const split = splitLedgerEntryIntoParts([original, unrelated], 'e1', [
    { durationMin: 30, event: 'Dinner', categoryId: LEDGER_CAT_IDS.life, tagId: 'tag_dinner' },
    { durationMin: 25, event: 'Gaming', categoryId: LEDGER_CAT_IDS.leisure },
    { durationMin: 25, event: 'Walk', categoryId: LEDGER_CAT_IDS.leisure, tagId: 'tag_walk' },
  ]);

  assert.equal(split.length, 4);
  const parts = split.filter((entry) => entry.id !== 'e2');
  assert.equal(parts.length, 3);
  assert.equal(parts[0].id, 'e1');
  assert.equal(parts[0].event, 'Dinner');
  assert.equal(parts[0].tagId, 'tag_dinner');
  assert.equal(parts[0].goal, 'Keep the evening');
  assert.equal(parts[0].note, 'Estimate the split');
  assert.equal(parts[0].output, 'none');
  assert.equal(parts[0].location, 'Home');
  assert.equal(parts[1].event, 'Gaming');
  assert.equal(parts[1].categoryId, LEDGER_CAT_IDS.leisure);
  assert.equal(parts[1].output, undefined);
  assert.equal(parts[1].location, 'Home');
  assert.equal(parts[2].event, 'Walk');
  assert.equal(parts[2].tagId, 'tag_walk');
  assert.deepEqual(
    parts.map((entry) => getEntryDurationMinutes(entry)),
    [30, 25, 25]
  );
  assert.equal(parts[0].endedAt, parts[1].startedAt);
  assert.equal(parts[1].endedAt, parts[2].startedAt);
  assert.equal(parts[2].endedAt, t2);
  assert.ok(parts.every((entry) => entry.estimated === true));
  assert.ok(parts.every((entry) => entry.linkedSessionId === undefined));
  assert.ok(split.some((entry) => entry.id === 'e2'));
});

test('splitLedgerEntryIntoParts rejects invalid cuts without changing the list', () => {
  const t1 = buildPointIso('2026-12-15', '19:00');
  const t2 = buildPointIso('2026-12-15', '20:00', t1);
  const entries = [
    {
      id: 'e1',
      settlementDate: '2026-12-15',
      startedAt: t1,
      endedAt: t2,
      event: 'Mixed',
      categoryId: LEDGER_CAT_IDS.life,
      source: 'point' as const,
    },
  ];
  assert.equal(
    splitLedgerEntryIntoParts(entries, 'e1', [
      { durationMin: 30, event: 'A', categoryId: null },
      { durationMin: 0, event: 'B', categoryId: null },
    ]),
    entries
  );
  assert.equal(
    splitLedgerEntryIntoParts(entries, 'e1', [
      { durationMin: 40, event: 'A', categoryId: null },
      { durationMin: 30, event: 'B', categoryId: null },
    ]),
    entries
  );
  assert.equal(
    splitLedgerEntryIntoParts(entries, 'missing', [
      { durationMin: 30, event: 'A', categoryId: null },
      { durationMin: 30, event: 'B', categoryId: null },
    ]),
    entries
  );
});

test('parseShorthandLedgerText parses inline notebook shorthand and closes trailing anchor', () => {
  const { ledgerCategories, tags } = buildInitialLedgerDefaults([]);
  const parsed = parseShorthandLedgerText(
    '1018 玩手机 1100 写论文 1230 吃饭 1300',
    '2026-12-15',
    ledgerCategories,
    tags
  );
  assert.equal(parsed.length, 3);
  assert.equal(getEntryDurationMinutes(parsed[0]), 42);
  assert.equal(parsed[0].categoryId, LEDGER_CAT_IDS.drift);
  assert.equal(getEntryDurationMinutes(parsed[1]), 90);
  assert.equal(parsed[1].categoryId, LEDGER_CAT_IDS.work);
  assert.equal(getEntryDurationMinutes(parsed[2]), 30);
  assert.equal(parsed[2].categoryId, LEDGER_CAT_IDS.life);
});

test('mergeImportedLedgerEntries prefers imported ledger on conflicting dates', () => {
  const existing = [
    {
      id: 'old_1',
      settlementDate: '2026-12-10',
      startedAt: buildPointIso('2026-12-10', '10:00'),
      endedAt: buildPointIso('2026-12-10', '11:00'),
      event: 'Legacy Focus',
      categoryId: LEDGER_CAT_IDS.work,
      source: 'legacy_session' as const,
    },
    {
      id: 'keep_1',
      settlementDate: '2026-11-20',
      startedAt: buildPointIso('2026-11-20', '10:00'),
      endedAt: buildPointIso('2026-11-20', '11:00'),
      event: 'Earlier Unconflicted',
      categoryId: LEDGER_CAT_IDS.work,
      source: 'legacy_session' as const,
    },
  ];
  const imported = [
    {
      id: 'xls_1',
      settlementDate: '2026-12-10',
      startedAt: buildPointIso('2026-12-10', '07:21'),
      endedAt: buildPointIso('2026-12-10', '07:47'),
      event: 'Excel Entry',
      categoryId: LEDGER_CAT_IDS.life,
      source: 'excel_import' as const,
    },
  ];

  const { merged, replacedCount } = mergeImportedLedgerEntries(existing, imported);
  assert.equal(replacedCount, 1);
  assert.equal(merged.length, 2);
  assert.equal(merged.some((e) => e.id === 'old_1'), false);
  assert.equal(merged.some((e) => e.id === 'keep_1'), true);
  assert.equal(merged.some((e) => e.id === 'xls_1'), true);
});

test('excel date/time serial converters work accurately', () => {
  assert.equal(excelSerialToDateString(46353), '2026-11-27');
  assert.equal(excelFractionToHHMM(14.5 / 24), '14:30');
});

test('parseLyubishevXlsxBuffer imports real v9 workbook cleanly when present', async () => {
  const v9Path = resolve(process.cwd(), '..', 'lyubishev_records_202612_v9.xlsx');
  if (!existsSync(v9Path)) return;
  const buf = readFileSync(v9Path);
  const { ledgerCategories, tags } = buildInitialLedgerDefaults([]);
  const preview = await parseLyubishevXlsxBuffer(buf, ledgerCategories, tags);
  assert.equal(preview.sheetName, '明细记录');
  assert.ok(preview.dates.length >= 17, `Expected >=17 dates, got ${preview.dates.length}`);
  assert.ok(preview.entries.length >= 346, `Expected >=346 entries, got ${preview.entries.length}`);
  const bd = computeCategoryTagBreakdown(preview.entries, ledgerCategories, tags);
  assert.ok(bd.awakeTotal > 14000, `Expected >14000 awake minutes, got ${bd.awakeTotal}`);
});

test('applyStartOfDaySleepEntry creates a Sleep block even when non-sleep point entries exist', () => {
  const day = '2026-12-18';
  const wakeIso = buildPointIso(day, '07:00', undefined, 4);
  const existing = [
    {
      id: 'p1',
      settlementDate: day,
      startedAt: buildPointIso(day, '08:00', undefined, 4),
      endedAt: buildPointIso(day, '08:30', undefined, 4),
      event: 'Reading',
      categoryId: 'cat_work',
      source: 'point',
    },
  ] as any[];
  const out = applyStartOfDaySleepEntry(existing, {
    dateStr: day,
    wakeTime: '07:00',
    sleepTime: '23:30',
    sleepDurationMin: 450,
    dayStartHour: 4,
    sleepCategoryId: 'cat_sleep',
  });
  assert.equal(out.length, 2);
  const sleep = out.find((e) => e.event === 'Sleep');
  assert.ok(sleep);
  assert.equal(sleep.categoryId, 'cat_sleep');
  assert.equal(sleep.settlementDate, day);
  assert.equal(sleep.endedAt, wakeIso);
  assert.equal(sleep.startedAt, new Date(new Date(wakeIso).getTime() - 450 * 60_000).toISOString());
});

test('applyStartOfDaySleepEntry closes an open Sleep entry at wake time', () => {
  const day = '2026-12-18';
  const wakeIso = buildPointIso(day, '07:10', undefined, 4);
  const openSleep = {
    id: 's-open',
    settlementDate: '2026-12-17',
    startedAt: '2026-12-17T15:30:00.000Z',
    endedAt: undefined,
    event: 'Sleep',
    categoryId: 'cat_sleep',
    source: 'timed',
  } as any;
  const out = applyStartOfDaySleepEntry([openSleep], {
    dateStr: day,
    wakeTime: '07:10',
    sleepTime: '23:30',
    sleepDurationMin: 450,
    dayStartHour: 4,
    sleepCategoryId: 'cat_sleep',
  });
  assert.equal(out.length, 1);
  assert.equal(out[0].endedAt, wakeIso);
  assert.equal(out[0].startedAt, openSleep.startedAt);
});

test('applyStartOfDaySleepEntry updates an existing primary Sleep block in place without duplicating', () => {
  const day = '2026-12-18';
  const existingSleep = {
    id: 'slp-1',
    settlementDate: day,
    startedAt: '2026-12-17T15:00:00.000Z',
    endedAt: buildPointIso(day, '07:00', undefined, 4),
    event: 'Sleep',
    categoryId: 'cat_sleep',
    source: 'point',
  } as any;
  const out = applyStartOfDaySleepEntry([existingSleep], {
    dateStr: day,
    wakeTime: '07:30',
    sleepTime: '23:00',
    sleepDurationMin: 480,
    dayStartHour: 4,
    sleepCategoryId: 'cat_sleep',
  });
  const expectedWakeIso = buildPointIso(day, '07:30', undefined, 4);
  const expectedStartIso = new Date(new Date(expectedWakeIso).getTime() - 480 * 60_000).toISOString();
  assert.equal(out.length, 1);
  assert.equal(out[0].id, 'slp-1');
  assert.equal(out[0].startedAt, expectedStartIso);
  assert.equal(out[0].endedAt, expectedWakeIso);
  assert.equal(out[0].settlementDate, day);
});

test('applyStartOfDaySleepEntry leaves entries untouched without sleep data', () => {
  const day = '2026-12-18';
  const existing = [
    {
      id: 'p1',
      settlementDate: day,
      startedAt: buildPointIso(day, '08:00', undefined, 4),
      endedAt: buildPointIso(day, '09:00', undefined, 4),
      event: 'Reading',
      categoryId: 'cat_work',
      source: 'point',
    },
  ] as any[];
  const out = applyStartOfDaySleepEntry(existing, {
    dateStr: day,
    wakeTime: '07:00',
    sleepTime: undefined,
    sleepDurationMin: 0,
    dayStartHour: 4,
    sleepCategoryId: 'cat_sleep',
  });
  assert.equal(out, existing);
});

test('past-day open entries clamp to their settlement day end in durations and stats', () => {
  const startedAt = new Date(2026, 11, 10, 22, 0).toISOString();
  const entry = {
    id: 'open-1',
    settlementDate: '2026-12-10',
    startedAt,
    event: 'Reading',
    categoryId: 'cat_work',
    source: 'point',
  } as any;
  const nowMs = new Date(2026, 11, 12, 13, 0).getTime();
  // 22:00 -> next day 08:00 settlement boundary = 10h
  assert.equal(getEntryDurationMinutes(entry, nowMs), 600);
  const categories = buildInitialLedgerDefaults([]).ledgerCategories;
  const stats = computeDayLedgerStats([entry], categories, '2026-12-10', nowMs);
  assert.equal(stats.awakeMinutes, 600);
  assert.equal(stats.productiveMinutes, 600);
  const nextDayStats = computeDayLedgerStats([entry], categories, '2026-12-11', nowMs);
  assert.equal(nextDayStats.awakeMinutes, 0);
  const breakdown = computeCategoryTagBreakdown([entry], categories, [], nowMs);
  assert.equal(breakdown.awakeTotal, 600);
});

test('pause entries do not count as unclassified in stats or breakdown', () => {
  const day = '2026-12-10';
  const entries = [
    {
      id: 'w1',
      settlementDate: day,
      startedAt: new Date(2026, 11, 10, 10, 0).toISOString(),
      endedAt: new Date(2026, 11, 10, 11, 0).toISOString(),
      event: 'Work',
      categoryId: 'cat_work',
      source: 'point',
    },
    {
      id: 'p1',
      settlementDate: day,
      startedAt: new Date(2026, 11, 10, 11, 0).toISOString(),
      endedAt: new Date(2026, 11, 10, 11, 30).toISOString(),
      event: 'Paused',
      categoryId: null,
      isPause: true,
      source: 'pause',
    },
  ] as any[];
  const categories = buildInitialLedgerDefaults([]).ledgerCategories;
  const stats = computeDayLedgerStats(entries, categories, day);
  assert.equal(stats.awakeMinutes, 60);
  assert.equal(stats.productiveMinutes, 60);
  assert.equal(stats.unclassifiedCount, 0);
  assert.equal(stats.byCategory.__unclassified__, undefined);
  const breakdown = computeCategoryTagBreakdown(entries, categories, []);
  assert.equal(breakdown.awakeTotal, 60);
  assert.equal(
    breakdown.items.some((i) => i.categoryId === null && i.minutes > 0),
    false
  );
});

test('getLeisureCategoryId falls back when the built-in Leisure category is unavailable', () => {
  const defaults = buildInitialLedgerDefaults([]).ledgerCategories;
  assert.equal(getLeisureCategoryId(defaults), LEDGER_CAT_IDS.leisure);
  const archivedLeisure = defaults.map((c) =>
    c.id === LEDGER_CAT_IDS.leisure ? { ...c, archived: true } : c
  );
  assert.equal(getLeisureCategoryId(archivedLeisure), LEDGER_CAT_IDS.work);
  const noLeisure = defaults.filter((c) => c.id !== LEDGER_CAT_IDS.leisure);
  assert.equal(getLeisureCategoryId(noLeisure), LEDGER_CAT_IDS.work);
  assert.equal(getLeisureCategoryId([]), LEDGER_CAT_IDS.leisure);
});

test('closeOpenEntriesBeforeWake closes stale non-sleep entries at sleep start and caps old days', () => {
  const cutoff = new Date(2026, 11, 10, 23, 0).toISOString();
  const entries = [
    {
      id: 'recent',
      settlementDate: '2026-12-10',
      startedAt: new Date(2026, 11, 10, 22, 0).toISOString(),
      event: 'Reading',
      categoryId: 'cat_study',
      source: 'point',
    },
    {
      id: 'old',
      settlementDate: '2026-12-09',
      startedAt: new Date(2026, 11, 9, 22, 0).toISOString(),
      event: 'Coding',
      categoryId: 'cat_work',
      source: 'point',
    },
    {
      id: 'sleep',
      settlementDate: '2026-12-10',
      startedAt: new Date(2026, 11, 10, 23, 0).toISOString(),
      event: 'Sleep',
      categoryId: 'cat_sleep',
      source: 'point',
    },
  ] as any[];
  const out = closeOpenEntriesBeforeWake(entries, {
    dateStr: '2026-12-11',
    wakeTime: '07:00',
    sleepTime: '23:00',
    sleepDurationMin: 480,
    dayStartHour: 8,
    sleepCategoryId: 'cat_sleep',
  });
  assert.equal(out.find((e) => e.id === 'recent')!.endedAt, cutoff);
  assert.equal(
    out.find((e) => e.id === 'old')!.endedAt,
    new Date(2026, 11, 10, 8, 0).toISOString()
  );
  assert.equal(out.find((e) => e.id === 'sleep')!.endedAt, undefined);
});

test('insertPointEntry closes an open entry from a previous settlement day at its day end', () => {
  const entries = [
    {
      id: 'old-open',
      settlementDate: '2026-12-10',
      startedAt: new Date(2026, 11, 10, 22, 0).toISOString(),
      event: 'Reading',
      categoryId: 'cat_study',
      source: 'point',
    },
  ] as any[];
  const { entries: out } = insertPointEntry(entries, {
    settlementDate: '2026-12-11',
    startedAt: new Date(2026, 11, 11, 9, 0).toISOString(),
    event: 'New Task',
    categoryId: 'cat_work',
    source: 'point',
  });
  const closed = out.find((e) => e.id === 'old-open')!;
  assert.equal(closed.endedAt, new Date(2026, 11, 11, 8, 0).toISOString());
  assert.equal(getEntryDurationMinutes(closed), 600);
});

test('parseLyubishevXlsxBuffer handles self-closing empty cells and explicit secondary tag column', async () => {
  const zip = new JSZip();
  zip.file(
    'xl/workbook.xml',
    '<?xml version="1.0" encoding="UTF-8"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="明细记录" sheetId="1" r:id="rId1"/></sheets></workbook>'
  );
  zip.file(
    'xl/_rels/workbook.xml.rels',
    '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/sharedStrings" Target="sharedStrings.xml"/></Relationships>'
  );
  const strings = [
    '日期',
    '星期',
    '开始时间',
    '时长',
    '事件',
    '分类',
    '二级分类',
    'note',
    '产出',
    '是否估算拆分',
    '2026-12-17',
    '09:00',
    '扩大核心基因筛选范围',
    '工作',
    '论文',
    '跑了CheckSft',
    '是',
    '10:00',
    '改柳比歇夫',
    '学习',
    '代码',
    '11:00',
    '无归属测试',
  ];
  zip.file(
    'xl/sharedStrings.xml',
    `<?xml version="1.0" encoding="UTF-8"?><sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="${strings.length}" uniqueCount="${strings.length}">${strings.map((s) => `<si><t>${s}</t></si>`).join('')}</sst>`
  );
  // Row 2 has self-closing empty note (H2) before paired output (I2) & est (J2)
  // Row 3 has self-closing empty note (H3) and output (I3) and est (J3)
  // Row 4 has self-closing empty category (F4) & tag (G4) before paired output (I4)
  zip.file(
    'xl/worksheets/sheet1.xml',
    `<?xml version="1.0" encoding="UTF-8"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>` +
      `<row r="1">${[0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map((i) => `<c r="${String.fromCharCode(65 + i)}1" t="s"><v>${i}</v></c>`).join('')}</row>` +
      `<row r="2"><c r="A2" t="s"><v>10</v></c><c r="C2" t="s"><v>11</v></c><c r="E2" t="s"><v>12</v></c><c r="F2" t="s"><v>13</v></c><c r="G2" t="s"><v>14</v></c><c r="H2" s="1"/><c r="I2" t="s"><v>15</v></c><c r="J2" t="s"><v>16</v></c></row>` +
      `<row r="3"><c r="A3" t="s"><v>10</v></c><c r="C3" t="s"><v>17</v></c><c r="E3" t="s"><v>18</v></c><c r="F3" t="s"><v>19</v></c><c r="G3" t="s"><v>20</v></c><c r="H3" s="1"/><c r="I3" s="1"/><c r="J3" s="1"/></row>` +
      `<row r="4"><c r="A4" t="s"><v>10</v></c><c r="C4" t="s"><v>21</v></c><c r="E4" t="s"><v>22</v></c><c r="F4" s="1"/><c r="G4" s="1"/><c r="H4" s="1"/><c r="I4" t="s"><v>15</v></c><c r="J4" s="1"/></row>` +
      `</sheetData></worksheet>`
  );
  const buf = await zip.generateAsync({ type: 'uint8array' });
  const init = buildInitialLedgerDefaults([]);
  const tags = [
    ...init.tags,
    { id: 'tag_thesis_zh', name: '论文', color: 'indigo' as const, categoryId: LEDGER_CAT_IDS.work },
    { id: 'tag_code_zh', name: '代码', color: 'sky' as const, categoryId: LEDGER_CAT_IDS.study },
  ];

  const preview = await parseLyubishevXlsxBuffer(buf, init.ledgerCategories, tags, undefined, 4);
  assert.deepEqual(preview.rawTags, ['论文', '代码']);
  assert.equal(preview.entries.length, 3);

  assert.equal(preview.entries[0].categoryId, LEDGER_CAT_IDS.work);
  assert.equal(preview.entries[0].tagId, 'tag_thesis_zh');
  assert.equal(preview.entries[0].note, undefined);
  assert.equal(preview.entries[0].output, '跑了CheckSft');
  assert.equal(preview.entries[0].estimated, true);

  assert.equal(preview.entries[1].categoryId, LEDGER_CAT_IDS.study);
  assert.equal(preview.entries[1].tagId, 'tag_code_zh');
  assert.equal(preview.entries[1].note, undefined);
  assert.equal(preview.entries[1].output, undefined);
  assert.equal(preview.entries[1].estimated, undefined);

  assert.equal(preview.entries[2].categoryId, null);
  assert.equal(preview.entries[2].tagId, undefined);
  assert.equal(preview.entries[2].note, undefined);
  assert.equal(preview.entries[2].output, '跑了CheckSft');

  assert.equal(matchTagByLabel('代码', tags, LEDGER_CAT_IDS.study)?.id, 'tag_code_zh');
  assert.equal(matchTagByLabel('论文', tags, LEDGER_CAT_IDS.work)?.id, 'tag_thesis_zh');
});

test('buildLiveTimerLedgerEntries emits live virtual entries for Stopwatch, Countdown, Pause, and Rest', () => {
  const { ledgerCategories, tags } = buildInitialLedgerDefaults([]);
  const nowMs = new Date(2026, 11, 25, 15, 30, 0, 0).getTime();
  const baseStopwatch = {
    isRunning: false,
    isPaused: false,
    segmentStartMs: null,
    pauseStartMs: null,
    pauseEvent: '',
    event: '',
    categoryId: null,
    tagId: undefined,
    expeditionId: null,
    uncommittedMs: 0,
  };
  const dungeons = [
    {
      id: 'd1',
      name: 'Thesis Chapter 3',
      tagIds: [tags[0].id],
    },
  ] as any[];

  // Idle -> empty
  const idle = buildLiveTimerLedgerEntries({
    timerMode: 'stopwatch',
    isTimerActive: false,
    isResting: false,
    isRestOvertime: false,
    activeRestStartMs: null,
    stopwatch: baseStopwatch,
    runStartTime: null,
    pausedAt: null,
    dungeons,
    majorDungeons: [],
    tags,
    categories: ledgerCategories,
    nowMs,
  });
  assert.equal(idle.length, 0);

  // Stopwatch running with bound expedition + uncommitted time + notes
  const swRunning = buildLiveTimerLedgerEntries({
    timerMode: 'stopwatch',
    isTimerActive: false,
    isResting: false,
    isRestOvertime: false,
    activeRestStartMs: null,
    stopwatch: {
      ...baseStopwatch,
      isRunning: true,
      segmentStartMs: nowMs - 10 * 60_000,
      uncommittedMs: 5 * 60_000,
      expeditionId: 'd1',
    },
    runStartTime: null,
    pausedAt: null,
    sessionNotes: { goal: 'Finish intro', think: 'Keep it crisp', output: '2 pages' },
    dungeons,
    majorDungeons: [],
    tags,
    categories: ledgerCategories,
    nowMs,
  });
  assert.equal(swRunning.length, 1);
  assert.equal(isLiveTimerLedgerEntry(swRunning[0]), true);
  assert.equal(swRunning[0].event, 'Thesis Chapter 3');
  assert.equal(swRunning[0].dungeonId, 'd1');
  assert.equal(swRunning[0].endedAt, undefined);
  assert.equal(swRunning[0].startedAt, new Date(nowMs - 15 * 60_000).toISOString());
  assert.equal(swRunning[0].output, '2 pages');

  // Stopwatch paused -> uncommitted focus + live pause
  const swPaused = buildLiveTimerLedgerEntries({
    timerMode: 'stopwatch',
    isTimerActive: false,
    isResting: false,
    isRestOvertime: false,
    activeRestStartMs: null,
    stopwatch: {
      ...baseStopwatch,
      isRunning: true,
      isPaused: true,
      pauseStartMs: nowMs - 3 * 60_000,
      uncommittedMs: 20 * 60_000,
      event: 'Reading Papers',
      categoryId: LEDGER_CAT_IDS.study,
    },
    runStartTime: null,
    pausedAt: null,
    pauseReason: 'Coffee refill',
    dungeons,
    majorDungeons: [],
    tags,
    categories: ledgerCategories,
    nowMs,
  });
  assert.equal(swPaused.length, 2);
  assert.ok(swPaused.every((e) => isLiveTimerLedgerEntry(e)));
  assert.equal(swPaused[0].event, 'Reading Papers');
  assert.equal(swPaused[0].endedAt, new Date(nowMs - 3 * 60_000).toISOString());
  assert.equal(swPaused[1].isPause, true);
  assert.equal(swPaused[1].event, 'Coffee refill');
  assert.equal(swPaused[1].endedAt, undefined);

  // Countdown running & paused
  const cdRunning = buildLiveTimerLedgerEntries({
    timerMode: 'countdown',
    isTimerActive: true,
    isResting: false,
    isRestOvertime: false,
    activeRestStartMs: null,
    stopwatch: baseStopwatch,
    runStartTime: nowMs - 12 * 60_000,
    pausedAt: null,
    currentDungeonId: 'd1',
    dungeons,
    majorDungeons: [],
    tags,
    categories: ledgerCategories,
    nowMs,
  });
  assert.equal(cdRunning.length, 1);
  assert.equal(cdRunning[0].source, 'countdown');
  assert.equal(cdRunning[0].event, 'Thesis Chapter 3');
  assert.equal(cdRunning[0].endedAt, undefined);

  const cdPaused = buildLiveTimerLedgerEntries({
    timerMode: 'countdown',
    isTimerActive: false,
    isResting: false,
    isRestOvertime: false,
    activeRestStartMs: null,
    stopwatch: baseStopwatch,
    runStartTime: nowMs - 18 * 60_000,
    pausedAt: nowMs - 2 * 60_000,
    currentDungeonId: null,
    studyNote: 'Drafting slides',
    dungeons,
    majorDungeons: [],
    tags,
    categories: ledgerCategories,
    nowMs,
  });
  assert.equal(cdPaused.length, 2);
  assert.equal(cdPaused[0].event, 'Drafting slides');
  assert.equal(cdPaused[0].endedAt, new Date(nowMs - 2 * 60_000).toISOString());
  assert.equal(cdPaused[1].isPause, true);
  assert.equal(cdPaused[1].endedAt, undefined);

  // Active Rest
  const rest = buildLiveTimerLedgerEntries({
    timerMode: 'countdown',
    isTimerActive: true,
    isResting: true,
    isRestOvertime: false,
    activeRestStartMs: nowMs - 4 * 60_000,
    stopwatch: baseStopwatch,
    runStartTime: null,
    pausedAt: null,
    dungeons,
    majorDungeons: [],
    tags,
    categories: ledgerCategories,
    nowMs,
  });
  assert.equal(rest.length, 1);
  assert.equal(rest[0].source, 'rest');
  assert.equal(rest[0].event, 'Rest');
  assert.equal(rest[0].categoryId, LEDGER_CAT_IDS.leisure);
  assert.equal(rest[0].endedAt, undefined);
  assert.equal(isLiveTimerLedgerEntry('normal_id'), false);
});

test('buildListPointIso keeps earlier clock inputs on selectedDate so 09:00 sorts before 16:00', () => {
  const day = '2026-12-26';
  const defaultSettings = {
    morning: { start: 8, end: 12 },
    afternoon: { start: 14, end: 18 },
    night: { start: 20, end: 24 },
  };
  const existing = [
    {
      id: 'e16',
      settlementDate: day,
      startedAt: new Date(2026, 11, 26, 16, 0, 0, 0).toISOString(),
      endedAt: new Date(2026, 11, 26, 17, 0, 0, 0).toISOString(),
      event: 'Afternoon Focus',
      categoryId: LEDGER_CAT_IDS.work,
      source: 'point' as const,
    },
  ];

  // Entering 09:00 when last entry is 16:00 must stay on 2026-12-26 and sort FIRST
  const nineIso = buildListPointIso(day, '09:00', {
    timeSettings: defaultSettings,
    existingDayEntries: existing,
  });
  assert.equal(new Date(nineIso).getDate(), 26);
  assert.equal(new Date(nineIso).getHours(), 9);

  const inserted = insertPointEntry(
    existing,
    {
      settlementDate: day,
      startedAt: nineIso,
      endedAt: new Date(2026, 11, 26, 10, 0, 0, 0).toISOString(),
      event: 'Morning Reading',
      categoryId: LEDGER_CAT_IDS.study,
      source: 'point',
    },
    defaultSettings
  ).entries;

  assert.deepEqual(
    inserted.map((e) => e.event),
    ['Morning Reading', 'Afternoon Focus']
  );

  // Inserting 12:00 does NOT silently stretch closed 09:00-10:00 across the gap
  const noonIso = buildListPointIso(day, '12:00', {
    timeSettings: defaultSettings,
    existingDayEntries: inserted,
  });
  const withNoon = insertPointEntry(
    inserted,
    {
      settlementDate: day,
      startedAt: noonIso,
      event: 'Lunch',
      categoryId: LEDGER_CAT_IDS.life,
      source: 'point',
    },
    defaultSettings
  ).entries;
  assert.deepEqual(
    withNoon.map((e) => e.event),
    ['Morning Reading', 'Lunch', 'Afternoon Focus']
  );
  assert.equal(getEntryDurationMinutes(withNoon[0]), 60);

  // Night-owl settings: 01:00 after 23:30 advances to +1d, while 09:00 stays on same day
  const nightOwl = {
    morning: { start: 8, end: 12 },
    afternoon: { start: 14, end: 18 },
    night: { start: 20, end: 4 },
  };
  const lateList = [
    {
      id: 'e23',
      settlementDate: day,
      startedAt: new Date(2026, 11, 26, 23, 30, 0, 0).toISOString(),
      endedAt: new Date(2026, 11, 26, 23, 55, 0, 0).toISOString(),
      event: 'Late Review',
      categoryId: LEDGER_CAT_IDS.study,
      source: 'point' as const,
    },
  ];
  const postMidnightIso = buildListPointIso(day, '01:00', {
    timeSettings: nightOwl,
    existingDayEntries: lateList,
  });
  assert.equal(new Date(postMidnightIso).getDate(), 27);
  assert.equal(new Date(postMidnightIso).getHours(), 1);

  const morningBackfillIso = buildListPointIso(day, '09:00', {
    timeSettings: nightOwl,
    existingDayEntries: lateList,
  });
  assert.equal(new Date(morningBackfillIso).getDate(), 26);
  assert.equal(new Date(morningBackfillIso).getHours(), 9);
});

test('updatePointStartTime with preserveSettlementDate reorders cleanly without teleporting or overlapping', () => {
  const day = '2026-12-26';
  const defaultSettings = {
    morning: { start: 8, end: 12 },
    afternoon: { start: 14, end: 18 },
    night: { start: 20, end: 24 },
  };
  const entries = [
    {
      id: 'a',
      settlementDate: day,
      startedAt: new Date(2026, 11, 26, 14, 0, 0, 0).toISOString(),
      endedAt: new Date(2026, 11, 26, 15, 0, 0, 0).toISOString(),
      event: 'First',
      categoryId: LEDGER_CAT_IDS.work,
      source: 'point' as const,
    },
    {
      id: 'b',
      settlementDate: day,
      startedAt: new Date(2026, 11, 26, 16, 0, 0, 0).toISOString(),
      endedAt: new Date(2026, 11, 26, 17, 0, 0, 0).toISOString(),
      event: 'Second',
      categoryId: LEDGER_CAT_IDS.study,
      source: 'point' as const,
    },
  ];
  // Move 'b' to 07:30 (before morning.start=8): stays on day, sorts first, keeps 1h duration
  const updated = updatePointStartTime(
    entries,
    'b',
    new Date(2026, 11, 26, 7, 30, 0, 0).toISOString(),
    defaultSettings,
    { preserveSettlementDate: true }
  );
  assert.deepEqual(
    updated.map((e) => e.id),
    ['b', 'a']
  );
  assert.equal(updated[0].settlementDate, day);
  assert.equal(getEntryDurationMinutes(updated[0]), 60);
});

test('getTrailingEndAnchor shows last entry end time unless open or cross-day', () => {
  const day = '2026-12-26';
  const { ledgerCategories } = buildInitialLedgerDefaults([]);
  const defaultSettings = {
    morning: { start: 8, end: 12 },
    afternoon: { start: 14, end: 18 },
    night: { start: 20, end: 24 },
  };
  const nightOwl = {
    morning: { start: 8, end: 12 },
    afternoon: { start: 14, end: 18 },
    night: { start: 20, end: 4 },
  };

  // Same-day closed entry -> returns anchor
  const closedDay = [
    {
      id: 'e1',
      settlementDate: day,
      startedAt: new Date(2026, 11, 26, 6, 30, 0, 0).toISOString(),
      endedAt: new Date(2026, 11, 26, 7, 30, 0, 0).toISOString(),
      event: 'Early Walk',
      categoryId: LEDGER_CAT_IDS.life,
      source: 'point' as const,
    },
  ];
  const anchorEarly = getTrailingEndAnchor(closedDay, day, {
    timeSettings: defaultSettings,
    categories: ledgerCategories,
  });
  assert.ok(anchorEarly);
  assert.equal(anchorEarly.endedAtIso, closedDay[0].endedAt);
  assert.equal(anchorEarly.isPostMidnight, false);

  // Open last entry -> null
  assert.equal(
    getTrailingEndAnchor([{ ...closedDay[0], endedAt: undefined }], day, {
      timeSettings: defaultSettings,
      categories: ledgerCategories,
    }),
    null
  );

  // Cross-midnight end under default settings -> null
  const crossMidnight = [
    {
      id: 'e2',
      settlementDate: day,
      startedAt: new Date(2026, 11, 26, 23, 30, 0, 0).toISOString(),
      endedAt: new Date(2026, 11, 27, 0, 30, 0, 0).toISOString(),
      event: 'Late Coding',
      categoryId: LEDGER_CAT_IDS.work,
      source: 'point' as const,
    },
  ];
  assert.equal(
    getTrailingEndAnchor(crossMidnight, day, {
      timeSettings: defaultSettings,
      categories: ledgerCategories,
    }),
    null
  );

  // Night-owl non-sleep post-midnight within night.end -> returns anchor with isPostMidnight
  const anchorNightOwl = getTrailingEndAnchor(crossMidnight, day, {
    timeSettings: nightOwl,
    categories: ledgerCategories,
  });
  assert.ok(anchorNightOwl);
  assert.equal(anchorNightOwl.isPostMidnight, true);

  // Night-owl Sleep crossing midnight -> null
  assert.equal(
    getTrailingEndAnchor(
      [{ ...crossMidnight[0], categoryId: LEDGER_CAT_IDS.sleep, event: 'Sleep' }],
      day,
      { timeSettings: nightOwl, categories: ledgerCategories }
    ),
    null
  );

  // Night-owl ending at/past night.end (04:00) -> null
  assert.equal(
    getTrailingEndAnchor(
      [{ ...crossMidnight[0], endedAt: new Date(2026, 11, 27, 4, 0, 0, 0).toISOString() }],
      day,
      { timeSettings: nightOwl, categories: ledgerCategories }
    ),
    null
  );
});

test('detectLedgerDayAnomalies flags unlogged gaps and overlaps while ignoring sub-minute transitions', () => {
  const day = '2026-12-26';
  const entries = [
    {
      id: 'e1',
      settlementDate: day,
      startedAt: new Date(2026, 11, 26, 9, 0, 10, 0).toISOString(),
      endedAt: new Date(2026, 11, 26, 9, 45, 15, 0).toISOString(),
      event: 'Focus',
      categoryId: LEDGER_CAT_IDS.work,
      source: 'stopwatch' as const,
    },
    {
      id: 'e2',
      settlementDate: day,
      startedAt: new Date(2026, 11, 26, 9, 45, 18, 0).toISOString(), // 3s later -> contiguous
      endedAt: new Date(2026, 11, 26, 10, 0, 0, 0).toISOString(),
      event: 'Rest',
      categoryId: LEDGER_CAT_IDS.leisure,
      source: 'rest' as const,
    },
    {
      id: 'e3',
      settlementDate: day,
      startedAt: new Date(2026, 11, 26, 10, 30, 0, 0).toISOString(), // 30m gap after e2!
      endedAt: new Date(2026, 11, 26, 11, 45, 0, 0).toISOString(),
      event: 'Coding',
      categoryId: LEDGER_CAT_IDS.work,
      source: 'point' as const,
    },
    {
      id: 'e4',
      settlementDate: day,
      startedAt: new Date(2026, 11, 26, 11, 30, 0, 0).toISOString(), // 15m overlap with e3!
      endedAt: new Date(2026, 11, 26, 12, 0, 0, 0).toISOString(),
      event: 'Lunch',
      categoryId: LEDGER_CAT_IDS.life,
      source: 'point' as const,
    },
  ];

  const anomalies = detectLedgerDayAnomalies(entries);
  assert.equal(anomalies.has('e1'), false);

  const gap = anomalies.get('e2');
  assert.ok(gap);
  assert.equal(gap.kind, 'gap');
  assert.equal(gap.diffMinutes, 30);
  assert.equal(gap.beforeEntryId, 'e3');

  const overlap = anomalies.get('e3');
  assert.ok(overlap);
  assert.equal(overlap.kind, 'overlap');
  assert.equal(overlap.diffMinutes, 15);
  assert.equal(overlap.beforeEntryId, 'e4');

  // updateEntryEndTime rejects end <= start and applies valid end
  const invalidEnd = updateEntryEndTime(entries, 'e2', entries[1].startedAt);
  assert.equal(invalidEnd, entries);
  const extended = updateEntryEndTime(entries, 'e2', entries[2].startedAt);
  assert.equal(detectLedgerDayAnomalies(extended).has('e2'), false);
});

test('getLedgerEntrySettlementDate & normalizeSleepEntrySettlementDates keep early-morning sleep on wake-up day under night-owl boundary', () => {
  const nightOwlTs = {
    morning: { start: 4, end: 14 },
    afternoon: { start: 14, end: 19 },
    night: { start: 19, end: 4 },
  };
  const dec25SleepMisfiled = {
    id: 'slp_dec25',
    settlementDate: '2026-12-24', // misfiled because 03:38 < 04:00
    startedAt: new Date(2026, 11, 25, 3, 38, 0, 0).toISOString(),
    endedAt: new Date(2026, 11, 25, 9, 17, 0, 0).toISOString(),
    event: 'Sleep',
    categoryId: LEDGER_CAT_IDS.sleep,
    source: 'point' as const,
  };
  const dec25Nap = {
    id: 'nap_dec25',
    settlementDate: '2026-12-25',
    startedAt: new Date(2026, 11, 25, 16, 53, 0, 0).toISOString(),
    endedAt: new Date(2026, 11, 25, 18, 18, 0, 0).toISOString(),
    event: '午睡',
    categoryId: LEDGER_CAT_IDS.sleep,
    source: 'point' as const,
  };
  const dec26SleepMisfiled = {
    id: 'led_dec26',
    settlementDate: '2026-12-25', // misfiled because 02:52 < 04:00
    startedAt: new Date(2026, 11, 26, 2, 52, 0, 0).toISOString(),
    endedAt: new Date(2026, 11, 26, 11, 20, 0, 0).toISOString(),
    event: '入睡',
    categoryId: LEDGER_CAT_IDS.sleep,
    source: 'point' as const,
  };
  const overnightCrossMidnight = {
    id: 'slp_cross',
    settlementDate: '2026-12-23',
    startedAt: new Date(2026, 11, 23, 23, 30, 0, 0).toISOString(),
    endedAt: new Date(2026, 11, 24, 7, 30, 0, 0).toISOString(),
    event: 'Sleep',
    categoryId: LEDGER_CAT_IDS.sleep,
    source: 'point' as const,
  };

  assert.equal(
    getLedgerEntrySettlementDate(dec25SleepMisfiled, DEFAULT_LEDGER_CATEGORIES, nightOwlTs),
    '2026-12-25'
  );
  assert.equal(
    getLedgerEntrySettlementDate(dec25Nap, DEFAULT_LEDGER_CATEGORIES, nightOwlTs),
    '2026-12-25'
  );
  assert.equal(
    getLedgerEntrySettlementDate(dec26SleepMisfiled, DEFAULT_LEDGER_CATEGORIES, nightOwlTs),
    '2026-12-26'
  );
  assert.equal(
    getLedgerEntrySettlementDate(overnightCrossMidnight, DEFAULT_LEDGER_CATEGORIES, nightOwlTs),
    '2026-12-24'
  );

  const normalized = normalizeSleepEntrySettlementDates(
    [dec25SleepMisfiled, dec25Nap, dec26SleepMisfiled, overnightCrossMidnight],
    DEFAULT_LEDGER_CATEGORIES,
    nightOwlTs
  );
  assert.equal(normalized.find((e) => e.id === 'slp_dec25')?.settlementDate, '2026-12-25');
  assert.equal(normalized.find((e) => e.id === 'nap_dec25')?.settlementDate, '2026-12-25');
  assert.equal(normalized.find((e) => e.id === 'led_dec26')?.settlementDate, '2026-12-26');
  assert.equal(normalized.find((e) => e.id === 'slp_cross')?.settlementDate, '2026-12-24');

  // Re-running on already normalized array returns same reference
  assert.equal(
    normalizeSleepEntrySettlementDates(normalized, DEFAULT_LEDGER_CATEGORIES, nightOwlTs),
    normalized
  );

  const dec25Summary = getDaySleepSummaryFromLedger(
    normalized,
    '2026-12-25',
    DEFAULT_LEDGER_CATEGORIES,
    nightOwlTs
  );
  assert.equal(dec25Summary.primaryEntry?.id, 'slp_dec25');
  assert.equal(dec25Summary.primaryDurationMin, 339);
  assert.equal(dec25Summary.napDurationMin, 85);
  assert.equal(dec25Summary.totalSleepMin, 424);
  assert.equal(dec25Summary.sleepTime, '03:38');
  assert.equal(dec25Summary.wakeTime, '09:17');
});

test('applySleepRecordToLedgerAndLogs syncs Start of Day & Sleep Tracker updates while preserving daytime naps and handling all-nighter', () => {
  const nightOwlTs = {
    morning: { start: 4, end: 14 },
    afternoon: { start: 14, end: 19 },
    night: { start: 19, end: 4 },
  };
  const nap = {
    id: 'nap_1',
    settlementDate: '2026-12-25',
    startedAt: new Date(2026, 11, 25, 16, 53, 0, 0).toISOString(),
    endedAt: new Date(2026, 11, 25, 18, 18, 0, 0).toISOString(),
    event: '午睡',
    categoryId: LEDGER_CAT_IDS.sleep,
    source: 'point' as const,
  };

  // First save creates primary sleep and sums primary (339m) + nap (85m) = 424m
  const first = applySleepRecordToLedgerAndLogs(
    {
      ledgerEntries: [nap],
      dailyLogs: { '2026-12-25': { rating: 4, reflection: 'Good day' } },
      ledgerCategories: DEFAULT_LEDGER_CATEGORIES,
      timeSettings: nightOwlTs,
    },
    {
      dateStr: '2026-12-25',
      sleepTime: '03:38',
      wakeTime: '09:17',
      sleepDurationMin: 339,
      sleepStatus: 'slept',
    }
  );
  assert.equal(first.ledgerEntries.length, 2);
  assert.equal(first.dailyLogs['2026-12-25'].sleepTime, '03:38');
  assert.equal(first.dailyLogs['2026-12-25'].wakeTime, '09:17');
  assert.equal(first.dailyLogs['2026-12-25'].sleepDurationMin, 424);
  assert.equal(first.dailyLogs['2026-12-25'].reflection, 'Good day');

  // Second save updates primary sleep in place (no duplicate!) and preserves nap
  const second = applySleepRecordToLedgerAndLogs(
    {
      ledgerEntries: first.ledgerEntries,
      dailyLogs: first.dailyLogs,
      ledgerCategories: DEFAULT_LEDGER_CATEGORIES,
      timeSettings: nightOwlTs,
    },
    {
      dateStr: '2026-12-25',
      sleepTime: '02:30',
      wakeTime: '09:30',
      sleepDurationMin: 420,
      sleepStatus: 'slept',
    }
  );
  assert.equal(second.ledgerEntries.length, 2);
  assert.equal(second.dailyLogs['2026-12-25'].sleepTime, '02:30');
  assert.equal(second.dailyLogs['2026-12-25'].wakeTime, '09:30');
  assert.equal(second.dailyLogs['2026-12-25'].sleepDurationMin, 505); // 420 + 85

  // Switching to allnighter removes only the primary sleep block and keeps the daytime nap
  const noSleep = applySleepRecordToLedgerAndLogs(
    {
      ledgerEntries: second.ledgerEntries,
      dailyLogs: second.dailyLogs,
      ledgerCategories: DEFAULT_LEDGER_CATEGORIES,
      timeSettings: nightOwlTs,
    },
    {
      dateStr: '2026-12-25',
      sleepDurationMin: 0,
      sleepStatus: 'allnighter',
    }
  );
  assert.equal(noSleep.ledgerEntries.length, 1);
  assert.equal(noSleep.ledgerEntries[0].id, 'nap_1');
  assert.equal(noSleep.dailyLogs['2026-12-25'].sleepStatus, 'allnighter');
  assert.equal(noSleep.dailyLogs['2026-12-25'].sleepTime, undefined);
  assert.equal(noSleep.dailyLogs['2026-12-25'].sleepDurationMin, 85);
});

test('syncDailyLogsFromLedgerSleepChange mirrors Ledger sleep edits and deletions back into dailyLogs', () => {
  const nightOwlTs = {
    morning: { start: 4, end: 14 },
    afternoon: { start: 14, end: 19 },
    night: { start: 19, end: 4 },
  };
  const sleepEntry = {
    id: 'slp_1',
    settlementDate: '2026-12-25',
    startedAt: new Date(2026, 11, 25, 3, 38, 0, 0).toISOString(),
    endedAt: new Date(2026, 11, 25, 9, 17, 0, 0).toISOString(),
    event: 'Sleep',
    categoryId: LEDGER_CAT_IDS.sleep,
    source: 'point' as const,
  };
  const initialLogs = {
    '2026-12-25': {
      rating: 5,
      reflection: 'Keep me',
      sleepTime: '03:38',
      wakeTime: '09:17',
      sleepDurationMin: 339,
      sleepStatus: 'slept' as const,
    },
  };

  // Resize sleep block in Ledger to 03:00 - 10:00 (420m)
  const resized = [
    {
      ...sleepEntry,
      startedAt: new Date(2026, 11, 25, 3, 0, 0, 0).toISOString(),
      endedAt: new Date(2026, 11, 25, 10, 0, 0, 0).toISOString(),
    },
  ];
  const afterResize = syncDailyLogsFromLedgerSleepChange(
    [sleepEntry],
    resized,
    initialLogs,
    DEFAULT_LEDGER_CATEGORIES,
    nightOwlTs
  );
  assert.equal(afterResize?.['2026-12-25'].sleepTime, '03:00');
  assert.equal(afterResize?.['2026-12-25'].wakeTime, '10:00');
  assert.equal(afterResize?.['2026-12-25'].sleepDurationMin, 420);
  assert.equal(afterResize?.['2026-12-25'].reflection, 'Keep me');

  // Deleting sleep block in Ledger clears sleep stats while keeping reflection & rating
  const afterDelete = syncDailyLogsFromLedgerSleepChange(
    resized,
    [],
    afterResize,
    DEFAULT_LEDGER_CATEGORIES,
    nightOwlTs
  );
  assert.equal(afterDelete?.['2026-12-25'].sleepTime, undefined);
  assert.equal(afterDelete?.['2026-12-25'].wakeTime, undefined);
  assert.equal(afterDelete?.['2026-12-25'].sleepDurationMin, undefined);
  assert.equal(afterDelete?.['2026-12-25'].reflection, 'Keep me');
  assert.equal(afterDelete?.['2026-12-25'].rating, 5);
});

test('resolveSleepStartIsoBeforeEnd and buildListPointIso keep early-morning sleep edits on the right day', () => {
  const nightOwlTs = {
    morning: { start: 4, end: 14 },
    afternoon: { start: 14, end: 19 },
    night: { start: 19, end: 4 },
  };
  const endedAt = new Date(2026, 11, 25, 9, 17, 0, 0).toISOString();

  // Editing 03:38 -> 03:15 stays on Dec 25 (before 09:17)
  const sameDayEarly = resolveSleepStartIsoBeforeEnd('03:15', endedAt)!;
  assert.equal(new Date(sameDayEarly).getDate(), 25);
  assert.equal(new Date(sameDayEarly).getHours(), 3);
  assert.equal(new Date(sameDayEarly).getMinutes(), 15);

  // Editing 03:38 -> 23:30 moves to Dec 24 23:30 (strictly before Dec 25 09:17)
  const prevNight = resolveSleepStartIsoBeforeEnd('23:30', endedAt)!;
  assert.equal(new Date(prevNight).getDate(), 24);
  assert.equal(new Date(prevNight).getHours(), 23);
  assert.equal(new Date(prevNight).getMinutes(), 30);

  // buildListPointIso does not push an early-morning same-day entry to +1d even when evening entries exist
  const eveningEntry = {
    id: 'eve',
    settlementDate: '2026-12-25',
    startedAt: new Date(2026, 11, 25, 22, 0, 0, 0).toISOString(),
    endedAt: new Date(2026, 11, 25, 23, 0, 0, 0).toISOString(),
    event: 'Evening study',
    categoryId: LEDGER_CAT_IDS.study,
    source: 'point' as const,
  };
  const edited = buildListPointIso('2026-12-25', '03:15', {
    timeSettings: nightOwlTs,
    existingDayEntries: [eveningEntry],
    referenceStartedAtIso: new Date(2026, 11, 25, 3, 38, 0, 0).toISOString(),
  });
  assert.equal(new Date(edited).getDate(), 25);
  assert.equal(new Date(edited).getHours(), 3);
});

test('summarizeLedgerDayAudit reports gaps, overlaps, unclassified entries, trailing time, and open sleep accurately', () => {
  const day = '2026-12-26';
  const at = (h: number, m: number) => new Date(2026, 11, 26, h, m, 0, 0).toISOString();
  const entries = [
    {
      id: 'e1',
      settlementDate: day,
      startedAt: at(9, 0),
      endedAt: at(10, 0),
      event: 'Morning Work',
      categoryId: LEDGER_CAT_IDS.work,
      source: 'point' as const,
    },
    // Pause bridges 10:00-10:15 so there is NO false gap here
    {
      id: 'p1',
      settlementDate: day,
      startedAt: at(10, 0),
      endedAt: at(10, 15),
      event: 'Break',
      categoryId: null,
      isPause: true,
      source: 'point' as const,
    },
    // 45m unlogged gap between 10:15 and 11:00
    {
      id: 'e2',
      settlementDate: day,
      startedAt: at(11, 0),
      endedAt: at(12, 15),
      event: 'Reading',
      categoryId: null, // unclassified
      source: 'point' as const,
    },
    // 15m overlap with e2 (12:00 vs 12:15)
    {
      id: 'e3',
      settlementDate: day,
      startedAt: at(12, 0),
      endedAt: at(13, 0),
      event: 'Lunch',
      categoryId: LEDGER_CAT_IDS.life,
      source: 'point' as const,
    },
  ];

  const nowMs = new Date(2026, 11, 26, 13, 30, 0, 0).getTime();
  const audit = summarizeLedgerDayAudit(entries, DEFAULT_LEDGER_CATEGORIES, day, nowMs);

  assert.equal(audit.gapCount, 1);
  assert.equal(audit.totalGapMinutes, 45);
  assert.equal(audit.gaps[0].afterEntryId, 'p1');
  assert.equal(audit.overlapCount, 1);
  assert.equal(audit.totalOverlapMinutes, 15);
  assert.equal(audit.overlaps[0].afterEntryId, 'e2');
  assert.equal(audit.unclassifiedEntries.length, 1);
  assert.equal(audit.unclassifiedEntries[0].id, 'e2');
  assert.equal(audit.trailingUnloggedMinutes, 30);
  assert.equal(audit.hasOpenSleepEntry, false);
  assert.equal(audit.needsAttention, true);

  // Adding an open Sleep entry marks hasOpenSleepEntry and clears trailing unlogged warning
  const withSleep = [
    ...entries,
    {
      id: 's1',
      settlementDate: day,
      startedAt: at(13, 0),
      event: 'Sleep',
      categoryId: LEDGER_CAT_IDS.sleep,
      source: 'point' as const,
    },
  ];
  const sleepAudit = summarizeLedgerDayAudit(withSleep, DEFAULT_LEDGER_CATEGORIES, day, nowMs);
  assert.equal(sleepAudit.hasOpenSleepEntry, true);
  assert.equal(sleepAudit.trailingUnloggedMinutes, 0);
});

test('previewRematchUnclassifiedLedgerEntries & applyRematchUnclassifiedLedgerEntries respect scopes, skip classified/pause entries, and match L1/L2 keywords', () => {
  const nowMs = new Date(2026, 11, 26, 15, 0, 0, 0).getTime();
  const categories = DEFAULT_LEDGER_CATEGORIES.map((c) =>
    c.id === LEDGER_CAT_IDS.study ? { ...c, keywords: ['anki', 'flashcard'] } : c
  );
  const tags = [
    {
      id: 'tag_paper',
      name: 'Paper',
      color: 'indigo' as const,
      categoryId: LEDGER_CAT_IDS.work,
      keywords: ['latex', 'manuscript'],
    },
  ];

  const entries = [
    {
      id: 'u_recent_tag',
      settlementDate: '2026-12-25',
      startedAt: new Date(2026, 11, 25, 10, 0, 0, 0).toISOString(),
      endedAt: new Date(2026, 11, 25, 11, 0, 0, 0).toISOString(),
      event: 'Edit LaTeX figures',
      categoryId: null,
      source: 'point' as const,
    },
    {
      id: 'u_15d_cat',
      settlementDate: '2026-12-10',
      startedAt: new Date(2026, 11, 10, 9, 0, 0, 0).toISOString(),
      endedAt: new Date(2026, 11, 10, 9, 30, 0, 0).toISOString(),
      event: 'Morning Anki review',
      categoryId: null,
      source: 'point' as const,
    },
    {
      id: 'u_old',
      settlementDate: '2026-10-01',
      startedAt: new Date(2026, 9, 1, 14, 0, 0, 0).toISOString(),
      endedAt: new Date(2026, 9, 1, 15, 0, 0, 0).toISOString(),
      event: 'Draft manuscript',
      categoryId: null,
      source: 'point' as const,
    },
    {
      id: 'u_nomatch',
      settlementDate: '2026-12-26',
      startedAt: new Date(2026, 11, 26, 12, 0, 0, 0).toISOString(),
      endedAt: new Date(2026, 11, 26, 12, 30, 0, 0).toISOString(),
      event: 'Mystery errand xyz',
      categoryId: null,
      source: 'point' as const,
    },
    {
      id: 'classified_keep',
      settlementDate: '2026-12-26',
      startedAt: new Date(2026, 11, 26, 13, 0, 0, 0).toISOString(),
      endedAt: new Date(2026, 11, 26, 13, 30, 0, 0).toISOString(),
      event: 'Anki deck cleanup',
      categoryId: LEDGER_CAT_IDS.leisure,
      source: 'point' as const,
    },
    {
      id: 'pause_skip',
      settlementDate: '2026-12-26',
      startedAt: new Date(2026, 11, 26, 13, 30, 0, 0).toISOString(),
      endedAt: new Date(2026, 11, 26, 13, 40, 0, 0).toISOString(),
      event: 'LaTeX break',
      categoryId: null,
      isPause: true,
      source: 'pause' as const,
    },
  ];

  const preview7d = previewRematchUnclassifiedLedgerEntries(entries, categories, tags, '7d', nowMs);
  assert.equal(preview7d.totalUnclassifiedInScope, 2);
  assert.deepEqual(
    preview7d.matches.map((m) => m.entryId),
    ['u_recent_tag']
  );
  assert.equal(preview7d.matches[0].nextCategoryId, LEDGER_CAT_IDS.work);
  assert.equal(preview7d.matches[0].nextTagId, 'tag_paper');

  const preview30d = previewRematchUnclassifiedLedgerEntries(entries, categories, tags, '30d', nowMs);
  assert.equal(preview30d.totalUnclassifiedInScope, 3);
  assert.deepEqual(
    preview30d.matches.map((m) => m.entryId),
    ['u_recent_tag', 'u_15d_cat']
  );

  const previewAll = previewRematchUnclassifiedLedgerEntries(entries, categories, tags, 'all', nowMs);
  assert.equal(previewAll.totalUnclassifiedInScope, 4);
  assert.deepEqual(
    previewAll.matches.map((m) => m.entryId),
    ['u_recent_tag', 'u_15d_cat', 'u_old']
  );

  const applied = applyRematchUnclassifiedLedgerEntries(entries, previewAll.matches, categories);
  assert.equal(applied.find((e) => e.id === 'u_recent_tag')?.categoryId, LEDGER_CAT_IDS.work);
  assert.equal(applied.find((e) => e.id === 'u_recent_tag')?.tagId, 'tag_paper');
  assert.equal(applied.find((e) => e.id === 'u_15d_cat')?.categoryId, LEDGER_CAT_IDS.study);
  assert.equal(applied.find((e) => e.id === 'u_old')?.categoryId, LEDGER_CAT_IDS.work);
  assert.equal(applied.find((e) => e.id === 'u_nomatch')?.categoryId, null);
  assert.equal(applied.find((e) => e.id === 'classified_keep')?.categoryId, LEDGER_CAT_IDS.leisure);
  assert.equal(applied.find((e) => e.id === 'pause_skip')?.categoryId, null);
});

test('buildLedgerListRowsForDay places Wake up first and Fell asleep last across overnight and night-owl sleep without duplicating stats', () => {
  const ts = {
    morning: { start: 4, end: 14 },
    afternoon: { start: 14, end: 19 },
    night: { start: 19, end: 4 },
  };
  const entries = [
    {
      id: 'slp_night',
      settlementDate: '2026-12-29',
      startedAt: new Date(2026, 11, 28, 23, 30, 0, 0).toISOString(),
      endedAt: new Date(2026, 11, 29, 7, 30, 0, 0).toISOString(),
      event: 'Sleep',
      categoryId: LEDGER_CAT_IDS.sleep,
      source: 'point' as const,
    },
    {
      id: 'eve_study',
      settlementDate: '2026-12-28',
      startedAt: new Date(2026, 11, 28, 22, 0, 0, 0).toISOString(),
      endedAt: new Date(2026, 11, 28, 23, 0, 0, 0).toISOString(),
      event: 'Reading',
      categoryId: LEDGER_CAT_IDS.study,
      source: 'point' as const,
    },
    {
      id: 'mor_bk',
      settlementDate: '2026-12-29',
      startedAt: new Date(2026, 11, 29, 7, 30, 0, 0).toISOString(),
      endedAt: new Date(2026, 11, 29, 8, 0, 0, 0).toISOString(),
      event: 'Breakfast',
      categoryId: LEDGER_CAT_IDS.life,
      source: 'point' as const,
    },
    {
      id: 'nap_pm',
      settlementDate: '2026-12-29',
      startedAt: new Date(2026, 11, 29, 13, 0, 0, 0).toISOString(),
      endedAt: new Date(2026, 11, 29, 13, 45, 0, 0).toISOString(),
      event: 'Nap',
      categoryId: LEDGER_CAT_IDS.sleep,
      source: 'point' as const,
    },
    {
      id: 'owl_sleep',
      settlementDate: '2026-12-30',
      startedAt: new Date(2026, 11, 30, 3, 15, 0, 0).toISOString(),
      endedAt: new Date(2026, 11, 30, 9, 0, 0, 0).toISOString(),
      event: 'Sleep',
      categoryId: LEDGER_CAT_IDS.sleep,
      source: 'point' as const,
    },
  ];

  // Dec 28 ends with Fell asleep (23:30) and flags 30m gap after 23:00 Reading
  const dec28 = buildLedgerListRowsForDay(entries, '2026-12-28', DEFAULT_LEDGER_CATEGORIES, ts);
  assert.deepEqual(
    dec28.map((r) => [r.rowKey, r.role, r.countsOnNextDay ?? false]),
    [
      ['eve_study', 'normal', false],
      ['slp_night__start', 'sleep-start', true],
    ]
  );
  const anom28 = detectLedgerListRowAnomalies(dec28, Date.now(), ts);
  assert.equal(anom28.get('eve_study')?.kind, 'gap');
  assert.equal(anom28.get('eve_study')?.diffMinutes, 30);
  assert.equal(anom28.has('slp_night__start'), false);

  // Dec 29 begins with Wake up (07:30, above 07:30 Breakfast!), keeps afternoon Nap as 1 normal row,
  // and ends with night-owl Fell asleep (03:15 next calendar day, still Dec 29 settlement day)
  const dec29 = buildLedgerListRowsForDay(entries, '2026-12-29', DEFAULT_LEDGER_CATEGORIES, ts);
  assert.deepEqual(
    dec29.map((r) => [r.rowKey, r.role]),
    [
      ['slp_night__end', 'sleep-end'],
      ['mor_bk', 'normal'],
      ['nap_pm', 'normal'],
      ['owl_sleep__start', 'sleep-start'],
    ]
  );

  // Dec 30 begins with Wake up (09:00) from the 03:15 night-owl sleep
  const dec30 = buildLedgerListRowsForDay(entries, '2026-12-30', DEFAULT_LEDGER_CATEGORIES, ts);
  assert.deepEqual(
    dec30.map((r) => [r.rowKey, r.role]),
    [['owl_sleep__end', 'sleep-end']]
  );
});



