import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { mintSupabaseJwt } from '../api/_shared/supabaseJwt';
import {
  CURSOR_OVERLAP_MS,
  applyTableRowsToLocalBundle,
  buildCanonicalSyncState,
  chunkArray,
  computePullSinceIso,
  diffSyncSnapshots,
  isSupabaseAuthError,
  mergeRemoteProfileIntoState,
  pickNewestIso,
  shouldApplyRemoteRow,
} from '../src/utils/supabaseSyncMap';
import {
  clearOutbox,
  listOutboxMutations,
  putOutboxMutations,
  removeOutboxKeys,
} from '../src/utils/supabaseOutbox';
import type { AppState, Dungeon, MajorDungeon } from '../src/types';

function makeBaseState(overrides: Partial<AppState> = {}): AppState {
  return {
    level: 5,
    xp: 120,
    coins: 80,
    talentPoints: 1,
    deathDefyingMedals: 0,
    currentDungeonId: null,
    history: [
      { id: 's1', dungeonId: 'd1', duration: 25, coinsEarned: 25, xpEarned: 25 },
    ],
    rewardHistory: [{ id: 'rh1', name: 'Tea', rarity: 'common', source: 'Shop', timestamp: '2026-12-27T00:00:00Z', type: 'text', redeemed: false }],
    transactionHistory: [{ id: 'tx1', timestamp: '2026-12-27T00:00:00Z', type: 'coins', amount: 25, reason: 'Focus' }],
    lastStudyDate: '2026-12-27',
    streak: 3,
    dailyFocusMinutes: 25,
    lastDailyReset: '2026-12-27',
    dailyRerollUsed: false,
    inventory: [],
    rewardPool: [],
    shopItems: [],
    gachaPools: [],
    ledgerCategories: [{ id: 'cat_work', name: 'Work', color: 'indigo', order: 0 }],
    tags: [{ id: 'tag_paper', name: 'Paper', color: 'indigo', categoryId: 'cat_work' }],
    ledgerEntries: [
      { id: 'l1', settlementDate: '2026-12-27', startedAt: '2026-12-27T01:00:00Z', event: 'Paper', categoryId: 'cat_work' },
      { id: 'l2', settlementDate: '2026-12-27', startedAt: '2026-12-27T02:00:00Z', event: 'Lunch', categoryId: 'cat_life' },
    ],
    dailyLogs: { '2026-12-27': { rating: 8, reflection: 'Good day' } },
    todayTodos: [{ id: 't1', title: 'Draft intro', completed: false, date: '2026-12-27' }],
    workstationLogs: { '2026-12-27': [{ id: 'w1', date: '2026-12-27', startTime: '2026-12-27T01:00:00Z' }] },
    // Volatile / secret fields that must NEVER reach Supabase
    sageApiKey: 'sk-secret-must-not-upload',
    sageModels: [{ id: 'm1', name: 'Private', provider: 'openai', apiKey: 'sk-nested', modelName: 'gpt' }],
    account: { userId: 'usr_abc123', username: 'alice', token: 'session.token' },
    webdavSettings: { url: 'https://dav.example.com', username: 'u', password: 'p' },
    secretCode: 'legacy-code-1234',
    ...overrides,
  };
}

test('mintSupabaseJwt signs valid HS256 JWT matching RLS claims', () => {
  const secret = 'super-secret-jwt-key-at-least-16-bytes';
  const { token, expiresAt } = mintSupabaseJwt({
    userId: 'usr_test_1',
    secret,
    nowSec: 1700000000,
    ttlSeconds: 3600,
  });
  const parts = token.split('.');
  assert.equal(parts.length, 3);
  assert.equal(expiresAt, (1700000000 + 3600) * 1000);

  const header = JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8'));
  const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
  assert.deepEqual(header, { alg: 'HS256', typ: 'JWT' });
  assert.equal(payload.sub, 'usr_test_1');
  assert.equal(payload.role, 'authenticated');
  assert.equal(payload.aud, 'authenticated');
  assert.equal(payload.exp - payload.iat, 3600);

  const expectedSig = crypto
    .createHmac('sha256', secret)
    .update(`${parts[0]}.${parts[1]}`, 'utf8')
    .digest('base64url');
  assert.equal(parts[2], expectedSig);
});

test('buildCanonicalSyncState strips all volatile credentials and splits collections', () => {
  const state = makeBaseState();
  const canonical = buildCanonicalSyncState({
    state,
    dungeons: [{ id: 'd1', name: 'Thesis' } as Dungeon],
    majorDungeons: [{ id: 'm1', name: 'Grad' } as MajorDungeon],
  });

  const serialized = JSON.stringify(canonical.profileJson);
  assert.equal(serialized.includes('sk-secret-must-not-upload'), false);
  assert.equal(serialized.includes('sk-nested'), false);
  assert.equal(serialized.includes('session.token'), false);
  assert.equal(serialized.includes('legacy-code-1234'), false);
  assert.equal(serialized.includes('dav.example.com'), false);
  assert.equal('ledgerEntries' in canonical.profileJson, false);
  assert.equal('history' in canonical.profileJson, false);
  assert.equal('dailyLogs' in canonical.profileJson, false);
  assert.equal('todayTodos' in canonical.profileJson, false);
  assert.equal('ledgerCategories' in canonical.profileJson, false);
  assert.equal(canonical.ledgerEntries.size, 2);
  assert.equal(canonical.records.size, 3);
});

