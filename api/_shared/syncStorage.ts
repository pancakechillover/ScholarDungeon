import crypto from 'node:crypto';
import zlib from 'node:zlib';

export const GZIP_STORAGE_PREFIX = 'gz:';
export const MAX_INFLATED_BYTES = 20 * 1024 * 1024;
export const HISTORY_MAX_ITEMS = 3;

export interface SyncStorageKeys {
  saveKey: string;
  metaKey: string;
  historyKey: string; // legacy JSON string array
  historyListKey: string; // Redis list of gz-encoded snapshots
}

export interface SaveMeta {
  rev: number;
  hash: string;
  lastUpdated: string;
  savedBy?: string;
  savedByDeviceCode?: string;
  byteSize?: number;
  compressed?: boolean;
}

export function getSyncStorageKeys(identity: string, isUnifiedUser: boolean): SyncStorageKeys {
  if (isUnifiedUser) {
    return {
      saveKey: `scholar_user:${identity}:save`,
      metaKey: `scholar_user:${identity}:save_meta`,
      historyKey: `scholar_user:${identity}:save_history`,
      historyListKey: `scholar_user:${identity}:save_history_list`,
    };
  }
  return {
    saveKey: `scholar_sync_${identity}`,
    metaKey: `scholar_sync_${identity}_meta`,
    historyKey: `scholar_sync_${identity}_history`,
    historyListKey: `scholar_sync_${identity}_history_list`,
  };
}

export function encodeStoredSave(obj: unknown): { stored: string; gzipBase64: string; byteSize: number } {
  const jsonText = JSON.stringify(obj);
  const byteSize = Buffer.byteLength(jsonText, 'utf8');
  const gzipBase64 = zlib.gzipSync(Buffer.from(jsonText, 'utf8'), { level: 6 }).toString('base64');
  return {
    stored: `${GZIP_STORAGE_PREFIX}${gzipBase64}`,
    gzipBase64,
    byteSize,
  };
}

export function extractGzipBase64(raw: string | Buffer | null | undefined): string | null {
  if (!raw) return null;
  const text = raw.toString();
  return text.startsWith(GZIP_STORAGE_PREFIX) ? text.slice(GZIP_STORAGE_PREFIX.length) : null;
}

export function decodeStoredSave(raw: string | Buffer | null | undefined): any | null {
  if (!raw) return null;
  const text = raw.toString();
  if (!text) return null;
  if (text.startsWith(GZIP_STORAGE_PREFIX)) {
    const b64 = text.slice(GZIP_STORAGE_PREFIX.length);
    const inflated = zlib.gunzipSync(Buffer.from(b64, 'base64'), {
      maxOutputLength: MAX_INFLATED_BYTES,
    });
    return JSON.parse(inflated.toString('utf8'));
  }
  return JSON.parse(text);
}

export type DecodedUpload =
  | { ok: true; localData: any; precompressedStored?: string; byteSize: number }
  | { ok: false; status: 400; error: string };

export function decodeIncomingUpload(body: any): DecodedUpload {
  if (!body || typeof body !== 'object') {
    return { ok: false, status: 400, error: 'Invalid upload payload' };
  }

  if (body.encoding === 'gzip-b64') {
    if (typeof body.payload !== 'string' || !body.payload) {
      return { ok: false, status: 400, error: 'Missing gzip-b64 payload' };
    }
    try {
      const compressedBuf = Buffer.from(body.payload, 'base64');
      const inflatedBuf = zlib.gunzipSync(compressedBuf, {
        maxOutputLength: MAX_INFLATED_BYTES,
      });
      const parsed = JSON.parse(inflatedBuf.toString('utf8'));
      if (!parsed || typeof parsed !== 'object') {
        return { ok: false, status: 400, error: 'Decoded save payload must be a JSON object' };
      }
      return {
        ok: true,
        localData: parsed,
        precompressedStored: `${GZIP_STORAGE_PREFIX}${body.payload}`,
        byteSize: inflatedBuf.length,
      };
    } catch {
      return { ok: false, status: 400, error: 'Failed to decompress gzip-b64 sync payload' };
    }
  }

  if (body.localData && typeof body.localData === 'object') {
    return {
      ok: true,
      localData: body.localData,
      byteSize: Buffer.byteLength(JSON.stringify(body.localData), 'utf8'),
    };
  }

  return { ok: false, status: 400, error: 'No save payload provided' };
}

