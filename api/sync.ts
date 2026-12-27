import { createClient } from 'redis';
import type { VercelRequest, VercelResponse } from '@vercel/node';
import { verifyBearerToken } from './_shared/auth.js';
import { resolveSyncIdentity } from './_shared/identity.js';
import {
  ACCOUNT_CAPACITY,
  ACTIVE_USERS_KEY,
  countActiveAccounts,
  reconcileActiveAccounts,
  touchActiveAccount,
} from './_shared/capacity.js';
import {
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
} from './_shared/syncStorage.js';

// Initialize Redis client lazily to reuse connection in serverless environment
let redisClient: any = null;
const getRedisClient = async () => {
  if (redisClient && redisClient.isOpen) return redisClient;
  if (process.env.REDIS_URL) {
    try {
      redisClient = createClient({ url: process.env.REDIS_URL });
      redisClient.on('error', (err: any) => console.error('Redis Client Error', err));
      await redisClient.connect();
      return redisClient;
    } catch (err) {
      console.error("Redis initialization error:", err);
      return null;
    }
  }
  return null;
};

// ── Validation & rate limiting ────────────────────────────────────────────

const RATE_LIMIT_WINDOW_S = 60;
const RATE_LIMIT_MAX = 60;

function clientIp(req: VercelRequest): string {
  const fwd = req.headers['x-forwarded-for'];
  if (typeof fwd === 'string' && fwd.length > 0) return fwd.split(',')[0].trim();
  return req.socket?.remoteAddress || 'unknown';
}

/** Fixed-window counter per IP. INCR is atomic, so concurrent requests are safe. */
async function isRateLimited(client: any, req: VercelRequest): Promise<boolean> {
  try {
    const key = `scholar_rate_${clientIp(req)}`;
    const count = await client.incr(key);
    if (count === 1) await client.expire(key, RATE_LIMIT_WINDOW_S);
    return count > RATE_LIMIT_MAX;
  } catch (err) {
    // Fail open: never block syncs because the counter broke.
    console.error('Rate limit check failed:', err);
    return false;
  }
}