test('diffSyncSnapshots emits only changed row and tombstone soft deletes', () => {
  const baseState = makeBaseState();
  const prev = buildCanonicalSyncState({
    state: baseState,
    dungeons: [{ id: 'd1', name: 'Thesis' } as Dungeon],
    majorDungeons: [],
  });
  const nextState = makeBaseState({
    ledgerEntries: [
      { id: 'l1', settlementDate: '2026-12-27', startedAt: '2026-12-27T01:00:00Z', event: 'Paper edited', categoryId: 'cat_work' },
      // l2 deleted -> should emit deleted_at tombstone
    ],
  });
  const next = buildCanonicalSyncState({
    state: nextState,
    dungeons: [{ id: 'd1', name: 'Thesis' } as Dungeon],
    majorDungeons: [],
  });

  const muts = diffSyncSnapshots(prev, next, {
    userId: 'usr_abc123',
    deviceCode: 'dev-a',
    clientUpdatedAt: '2026-12-27T12:00:00.000Z',
  });
  assert.equal(muts.length, 2);
  const edited = muts.find((m) => m.row.id === 'l1');
  const deleted = muts.find((m) => m.row.id === 'l2');
  assert.equal(edited?.table, 'sd_ledger_entries');
  assert.equal(edited?.row.deleted_at, null);
  assert.equal(edited?.row.payload.event, 'Paper edited');
  assert.equal(deleted?.table, 'sd_ledger_entries');
  assert.equal(deleted?.row.deleted_at, '2026-12-27T12:00:00.000Z');
});

test('diffSyncSnapshots ignores per-second countdown timeLeft ticks in liveTimer', () => {
  const baseState = makeBaseState();
  const prev = buildCanonicalSyncState({
    state: baseState,
    dungeons: [],
    majorDungeons: [],
    liveTimer: { timerMode: 'countdown', runStartTime: 1700000000000, remainingMs: 1500_000, pausedAt: null, timeLeft: 1499 },
  });
  const next = buildCanonicalSyncState({
    state: baseState,
    dungeons: [],
    majorDungeons: [],
    liveTimer: { timerMode: 'countdown', runStartTime: 1700000000000, remainingMs: 1500_000, pausedAt: null, timeLeft: 1498 },
  });
  const muts = diffSyncSnapshots(prev, next, {
    userId: 'usr_abc123',
    deviceCode: 'dev-a',
    clientUpdatedAt: '2026-12-27T12:00:00.000Z',
  });
  assert.equal(muts.length, 0);
});

test('shouldApplyRemoteRow suppresses local echoes and preserves newer pending edits', () => {
  assert.equal(
    shouldApplyRemoteRow({
      localDeviceCode: 'dev-a',
      remoteDeviceCode: 'dev-a',
      remoteClientUpdatedAt: '2026-12-27T12:00:05.000Z',
    }),
    false
  );
  assert.equal(
    shouldApplyRemoteRow({
      localDeviceCode: 'dev-a',
      remoteDeviceCode: 'dev-b',
      remoteClientUpdatedAt: '2026-12-27T12:00:01.000Z',
      pendingClientUpdatedAt: '2026-12-27T12:00:05.000Z',
    }),
    false
  );
  assert.equal(
    shouldApplyRemoteRow({
      localDeviceCode: 'dev-a',
      remoteDeviceCode: 'dev-b',
      remoteClientUpdatedAt: '2026-12-27T12:00:10.000Z',
      pendingClientUpdatedAt: '2026-12-27T12:00:05.000Z',
    }),
    true
  );
});