export function buildSaveMeta(
  saveObj: any,
  opts: { rev: number; hash?: string; byteSize?: number; compressed?: boolean }
): SaveMeta {
  const lastUpdated =
    typeof saveObj?.lastUpdated === 'string' && saveObj.lastUpdated
      ? saveObj.lastUpdated
      : new Date().toISOString();
  const meta: SaveMeta = {
    rev: opts.rev,
    hash: typeof opts.hash === 'string' ? opts.hash : '',
    lastUpdated,
  };
  if (typeof saveObj?.savedBy === 'string' && saveObj.savedBy) {
    meta.savedBy = saveObj.savedBy;
  }
  if (typeof saveObj?.savedByDeviceCode === 'string' && saveObj.savedByDeviceCode) {
    meta.savedByDeviceCode = saveObj.savedByDeviceCode;
  }
  if (typeof opts.byteSize === 'number' && Number.isFinite(opts.byteSize)) {
    meta.byteSize = opts.byteSize;
  }
  if (typeof opts.compressed === 'boolean') {
    meta.compressed = opts.compressed;
  }
  return meta;
}

export function fallbackCanonicalHash(obj: unknown): string {
  return crypto.createHash('sha256').update(JSON.stringify(obj)).digest('hex');
}

export async function readSaveMeta(
  client: any,
  keys: SyncStorageKeys
): Promise<{ exists: boolean; meta: SaveMeta | null; raw: string | null }> {
  const metaRaw = await client.get(keys.metaKey);
  if (metaRaw) {
    try {
      const parsed = JSON.parse(metaRaw.toString()) as SaveMeta;
      if (parsed && typeof parsed.lastUpdated === 'string') {
        return { exists: true, meta: parsed, raw: null };
      }
    } catch {
      // Fall through to saveKey recovery if metaKey is corrupted.
    }
  }

  const saveRaw = await client.get(keys.saveKey);
  if (!saveRaw) {
    return { exists: false, meta: null, raw: null };
  }

  const rawStr = saveRaw.toString();
  const decoded = decodeStoredSave(rawStr);
  if (!decoded) {
    return { exists: false, meta: null, raw: null };
  }

  const meta = buildSaveMeta(decoded, {
    rev: 0,
    hash: '',
    compressed: rawStr.startsWith(GZIP_STORAGE_PREFIX),
  });
  return { exists: true, meta, raw: rawStr };
}

export async function pushHistorySnapshot(
  client: any,
  keys: SyncStorageKeys,
  prevRawOrObj: string | Buffer | Record<string, any>
): Promise<void> {
  if (!prevRawOrObj) return;
  let stored: string;
  if (typeof prevRawOrObj === 'string' || Buffer.isBuffer(prevRawOrObj)) {
    const asStr = prevRawOrObj.toString();
    if (asStr.startsWith(GZIP_STORAGE_PREFIX)) {
      stored = asStr;
    } else {
      stored = `${GZIP_STORAGE_PREFIX}${zlib.gzipSync(Buffer.from(asStr, 'utf8'), { level: 6 }).toString('base64')}`;
    }
  } else {
    stored = encodeStoredSave(prevRawOrObj).stored;
  }

  await client.lPush(keys.historyListKey, stored);
  await client.lTrim(keys.historyListKey, 0, HISTORY_MAX_ITEMS - 1);
}

export async function readHistorySnapshots(
  client: any,
  keys: SyncStorageKeys
): Promise<any[]> {
  const results: any[] = [];

  if (typeof client.lRange === 'function') {
    const items: string[] = (await client.lRange(keys.historyListKey, 0, HISTORY_MAX_ITEMS - 1)) || [];
    for (const item of items) {
      try {
        const decoded = decodeStoredSave(item);
        if (decoded) results.push(decoded);
      } catch {
        // Skip corrupted history slot rather than failing the whole history view.
      }
    }
  }

  if (results.length < HISTORY_MAX_ITEMS) {
    const legacyRaw = await client.get(keys.historyKey);
    if (legacyRaw) {
      try {
        const legacyList = JSON.parse(legacyRaw.toString());
        if (Array.isArray(legacyList)) {
          for (const entry of legacyList) {
            if (results.length >= HISTORY_MAX_ITEMS) break;
            if (entry && typeof entry === 'object') {
              results.push(entry);
            }
          }
        }
      } catch {
        // Ignore malformed legacy history blob.
      }
    }
  }

  return results;
}

export async function deleteSaveKeys(client: any, keys: SyncStorageKeys): Promise<void> {
  await client.del(keys.saveKey);
  await client.del(keys.metaKey);
  await client.del(keys.historyKey);
  await client.del(keys.historyListKey);
}
