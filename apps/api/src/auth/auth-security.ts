import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import type { IncomingMessage } from 'node:http';

export interface AuthConfig {
  origin: string;
  secure: boolean;
  sessionCookie: string;
  challengeCookie: string;
}

export const IDLE_LIFETIME_MS = 30 * 60 * 1_000;
export const ABSOLUTE_LIFETIME_MS = 8 * 60 * 60 * 1_000;
export const CHALLENGE_LIFETIME_MS = 10 * 60 * 1_000;
const TOKEN_FORMAT = /^[A-Za-z0-9_-]{43}$/;
const LOOPBACK_NAMES = new Set(['127.0.0.1', 'localhost', '[::1]']);

export function readAuthConfig(env: NodeJS.ProcessEnv): AuthConfig | undefined {
  const url = URL.parse(env.APP_ORIGIN ?? '');
  if (!url || url.username || url.password || url.pathname !== '/' || url.hash || url.search) {
    return;
  }

  const secure = url.protocol === 'https:';
  const localHttp = url.protocol === 'http:' && LOOPBACK_NAMES.has(url.hostname)
    && env.NODE_ENV !== 'production' && env.AUTH_ALLOW_INSECURE_LOCAL_HTTP === 'true';
  if (!secure && !localHttp) return;

  const prefix = secure ? '__Host-' : '';
  return {
    origin: url.origin,
    secure,
    sessionCookie: `${prefix}nexus_session`,
    challengeCookie: `${prefix}nexus_challenge`,
  };
}

export function hasAllowedOrigin(headers: IncomingMessage['headers'], origin: string): boolean {
  if (headers.origin !== undefined) return headers.origin === origin;
  if (typeof headers.referer !== 'string') return false;
  return URL.parse(headers.referer)?.origin === origin;
}

export function generateToken(): string {
  return randomBytes(32).toString('base64url');
}

export function digestToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

type CsrfScope = 'challenge' | 'session';

function isToken(value: unknown): value is string {
  return typeof value === 'string' && value.length === 43 && TOKEN_FORMAT.test(value);
}

export function csrfToken(token: string, scope: CsrfScope): string {
  return createHmac('sha256', token).update(`nexus:csrf:v1:${scope}`).digest('base64url');
}

export function matchesCsrf(header: unknown, token: string, scope: CsrfScope): boolean {
  return isToken(header)
    && timingSafeEqual(Buffer.from(csrfToken(token, scope)), Buffer.from(header));
}

export function readCookie(header: string | undefined, name: string): string | undefined {
  const values = (header ?? '').split(';').map(part => part.trim())
    .filter(part => part.startsWith(`${name}=`))
    .map(part => part.slice(name.length + 1));
  return values.length === 1 && isToken(values[0]) ? values[0] : undefined;
}

export function formatCookie(config: AuthConfig, name: string, token: string, lifetimeMs: number): string {
  const maxAge = Math.ceil(Math.max(0, lifetimeMs) / 1_000);
  const secureFlag = config.secure ? '; Secure' : '';
  return `${name}=${token}; Max-Age=${maxAge}; Path=/; HttpOnly; SameSite=Lax${secureFlag}`;
}

export function nextIdleExpiry(now: Date, expiresAt: Date): Date {
  return new Date(Math.min(now.getTime() + IDLE_LIFETIME_MS, expiresAt.getTime()));
}