test('mergeRemoteProfileIntoState preserves local credentials and applyTableRowsToLocalBundle respects tombstones', () => {
  const local = makeBaseState({ level: 5 });
  const merged = mergeRemoteProfileIntoState(local, {
    profile_json: { level: 9, sageApiKey: 'evil-override' },
    ledger_categories: [{ id: 'cat_x', name: 'X', color: 'sky', order: 0 }],
    client_updated_at: '2026-12-27T12:01:00.000Z',
  });
  assert.equal(merged.level, 9);
  assert.equal(merged.sageApiKey, 'sk-secret-must-not-upload');
  assert.equal(merged.account?.token, 'session.token');
  assert.equal(merged.ledgerCategories?.[0].id, 'cat_x');

  const bundled = applyTableRowsToLocalBundle({
    prevState: local,
    prevDungeons: [{ id: 'd1', name: 'Old' } as Dungeon],
    prevMajorDungeons: [],
    rowsByTable: {
      sd_ledger_entries: [
        { id: 'l1', deleted_at: '2026-12-27T12:02:00.000Z', payload: { id: 'l1' } },
        { id: 'l3', deleted_at: null, payload: { id: 'l3', settlementDate: '2026-12-27', startedAt: '2026-12-27T03:00:00Z', event: 'Walk', categoryId: 'cat_life' } },
      ],
      sd_dungeons: [
        { id: 'd1', deleted_at: null, payload: { id: 'd1', name: 'Updated' } },
      ],
    },
  });
  assert.deepEqual(
    (bundled.state.ledgerEntries || []).map((e) => e.id).sort(),
    ['l2', 'l3']
  );
  assert.equal(bundled.dungeons[0].name, 'Updated');
});

test('outbox memory fallback coalesces repeated edits to the same row', async () => {
  await clearOutbox();
  await putOutboxMutations([
    {
      table: 'sd_ledger_entries',
      pk: 'usr_1:l1',
      onConflict: 'user_id,id',
      row: { user_id: 'usr_1', id: 'l1', payload: { id: 'l1', event: 'v1' } },
      clientUpdatedAt: '2026-12-27T12:00:01.000Z',
    },
    {
      table: 'sd_ledger_entries',
      pk: 'usr_1:l1',
      onConflict: 'user_id,id',
      row: { user_id: 'usr_1', id: 'l1', payload: { id: 'l1', event: 'v2' } },
      clientUpdatedAt: '2026-12-27T12:00:02.000Z',
    },
  ]);
  const rows = await listOutboxMutations();
  assert.equal(rows.length, 1);
  assert.equal(rows[0].row.payload.event, 'v2');
  await removeOutboxKeys([rows[0].key]);
  assert.equal((await listOutboxMutations()).length, 0);
});

test('chunkArray partitions large migrations evenly', () => {
  assert.equal(chunkArray([], 200).length, 0);
  const chunks = chunkArray(Array.from({ length: 450 }, (_, i) => i), 200);
  assert.deepEqual(chunks.map((c) => c.length), [200, 200, 50]);
});

test('computePullSinceIso rewinds cursor by overlap window and handles empty/invalid cursors', () => {
  assert.equal(computePullSinceIso(null), null);
  assert.equal(computePullSinceIso(''), null);
  assert.equal(computePullSinceIso('not-a-date'), null);
  const cursor = '2026-12-29T04:10:00.000Z';
  const expected = new Date(Date.parse(cursor) - CURSOR_OVERLAP_MS).toISOString();
  assert.equal(computePullSinceIso(cursor), expected);
});

test('pickNewestIso keeps newest valid server timestamp and ignores invalid values', () => {
  assert.equal(pickNewestIso('', '2026-12-29T04:00:00.000Z'), '2026-12-29T04:00:00.000Z');
  assert.equal(pickNewestIso('2026-12-29T04:05:00.000Z', '2026-12-29T04:02:00.000Z'), '2026-12-29T04:05:00.000Z');
  assert.equal(pickNewestIso('2026-12-29T04:05:00.000Z', '2026-12-29T04:09:00.000Z'), '2026-12-29T04:09:00.000Z');
  assert.equal(pickNewestIso('2026-12-29T04:05:00.000Z', 'invalid'), '2026-12-29T04:05:00.000Z');
});

test('isSupabaseAuthError matches expired JWT / 401 errors without matching generic failures', () => {
  assert.equal(isSupabaseAuthError('JWT expired'), true);
  assert.equal(isSupabaseAuthError('PGRST301: JWSError'), true);
  assert.equal(isSupabaseAuthError('Unauthorized (401)'), true);
  assert.equal(isSupabaseAuthError('network timeout'), false);
  assert.equal(isSupabaseAuthError(null), false);
});

test('applyTableRowsToLocalBundle merges missed remote rows non-destructively when replaceMissing is false', () => {
  const local = makeBaseState();
  const bundled = applyTableRowsToLocalBundle({
    prevState: local,
    prevDungeons: [],
    prevMajorDungeons: [],
    replaceMissing: false,
    rowsByTable: {
      sd_ledger_entries: [
        {
          id: 'ios_backfill_1',
          deleted_at: null,
          payload: {
            id: 'ios_backfill_1',
            settlementDate: '2026-12-28',
            startedAt: '2026-12-28T13:00:00.000Z',
            event: 'Reading on iOS',
            categoryId: 'cat_work',
          },
        },
      ],
    },
  });
  assert.deepEqual(
    (bundled.state.ledgerEntries || []).map((e) => e.id).sort(),
    ['ios_backfill_1', 'l1', 'l2']
  );
});