function formatConflictOrFetchResponse(
  raw: string | Buffer | null,
  acceptGzip: boolean,
  extra: Record<string, any>
) {
  if (acceptGzip) {
    const b64 = extractGzipBase64(raw);
    if (b64) {
      return { ...extra, encoded: 'gzip-b64', payload: b64 };
    }
  }
  return { ...extra, cloudData: decodeStoredSave(raw) };
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  try {
    const path = req.url?.split('?')[0];

    const client = await getRedisClient();
    if (!client) {
      return res.status(500).json({ error: "Cloud sync is not configured (Redis connection failed)." });
    }

    // Parse body if it's a string (fallback for missing Content-Type)
    let body = req.body;
    if (typeof body === 'string') {
      try {
        body = JSON.parse(body);
      } catch (e) {
        console.error("Failed to parse string body:", e);
      }
    }

    // Run IP rate-limit check and session verification in parallel to cut a full
    // Redis round-trip from every sync call.
    const [rateLimited, verifiedSession] = await Promise.all([
      isRateLimited(client, req),
      verifyBearerToken(client, req.headers.authorization),
    ]);
    if (rateLimited) {
      return res.status(429).json({ error: "Too many requests. Please try again later." });
    }

    // 1. A verified session acts as its own account. Without one, only a legacy
    //    sync code is accepted.
    const identity = resolveSyncIdentity(verifiedSession?.userId, body?.secretCode);
    if (identity.kind === 'denied') {
      return res.status(identity.status).json({ error: identity.error });
    }

    const activeIdentity = identity.identity;
    const isUnified = identity.unified;
    const keys = getSyncStorageKeys(activeIdentity, isUnified);

    // Check if history is requested
    if (path?.endsWith('/history')) {
      const historyList = await readHistorySnapshots(client, keys);
      return res.status(200).json({ success: true, history: historyList });
    }

    if (req.method === 'POST') {
      const {
        action,
        localData: rawLocalData,
        encoding,
        payload,
        forceOverwrite,
        acceptEncoding,
        sinceHash,
        localHash,
        baseHash,
        baseRev,
        expectedLastUpdated,
        savedBy,
        savedByDeviceCode,
      } = body || {};
      const acceptGzip = acceptEncoding === 'gzip-b64';

      // ── Lightweight metadata check (~200 B, zero capacity scan) ────────
      if (action === 'meta') {
        const existing = await readSaveMeta(client, keys);
        return res.status(200).json({ exists: existing.exists, meta: existing.meta });
      }

      // ── Claim device / backfill hash without re-uploading full save ────
      if (action === 'claim') {
        const existing = await readSaveMeta(client, keys);
        if (!existing.exists || !existing.meta) {
          return res.status(404).json({ success: false, error: 'No cloud save found to claim.' });
        }
        if (expectedLastUpdated && existing.meta.lastUpdated !== expectedLastUpdated) {
          return res.status(409).json({ conflict: true, meta: existing.meta });
        }
        const nextMeta = {
          ...existing.meta,
          ...(typeof savedBy === 'string' && savedBy ? { savedBy } : {}),
          ...(typeof savedByDeviceCode === 'string' && savedByDeviceCode ? { savedByDeviceCode } : {}),
          ...(typeof localHash === 'string' && localHash && (!existing.meta.hash || existing.meta.hash === localHash)
            ? { hash: localHash }
            : {}),
        };
        await client.set(keys.metaKey, JSON.stringify(nextMeta));
        return res.status(200).json({ success: true, meta: nextMeta });
      }

      // ── Fetch full save (legacy empty POST or action: 'fetch') ─────────
      const hasUploadPayload = Boolean(rawLocalData) || encoding === 'gzip-b64' || (typeof payload === 'string' && payload.length > 0);
      if (action === 'fetch' || !hasUploadPayload) {
        const existing = await readSaveMeta(client, keys);
        if (!existing.exists) {
          return res.status(200).json({ cloudData: null, meta: null });
        }
        if (sinceHash && existing.meta?.hash && sinceHash === existing.meta.hash) {
          return res.status(200).json({ unchanged: true, meta: existing.meta });
        }
        const raw = existing.raw ?? (await client.get(keys.saveKey));
        if (!raw) {
          return res.status(200).json({ cloudData: null, meta: null });
        }
        return res.status(200).json(formatConflictOrFetchResponse(raw, acceptGzip, { meta: existing.meta }));
      }

      // ── Upload save (single round-trip with optimistic concurrency) ────
      const decodedUpload = decodeIncomingUpload(body);
      if ('error' in decodedUpload) {
        return res.status(decodedUpload.status).json({ error: decodedUpload.error });
      }
      const localData = decodedUpload.localData;
      if (!localData.lastUpdated) localData.lastUpdated = new Date().toISOString();
      if (typeof savedBy === 'string' && savedBy && !localData.savedBy) localData.savedBy = savedBy;
      if (typeof savedByDeviceCode === 'string' && savedByDeviceCode && !localData.savedByDeviceCode) {
        localData.savedByDeviceCode = savedByDeviceCode;
      }

      const [existingSeatScore, existing] = await Promise.all([
        isUnified ? client.zScore(ACTIVE_USERS_KEY, activeIdentity) : Promise.resolve(0),
        readSaveMeta(client, keys),
      ]);

      // Only scan/reconcile the 300-seat pool when an account does not already hold a seat.
      if (isUnified && existingSeatScore === null) {
        await reconcileActiveAccounts(client);
        await touchActiveAccount(client, activeIdentity);

        const activeAccounts = await countActiveAccounts(client);
        if (activeAccounts > ACCOUNT_CAPACITY) {
          const rank = await client.zRank(ACTIVE_USERS_KEY, activeIdentity);
          if (rank !== null && rank >= ACCOUNT_CAPACITY) {
            await client.zRem(ACTIVE_USERS_KEY, activeIdentity);
            return res.status(403).json({ error: `Capacity Full: Multi-device sync is capped at ${ACCOUNT_CAPACITY} registered users in the free tier quota. Try again later when inactive slots clear up.` });
          }
        }
      }

      const prevMeta = existing.meta;
      const incomingHash = typeof localHash === 'string' ? localHash : '';

      // No-op if content hash already matches cloud.
      if (!forceOverwrite && existing.exists && prevMeta?.hash && incomingHash && prevMeta.hash === incomingHash) {
        return res.status(200).json({
          success: true,
          unchanged: true,
          lastUpdated: prevMeta.lastUpdated,
          meta: prevMeta,
        });
      }

      // Optimistic conflict check
      if (!forceOverwrite && existing.exists && prevMeta?.lastUpdated) {
        const baseMatchesHash = Boolean(
          typeof baseHash === 'string' && baseHash && prevMeta.hash && baseHash === prevMeta.hash
        );
        const baseMatchesRev = Boolean(
          typeof baseRev === 'number' && baseRev > 0 && typeof prevMeta.rev === 'number' && baseRev === prevMeta.rev
        );

        if (!baseMatchesHash && !baseMatchesRev) {
          const cloudTime = new Date(prevMeta.lastUpdated).getTime();
          const localTime = new Date(localData.lastUpdated || 0).getTime();
          const cloudDevice = prevMeta.savedByDeviceCode;
          const localDevice = localData.savedByDeviceCode;
          const deviceMismatch = Boolean(cloudDevice && localDevice && cloudDevice !== localDevice);

          if (deviceMismatch || cloudTime > localTime) {
            const prevRaw = existing.raw ?? (await client.get(keys.saveKey));
            return res.status(409).json(
              formatConflictOrFetchResponse(prevRaw, acceptGzip, { conflict: true, meta: prevMeta })
            );
          }
        }
      }

      // Backup previous snapshot into bounded Redis List (no 2.4 MB read-parse-write!)
      const historyTask = (async () => {
        if (existing.exists && prevMeta?.lastUpdated && prevMeta.lastUpdated !== localData.lastUpdated) {
          const prevRaw = existing.raw ?? (await client.get(keys.saveKey));
          if (prevRaw) {
            await pushHistorySnapshot(client, keys, prevRaw);
          }
        }
      })();

      const stored = decodedUpload.precompressedStored ?? encodeStoredSave(localData).stored;
      const nextMeta = buildSaveMeta(localData, {
        rev: (prevMeta?.rev || 0) + 1,
        hash: incomingHash,
        byteSize: decodedUpload.byteSize,
        compressed: true,
      });

      // Read prev snapshot for history first so we never race ahead of the saveKey overwrite.
      await historyTask;
      const writes: Promise<any>[] = [
        client.set(keys.saveKey, stored),
        client.set(keys.metaKey, JSON.stringify(nextMeta)),
      ];
      if (isUnified && existingSeatScore !== null) {
        writes.push(touchActiveAccount(client, activeIdentity));
      }
      await Promise.all(writes);
      return res.status(200).json({ success: true, lastUpdated: nextMeta.lastUpdated, meta: nextMeta });
    }

    if (req.method === 'DELETE') {
      await deleteSaveKeys(client, keys);
      return res.status(200).json({ success: true });
    }

    return res.status(405).json({ error: "Method not allowed" });
  } catch (error) {
    console.error("Sync error:", error);
    return res.status(500).json({ error: "Internal Server Error" });
  }
}
