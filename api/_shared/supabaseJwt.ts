import crypto from 'crypto';

export const DEFAULT_SUPABASE_JWT_TTL_SECONDS = 3600; // 1 hour

function base64UrlEncode(input: string | Buffer): string {
  return Buffer.from(input)
    .toString('base64')
    .replace(/=+$/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');
}

export function getSupabaseJwtSecret(): string | null {
  const secret = process.env.SUPABASE_JWT_SECRET?.trim();
  if (!secret || secret.length < 16) return null;
  return secret;
}

export interface MintSupabaseJwtResult {
  token: string;
  expiresAt: number; // epoch ms
}

/**
 * Mints a short-lived HS256 JWT compatible with Supabase PostgREST and Realtime
 * RLS policies written against `(select auth.jwt() ->> 'sub')`.
 */
export function mintSupabaseJwt(params: {
  userId: string;
  secret: string;
  nowSec?: number;
  ttlSeconds?: number;
}): MintSupabaseJwtResult {
  const {
    userId,
    secret,
    nowSec = Math.floor(Date.now() / 1000),
    ttlSeconds = DEFAULT_SUPABASE_JWT_TTL_SECONDS,
  } = params;

  const header = base64UrlEncode(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const expSec = nowSec + ttlSeconds;
  const payload = base64UrlEncode(
    JSON.stringify({
      sub: userId,
      role: 'authenticated',
      aud: 'authenticated',
      iss: 'scholars-dungeon',
      iat: nowSec,
      exp: expSec,
    })
  );
  const signingInput = `${header}.${payload}`;
  const signature = base64UrlEncode(
    crypto.createHmac('sha256', secret).update(signingInput, 'utf8').digest()
  );

  return {
    token: `${signingInput}.${signature}`,
    expiresAt: expSec * 1000,
  };
}
