import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  ABSOLUTE_LIFETIME_MS,
  IDLE_LIFETIME_MS,
  csrfToken,
  digestToken,
  formatCookie,
  generateToken,
  hasAllowedOrigin,
  matchesCsrf,
  nextIdleExpiry,
  readAuthConfig,
  readCookie,
} from '../dist/auth/auth-security.js';
import { AttemptWindow } from '../dist/auth/auth-throttle.js';
import { hashPassword, verifyPassword } from '../dist/auth/password.js';
import { readCredentials, readOrganizationId } from '../dist/auth/auth-input.js';

test('configures host-only secure cookies and restricts the HTTP exception to local development', () => {
  const origin = 'https://nexus.example.test';
  const config = readAuthConfig({ APP_ORIGIN: origin });
  assert.deepEqual(config, {
    origin,
    secure: true,
    sessionCookie: '__Host-nexus_session',
    challengeCookie: '__Host-nexus_challenge',
  });
  const token = generateToken();
  const cookie = formatCookie(config, config.sessionCookie, token, ABSOLUTE_LIFETIME_MS);
  assert.match(cookie, /Max-Age=28800; Path=\/; HttpOnly; SameSite=Lax; Secure$/);
  assert.doesNotMatch(cookie, /Domain=/i);
  assert.match(formatCookie(config, config.sessionCookie, '', 0), /Max-Age=0/);

  const local = { APP_ORIGIN: 'http://127.0.0.1:5173', AUTH_ALLOW_INSECURE_LOCAL_HTTP: 'true' };
  const localConfig = readAuthConfig(local);
  assert.equal(localConfig.sessionCookie, 'nexus_session');
  assert.doesNotMatch(formatCookie(localConfig, localConfig.sessionCookie, token, 60_000), /Secure/);
  assert.equal(readAuthConfig({ APP_ORIGIN: local.APP_ORIGIN }), undefined);
  assert.equal(readAuthConfig({ ...local, NODE_ENV: 'production' }), undefined);
  assert.equal(readAuthConfig({ ...local, APP_ORIGIN: 'http://nexus.example.test' }), undefined);
  assert.equal(readAuthConfig({ APP_ORIGIN: `${origin}/unexpected` }), undefined);
});

test('binds CSRF to the specific cookie and purpose, and prefers Origin over Referer', () => {
  const origin = 'https://nexus.example.test';
  assert.equal(hasAllowedOrigin({ origin }, origin), true);
  assert.equal(hasAllowedOrigin({ referer: `${origin}/dashboard` }, origin), true);
  assert.equal(hasAllowedOrigin({ origin: 'null', referer: origin }, origin), false);
  assert.equal(hasAllowedOrigin({ referer: 'https://nexus.example.test.other.test' }, origin), false);
  assert.equal(hasAllowedOrigin({}, origin), false);
  const token = generateToken();
  const csrf = csrfToken(token, 'session');
  assert.equal(matchesCsrf(csrf, token, 'session'), true);
  assert.equal(matchesCsrf(csrf, token, 'challenge'), false);
  assert.equal(matchesCsrf(csrf, generateToken(), 'session'), false);
  assert.equal(matchesCsrf(undefined, token, 'session'), false);
  assert.equal(matchesCsrf([csrf, csrf], token, 'session'), false);
  assert.equal(matchesCsrf(`${csrf}\n`, token, 'session'), false);
  assert.match(digestToken(token), /^[a-f\d]{64}$/);
  assert.equal(readCookie(`nexus_session=${token}; other=cookie`, 'nexus_session'), token);
  assert.equal(readCookie(`nexus_session=${token}; nexus_session=${token}`, 'nexus_session'), undefined);
  assert.equal(readCookie('nexus_session=not-a-valid-token', 'nexus_session'), undefined);
});

test('keeps the idle deadline below the absolute expiry on renewal', () => {
  const now = new Date('2026-12-12T00:00:00Z');
  const soon = new Date(now.getTime() + 1_000);
  const later = new Date(now.getTime() + ABSOLUTE_LIFETIME_MS);
  assert.deepEqual(nextIdleExpiry(now, soon), soon);
  assert.equal(nextIdleExpiry(now, later).getTime() - now.getTime(), IDLE_LIFETIME_MS);
});

test('bounds the number of attempts and tracked keys and expires counters', () => {
  const window = new AttemptWindow(2, 1_000, 2);
  assert.equal(window.tryTake('first', 0), true);
  assert.equal(window.tryTake('first', 1), true);
  assert.equal(window.tryTake('first', 2), false);
  assert.equal(window.tryTake('second', 2), true);
  assert.equal(window.tryTake('third', 3), false);
  assert.equal(window.tryTake('third', 1_000), true);
  assert.equal(window.tryTake('first', 1_001), false);
  assert.equal(window.tryTake('second', 1_002), true);
});

test('hashes credentials with individual salts and rejects wrong and missing hashes', async () => {
  const password = 'Una frase sintética para la prueba.';
  const first = await hashPassword(password);
  const second = await hashPassword(password);
  assert.match(first, /^\$argon2id\$v=19\$m=19456,t=2,p=1\$/);
  assert.notEqual(first, second);
  assert.equal(await verifyPassword(password, first), true);
  assert.equal(await verifyPassword('Otra frase', first), false);
  assert.equal(await verifyPassword(password), false);
  assert.equal(await verifyPassword(password, '$argon2id$v=19$m=999999,t=10,p=6$invalid'), false);
  await assert.rejects(hashPassword('💡'.repeat(257)), RangeError);
});

test('limits and normalizes login input without changing the password', () => {
  assert.deepEqual(readCredentials({ email: ' Owner@Example.Test ', password: ' spaces ' }), {
    email: 'owner@example.test',
    password: ' spaces ',
  });
  assert.throws(() => readCredentials({ email: 'bad', password: 'valid' }), { status: 400 });
  assert.throws(() => readCredentials({ email: 'owner@example.test', password: '💡'.repeat(257) }), { status: 400 });
  assert.throws(() => readCredentials({ email: 'owner@example.test', password: 'pw', isAdmin: true }), { status: 400 });
  assert.equal(readOrganizationId({ organizationId: '9DE1F9CF-E195-48E4-864B-23C70958E093' }),
    '9de1f9cf-e195-48e4-864b-23c70958e093');
  assert.throws(() => readOrganizationId({ organizationId: 'bad' }), { status: 400 });
});
