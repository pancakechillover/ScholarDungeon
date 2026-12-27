/**
 * Client-side sync compression, hashing, and metadata caching helpers.
 *
 * Keeps Redis sync fast without changing the logical save format:
 * - SHA-256 fingerprint hashes let startup checks compare ~200 B metadata instead
 *   of downloading the entire save on every launch.
 * - Native gzip (base64 envelope) cuts ~800 KB JSON saves down to ~170 KB on
 *   the wire while remaining compatible with Vercel / Express JSON parsing.
 */

export const MAX_KEEPALIVE_BYTES = 60 * 1024;
export const SYNC_META_STORAGE_KEY = 'scholars_dungeon_sync_meta';

export interface CachedSyncMeta {
  identity: string;
  rev: number;
  hash: string;
  lastUpdated: string;
}

export interface ServerSaveMeta {
  rev: number;
  hash: string;
  lastUpdated: string;
  savedBy?: string;
  savedByDeviceCode?: string;
  byteSize?: number;
  compressed?: boolean;
}

function uint8ToBase64(bytes: Uint8Array): string {
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(bytes).toString('base64');
  }
  const CHUNK_SIZE = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += CHUNK_SIZE) {
    const slice = bytes.subarray(i, i + CHUNK_SIZE);
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

function base64ToUint8(b64: string): Uint8Array {
  if (typeof Buffer !== 'undefined') {
    return new Uint8Array(Buffer.from(b64, 'base64'));
  }
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

/**
 * Returns a prefixed SHA-256 hex digest of a canonical fingerprint string.
 * Returns empty string if Web Crypto is unavailable (e.g. non-secure HTTP),
 * signaling callers to fall back to full fingerprint comparison cleanly.
 */
export async function computeSyncHash(canonicalJson: string): Promise<string> {
  if (!canonicalJson) return '';
  try {
    const subtle = typeof globalThis !== 'undefined' ? globalThis.crypto?.subtle : undefined;
    if (!subtle) return '';
    const data = new TextEncoder().encode(canonicalJson);
    const digest = await subtle.digest('SHA-256', data);
    const bytes = new Uint8Array(digest);
    let hex = '';
    for (let i = 0; i < bytes.length; i++) {
      hex += bytes[i].toString(16).padStart(2, '0');
    }
    return `s256:${hex}`;
  } catch {
    return '';
  }
}

export async function compressToGzipBase64(text: string): Promise<string | null> {
  if (typeof CompressionStream === 'undefined') return null;
  try {
    const encoded = new TextEncoder().encode(text);
    const stream = new Blob([encoded]).stream().pipeThrough(new CompressionStream('gzip'));
    const ab = await new Response(stream).arrayBuffer();
    return uint8ToBase64(new Uint8Array(ab));
  } catch {
    return null;
  }
}

export async function decompressFromGzipBase64(b64: string): Promise<string> {
  if (typeof DecompressionStream === 'undefined') {
    throw new Error('This browser cannot decompress gzip sync payloads.');
  }
  const bytes = base64ToUint8(b64);
  const stream = new Blob([bytes as BlobPart]).stream().pipeThrough(new DecompressionStream('gzip'));
  return new Response(stream).text();
}

export async function decodeSyncResponseSave(data: any): Promise<any | null> {
  if (!data || typeof data !== 'object') return null;
  if (data.encoded === 'gzip-b64' && typeof data.payload === 'string') {
    const jsonText = await decompressFromGzipBase64(data.payload);
    return JSON.parse(jsonText);
  }
  return data.cloudData ?? null;
}

export function loadCachedSyncMeta(): CachedSyncMeta | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    const raw = localStorage.getItem(SYNC_META_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed.identity !== 'string' || typeof parsed.lastUpdated !== 'string') {
      return null;
    }
    return {
      identity: parsed.identity,
      rev: typeof parsed.rev === 'number' ? parsed.rev : 0,
      hash: typeof parsed.hash === 'string' ? parsed.hash : '',
      lastUpdated: parsed.lastUpdated,
    };
  } catch {
    return null;
  }
}

export function saveCachedSyncMeta(meta: CachedSyncMeta): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(SYNC_META_STORAGE_KEY, JSON.stringify(meta));
  } catch {
    // Best-effort cache; never block sync on quota errors.
  }
}

export function clearCachedSyncMeta(): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.removeItem(SYNC_META_STORAGE_KEY);
  } catch {
    // Ignore storage errors.
  }
}
