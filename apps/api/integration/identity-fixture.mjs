import 'reflect-metadata';
import assert from 'node:assert/strict';
import { NestFactory } from '@nestjs/core';
import { PrismaPg } from '@prisma/adapter-pg';
import { AppModule } from '../dist/app.module.js';
import { PrismaClient } from '../dist/generated/prisma/client.js';

export const localOrigin = 'http://127.0.0.1:5173';

function database(url) {
  return new PrismaClient({
    adapter: new PrismaPg({ connectionString: url, connectionTimeoutMillis: 15_000 }),
  });
}

export async function startApi(context, origin) {
  const originalOrigin = process.env.APP_ORIGIN;
  process.env.APP_ORIGIN = origin;
  const app = await NestFactory.create(AppModule, { logger: false, abortOnError: false });
  context.after(async () => {
    await app.close();
    if (originalOrigin === undefined) delete process.env.APP_ORIGIN;
    else process.env.APP_ORIGIN = originalOrigin;
  });
  await app.listen(0, '127.0.0.1');
  return app.getUrl();
}

export function browser(base) {
  const cookies = new Map();
  let csrf;
  return {
    set csrf(value) { csrf = value; },
    get csrf() { return csrf; },
    get cookie() { return [...cookies].map(([name, value]) => name + '=' + value).join('; '); },
    async request(path, options = {}) {
      const method = options.method ?? 'GET';
      const headers = new Headers();
      const cookie = options.cookie ?? this.cookie;
      if (cookie) headers.set('cookie', cookie);
      if (method !== 'GET' && options.origin !== false) headers.set('origin', options.origin ?? localOrigin);
      if (options.referer) headers.set('referer', options.referer);
      if (method !== 'GET' && options.csrf !== false && (options.csrf ?? csrf)) {
        headers.set('x-csrf-token', options.csrf ?? csrf);
      }
      if (options.body !== undefined) headers.set('content-type', 'application/json');
      const response = await fetch(base + path, {
        method,
        headers,
        body: options.body === undefined ? undefined : JSON.stringify(options.body),
        signal: AbortSignal.timeout(8_000),
      });
      const setCookies = response.headers.getSetCookie();
      if (options.cookie === undefined) {
        for (const header of setCookies) {
          const pair = header.split(';')[0];
          const separator = pair.indexOf('=');
          const name = pair.slice(0, separator);
          const value = pair.slice(separator + 1);
          if (!value || /(?:^|;)\s*max-age=0(?:;|$)/i.test(header)) cookies.delete(name);
          else cookies.set(name, value);
        }
      }
      const body = response.status === 204 ? null : await response.json();
      return { status: response.status, body, setCookies, cache: response.headers.get('cache-control') };
    },
  };
}

export function status(response, expected, label) {
  assert.equal(response.status, expected, label);
  return response.body;
}

export async function prepareLogin(client) {
  const response = await client.request('/api/auth/csrf');
  client.csrf = status(response, 200, 'preparar el login').csrfToken;
  assert.equal(typeof client.csrf, 'string');
  return response;
}

export async function login(client, credentials, { existingChallenge = false } = {}) {
  if (!existingChallenge) await prepareLogin(client);
  const response = await client.request('/api/auth/login', { method: 'POST', body: credentials });
  const identity = status(response, 200, 'login válido');
  assert(identity.csrfToken);
  assert.equal(identity.user.email, credentials.email);
  assert.equal(identity.activeOrganizationId, null);
  assert.equal(response.cache, 'no-store');
  const cookieHeader = response.setCookies.find((header) => header.startsWith('nexus_session='));
  assert(cookieHeader);
  assert.match(cookieHeader, /HttpOnly/i);
  assert.match(cookieHeader, /SameSite=Lax/i);
  assert.match(cookieHeader, /Path=\//i);
  assert.doesNotMatch(cookieHeader, /(?:^|;)\s*(Secure|Domain)\b/i);
  assert(!JSON.stringify(identity).includes(cookieHeader.split(';')[0].split('=')[1]));
  client.csrf = identity.csrfToken;
  return identity;
}

export function identityDatabase(context) {
  if (process.env.NEXUS_IDENTITY_TEST_DB !== 'disposable') {
    throw new Error('Las pruebas de identidad requieren una base descartable explícita.');
  }
  const migrationUrl = URL.parse(process.env.MIGRATION_DATABASE_URL ?? '');
  const applicationUrl = URL.parse(process.env.DATABASE_URL ?? '');
  assert.equal(migrationUrl?.username, 'nexus_migrator');
  assert.equal(applicationUrl?.username, 'nexus_app');
  assert.equal(migrationUrl.host + migrationUrl.pathname, applicationUrl.host + applicationUrl.pathname);
  assert(['127.0.0.1', 'localhost', '[::1]'].includes(migrationUrl.hostname));
  const migration = database(migrationUrl.href);
  context.after(() => migration.$disconnect());
  const appRole = database(applicationUrl.href);
  context.after(() => appRole.$disconnect());

  return { migration, appRole };
}
