import test from 'node:test';
import assert from 'node:assert/strict';
import zlib from 'node:zlib';
import {
  GZIP_STORAGE_PREFIX,
  buildSaveMeta,
  decodeIncomingUpload,
  decodeStoredSave,
  deleteSaveKeys,
  encodeStoredSave,
  extractGzipBase64,
  getSyncStorageKeys,
  pushHistorySnapshot,
  readHistorySnapshots,
  readSaveMeta,
} from '../api/_shared/syncStorage';

function createMockRedis() {
  const kv = new Map<string, string>();
  const lists = new Map<string, string[]>();
  return {
    kv,
    lists,
    async get(key: string) {
      return kv.get(key) ?? null;
    },
    async set(key: string, val: string) {
      kv.set(key, val);
    },
    async del(key: string) {
      kv.delete(key);
      lists.delete(key);
    },
    async lPush(key: string, val: string) {
      const list = lists.get(key) ?? [];
      list.unshift(val);
      lists.set(key, list);
      return list.length;
    },
    async lTrim(key: string, start: number, stop: number) {
      const list = lists.get(key) ?? [];
      lists.set(key, list.slice(start, stop + 1));
    },
    async lRange(key: string, start: number, stop: number) {
      const list = lists.get(key) ?? [];
      return list.slice(start, stop + 1);
    },
  };
}

test('derives unified and legacy storage keys cleanly', () => {
  assert.deepEqual(getSyncStorageKeys('usr_123', true), {
    saveKey: 'scholar_user:usr_123:save',
    metaKey: 'scholar_user:usr_123:save_meta',
    historyKey: 'scholar_user:usr_123:save_history',
    historyListKey: 'scholar_user:usr_123:save_history_list',
  });
  assert.deepEqual(getSyncStorageKeys('code1234', false), {
    saveKey: 'scholar_sync_code1234',
    metaKey: 'scholar_sync_code1234_meta',
    historyKey: 'scholar_sync_code1234_history',
    historyListKey: 'scholar_sync_code1234_history_list',
  });
});

test('round-trips gz-encoded saves and still decodes legacy plain JSON', () => {
  const sample = {
    lastUpdated: '2026-12-27T11:00:00.000Z',
    savedByDeviceCode: 'dev-a',
    state: {
      level: 10,
      history: Array.from({ length: 50 }, (_, i) => ({ id: `s_${i}`, note: 'focus session' })),
    },
    dungeons: [],
    majorDungeons: [],
  };
  const encoded = encodeStoredSave(sample);
  assert.equal(encoded.stored.startsWith(GZIP_STORAGE_PREFIX), true);
  assert.equal(encoded.stored.length < encoded.byteSize, true);
  assert.equal(extractGzipBase64(encoded.stored), encoded.gzipBase64);
  assert.equal(extractGzipBase64(JSON.stringify(sample)), null);

  assert.deepEqual(decodeStoredSave(encoded.stored), sample);
  assert.deepEqual(decodeStoredSave(JSON.stringify(sample)), sample);
  assert.equal(decodeStoredSave(null), null);
});

test('decodes gzip-b64 and legacy localData uploads and rejects malformed payloads', () => {
  const obj = { lastUpdated: '2026-12-27T11:00:00.000Z', state: { coins: 42 } };
  const b64 = zlib.gzipSync(Buffer.from(JSON.stringify(obj))).toString('base64');

  const gzRes = decodeIncomingUpload({ encoding: 'gzip-b64', payload: b64 });
  assert.equal(gzRes.ok, true);
  if (!('error' in gzRes)) {
    assert.deepEqual(gzRes.localData, obj);
    assert.equal(gzRes.precompressedStored, `${GZIP_STORAGE_PREFIX}${b64}`);
  }

  const plainRes = decodeIncomingUpload({ localData: obj });
  assert.equal(plainRes.ok, true);
  if (!('error' in plainRes)) {
    assert.deepEqual(plainRes.localData, obj);
    assert.equal(plainRes.precompressedStored, undefined);
  }

  assert.equal(decodeIncomingUpload({ encoding: 'gzip-b64', payload: 'not-valid-gzip!!!' }).ok, false);
  assert.equal(decodeIncomingUpload({}).ok, false);
});

test('reads fast metadata key when present and recovers from legacy saveKey when missing', async () => {
  const client = createMockRedis();
  const keys = getSyncStorageKeys('usr_meta', true);

  assert.deepEqual(await readSaveMeta(client, keys), { exists: false, meta: null, raw: null });

  const legacySave = {
    lastUpdated: '2026-12-27T10:00:00.000Z',
    savedBy: 'Laptop',
    savedByDeviceCode: 'dev-1',
    state: { level: 3 },
  };
  await client.set(keys.saveKey, JSON.stringify(legacySave));
  const recovered = await readSaveMeta(client, keys);
  assert.equal(recovered.exists, true);
  assert.equal(recovered.meta?.rev, 0);
  assert.equal(recovered.meta?.hash, '');
  assert.equal(recovered.meta?.savedByDeviceCode, 'dev-1');
  assert.ok(recovered.raw);

  const storedMeta = buildSaveMeta(legacySave, { rev: 5, hash: 's256:abc', byteSize: 99, compressed: true });
  await client.set(keys.metaKey, JSON.stringify(storedMeta));
  const fast = await readSaveMeta(client, keys);
  assert.equal(fast.exists, true);
  assert.deepEqual(fast.meta, storedMeta);
  assert.equal(fast.raw, null);
});

test('caps Redis List history at 7 items and merges legacy string history entries', async () => {
  const client = createMockRedis();
  const keys = getSyncStorageKeys('usr_hist', true);

  await client.set(keys.historyKey, JSON.stringify([{ v: 'legacy-1' }, { v: 'legacy-2' }]));
  await pushHistorySnapshot(client, keys, { v: 'new-1' });
  await pushHistorySnapshot(client, keys, encodeStoredSave({ v: 'new-2' }).stored);

  const list1 = await readHistorySnapshots(client, keys);
  assert.deepEqual(list1, [{ v: 'new-2' }, { v: 'new-1' }, { v: 'legacy-1' }, { v: 'legacy-2' }]);

  for (let i = 3; i <= 8; i++) {
    await pushHistorySnapshot(client, keys, { v: `new-${i}` });
  }

  const list2 = await readHistorySnapshots(client, keys);
  assert.deepEqual(list2, [
    { v: 'new-8' },
    { v: 'new-7' },
    { v: 'new-6' },
    { v: 'new-5' },
    { v: 'new-4' },
    { v: 'new-3' },
    { v: 'new-2' },
  ]);

  await deleteSaveKeys(client, keys);
  assert.equal(client.kv.size, 0);
  assert.equal(client.lists.size, 0);
});
