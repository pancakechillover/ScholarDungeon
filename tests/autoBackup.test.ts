import test from 'node:test';
import assert from 'node:assert/strict';
import { HISTORY_MAX_ITEMS } from '../api/_shared/syncStorage';
import {
  LOCAL_BACKUP_MAX_DAYS,
  clearLocalBackups,
  listLocalBackups,
  saveDailyLocalBackup,
} from '../src/utils/localBackupStore';
import type { AppState, Dungeon } from '../src/types';

function makeState(level: number): AppState {
  return {
    level,
    xp: 0,
    coins: 10,
    talentPoints: 0,
    deathDefyingMedals: 0,
    currentDungeonId: null,
    history: [{ id: `s-${level}`, dungeonId: 'd1', duration: 25, coinsEarned: 25, xpEarned: 25 }],
    rewardHistory: [],
    lastStudyDate: '2026-12-28',
    streak: 1,
    dailyFocusMinutes: 25,
    lastDailyReset: '2026-12-28',
    dailyRerollUsed: false,
    inventory: [],
    rewardPool: [],
    shopItems: [],
    gachaPools: [],
    ledgerEntries: [
      {
        id: `l-${level}`,
        settlementDate: '2026-12-28',
        startedAt: '2026-12-28T01:00:00Z',
        event: 'Work',
        categoryId: 'cat_work',
      },
    ],
    sageApiKey: 'should-be-scrubbed',
    account: { userId: 'usr_1', username: 'u', token: 'secret-session' },
  };
}

test('Redis cloud history retains 7 daily snapshots', () => {
  assert.equal(HISTORY_MAX_ITEMS, 7);
});

test('local daily backup scrubs secrets, overwrites same-day slot, and trims to 7 distinct days', async () => {
  await clearLocalBackups();
  assert.equal(LOCAL_BACKUP_MAX_DAYS, 7);

  for (let day = 1; day <= 9; day++) {
    const dateStr = `2026-12-${String(day).padStart(2, '0')}`;
    await saveDailyLocalBackup({
      dateStr,
      state: makeState(day),
      dungeons: [{ id: 'd1', name: 'Main' } as Dungeon],
      majorDungeons: [],
      deviceCode: 'dev-a',
      deviceNickname: 'Laptop',
      nowIso: `${dateStr}T10:00:00.000Z`,
    });
  }

  // Overwrite today's slot again — must not add an extra row
  await saveDailyLocalBackup({
    dateStr: '2026-12-09',
    state: makeState(99),
    dungeons: [{ id: 'd1', name: 'Main' } as Dungeon],
    majorDungeons: [],
    deviceCode: 'dev-a',
    deviceNickname: 'Laptop',
    nowIso: '2026-12-09T22:00:00.000Z',
  });

  const rows = await listLocalBackups();
  assert.equal(rows.length, 7);
  assert.equal(rows[0].dateStr, '2026-12-09');
  assert.equal(rows[0].state.level, 99);
  assert.equal(rows[6].dateStr, '2026-12-03');

  const serialized = JSON.stringify(rows[0].state);
  assert.equal(serialized.includes('should-be-scrubbed'), false);
  assert.equal(serialized.includes('secret-session'), false);
  assert.equal(rows[0].ledgerCount, 1);
  assert.equal(rows[0].sessionCount, 1);
  assert.equal(rows[0].dungeonCount, 1);
});
