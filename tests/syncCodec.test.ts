import test from 'node:test';
import assert from 'node:assert/strict';
import {
  compressToGzipBase64,
  computeSyncHash,
  decodeSyncResponseSave,
  decompressFromGzipBase64,
} from '../src/utils/syncCodec';
import { getSyncFingerprint } from '../src/utils/syncFingerprint';
import { DEFAULT_AUTO_SYNC_DEBOUNCE_SECONDS, resolveAutoSyncMode } from '../src/utils/syncMode';

test('computes stable prefixed SHA-256 hashes', async () => {
  const h1 = await computeSyncHash('{"a":1,"b":2}');
  const h2 = await computeSyncHash('{"a":1,"b":2}');
  const h3 = await computeSyncHash('{"a":1,"b":3}');
  assert.match(h1, /^s256:[0-9a-f]{64}$/);
  assert.equal(h1, h2);
  assert.notEqual(h1, h3);
  assert.equal(await computeSyncHash(''), '');
});

test('compresses and decompresses gzip-b64 payloads cleanly', async () => {
  const sample = JSON.stringify({
    state: { entries: Array.from({ length: 40 }, (_, i) => ({ id: i, text: 'hello world' })) },
  });
  const b64 = await compressToGzipBase64(sample);
  assert.equal(typeof b64, 'string');
  if (b64) {
    assert.equal(await decompressFromGzipBase64(b64), sample);
    assert.deepEqual(await decodeSyncResponseSave({ encoded: 'gzip-b64', payload: b64 }), JSON.parse(sample));
  }
  assert.deepEqual(await decodeSyncResponseSave({ cloudData: { ok: true } }), { ok: true });
});

test('excludes volatile lastTeamData from sync fingerprint', () => {
  const a = { state: { level: 5, lastTeamData: { tick: 1 } }, dungeons: [], majorDungeons: [] };
  const b = { state: { level: 5, lastTeamData: { tick: 2, extra: 'guild' } }, dungeons: [], majorDungeons: [] };
  assert.equal(getSyncFingerprint(a), getSyncFingerprint(b));
});

test('resolves legacy interval and unset autoSyncMode to debounce (1s default)', () => {
  assert.equal(DEFAULT_AUTO_SYNC_DEBOUNCE_SECONDS, 1);
  assert.equal(resolveAutoSyncMode(undefined), 'debounce');
  assert.equal(resolveAutoSyncMode({ autoSyncMode: 'interval' }), 'debounce');
  assert.equal(resolveAutoSyncMode({ autoSyncMode: 'debounce' }), 'debounce');
  assert.equal(resolveAutoSyncMode({ autoSyncMode: 'manual' }), 'manual');
});
