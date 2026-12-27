import { createClient, type SupabaseClient } from '@supabase/supabase-js';

export interface SupabaseEnvConfig {
  url: string;
  anonKey: string;
}

export function getSupabaseEnvConfig(): SupabaseEnvConfig | null {
  const url = (import.meta.env.VITE_SUPABASE_URL as string | undefined)?.trim() || '';
  const anonKey = (import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined)?.trim() || '';
  if (!url || !anonKey) return null;
  return { url, anonKey };
}

interface CachedJwt {
  sessionToken: string;
  userId: string;
  token: string;
  expiresAt: number;
}

let cachedJwt: CachedJwt | null = null;
let inflightJwtPromise: Promise<
  | { kind: 'ok'; token: string; expiresAt: number; userId: string }
  | { kind: 'disabled' }
  | { kind: 'error'; message: string }
> | null = null;

export function clearCachedSupabaseJwt(): void {
  cachedJwt = null;
  inflightJwtPromise = null;
}

export function getCachedSupabaseJwtValue(): string | null {
  if (!cachedJwt) return null;
  if (Date.now() >= cachedJwt.expiresAt - 30_000) return null;
  return cachedJwt.token;
}

/**
 * Fetches or reuses a short-lived Supabase HS256 JWT minted by `/api/auth?action=supabase_token`.
 */
export async function getOrRefreshSupabaseJwt(
  sessionToken: string,
  userId: string,
  forceRefresh = false
): Promise<
  | { kind: 'ok'; token: string; expiresAt: number; userId: string }
  | { kind: 'disabled' }
  | { kind: 'error'; message: string }
> {
  if (!sessionToken || !userId) {
    return { kind: 'disabled' };
  }
  const now = Date.now();
  if (
    !forceRefresh &&
    cachedJwt &&
    cachedJwt.sessionToken === sessionToken &&
    cachedJwt.userId === userId &&
    now < cachedJwt.expiresAt - 5 * 60_000
  ) {
    return {
      kind: 'ok',
      token: cachedJwt.token,
      expiresAt: cachedJwt.expiresAt,
      userId: cachedJwt.userId,
    };
  }

  if (inflightJwtPromise && !forceRefresh) {
    return inflightJwtPromise;
  }

  const run = async () => {
    try {
      const res = await fetch('/api/auth?action=supabase_token', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${sessionToken}`,
        },
        cache: 'no-store',
      });
      const contentType = res.headers.get('content-type') || '';
      if (!contentType.includes('application/json')) {
        return { kind: 'error' as const, message: `Auth returned non-JSON (${res.status}).` };
      }
      const data = await res.json();
      if (!res.ok) {
        return { kind: 'error' as const, message: data?.error || `Token request failed (${res.status}).` };
      }
      if (data?.enabled === false) {
        return { kind: 'disabled' as const };
      }
      if (typeof data?.token !== 'string' || !data.token) {
        return { kind: 'error' as const, message: 'Server returned an empty Supabase JWT.' };
      }
      const expiresAt = typeof data.expiresAt === 'number' ? data.expiresAt : Date.now() + 3600_000;
      cachedJwt = {
        sessionToken,
        userId: data.userId || userId,
        token: data.token,
        expiresAt,
      };
      return {
        kind: 'ok' as const,
        token: cachedJwt.token,
        expiresAt: cachedJwt.expiresAt,
        userId: cachedJwt.userId,
      };
    } catch (err: any) {
      return { kind: 'error' as const, message: err?.message || 'Network error fetching Supabase token.' };
    } finally {
      inflightJwtPromise = null;
    }
  };

  inflightJwtPromise = run();
  return inflightJwtPromise;
}

export function createAuthedSupabaseClient(
  config: SupabaseEnvConfig,
  accessToken: () => Promise<string | null>
): SupabaseClient {
  return createClient(config.url, config.anonKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
    accessToken,
    realtime: {
      params: {
        eventsPerSecond: 10,
      },
    },
  });
}
