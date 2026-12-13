import 'reflect-metadata';
import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { NestFactory } from '@nestjs/core';
import { PrismaPg } from '@prisma/adapter-pg';
import { AppModule } from '../dist/app.module.js';
import { hashPassword } from '../dist/auth/password.js';
import { PrismaClient } from '../dist/generated/prisma/client.js';

const localOrigin = 'http://127.0.0.1:5173';
const futureSession = 30 * 60 * 1000;

function database(url) {
  return new PrismaClient({
    adapter: new PrismaPg({ connectionString: url, connectionTimeoutMillis: 5_000 }),
  });
}

async function startApi(context, origin) {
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

function browser(base) {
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

function status(response, expected, label) {
  assert.equal(response.status, expected, label);
  return response.body;
}

async function prepareLogin(client) {
  const response = await client.request('/api/auth/csrf');
  client.csrf = status(response, 200, 'preparar el login').csrfToken;
  assert.equal(typeof client.csrf, 'string');
  return response;
}

async function login(client, credentials, { existingChallenge = false } = {}) {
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

test('identidad y organizaciones con PostgreSQL real', { timeout: 100_000 }, async (context) => {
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

  const run = randomUUID();
  const password = randomBytes(24).toString('base64url');
  const passwordHash = await hashPassword(password);
  const users = await Promise.all(['owner', 'member', 'outsider', 'expiry'].map((name) =>
    migration.user.create({ data: { email: name + '-' + run + '@example.invalid', displayName: name, passwordHash } }),
  ));
  const [ownerUser, memberUser, outsiderUser, expiryUser] = users;
  const credentials = (user) => ({ email: user.email, password });
  process.env.AUTH_ALLOW_INSECURE_LOCAL_HTTP = 'true';
  const apiUrl = await startApi(context, localOrigin);
  const owner = browser(apiUrl);
  const member = browser(apiUrl);
  const outsider = browser(apiUrl);

  status(await outsider.request('/api/auth/session'), 401, 'petición anónima');
  const anonymous = await prepareLogin(owner);
  assert(anonymous.setCookies.some((cookie) => cookie.startsWith('nexus_challenge=')));
  const anonymousCookie = owner.cookie;
  const anonymousCsrf = owner.csrf;
  status(await owner.request('/api/auth/login', {
    method: 'POST', body: credentials(ownerUser), origin: 'https://otra.example.invalid',
  }), 403, 'origen ajeno');
  status(await owner.request('/api/auth/login', {
    method: 'POST', body: credentials(ownerUser), csrf: false,
  }), 403, 'login sin CSRF');
  await login(owner, credentials(ownerUser), { existingChallenge: true });
  assert(!owner.cookie.includes('nexus_challenge='));
  assert.notEqual(owner.csrf, anonymousCsrf);
  assert.notEqual(owner.cookie, anonymousCookie);
  status(await owner.request('/api/auth/login', {
    method: 'POST', body: credentials(ownerUser), cookie: anonymousCookie, csrf: anonymousCsrf,
  }), 403, 'desafío de login de un solo uso');

  await prepareLogin(outsider);
  const unknown = await outsider.request('/api/auth/login', {
    method: 'POST', body: { email: 'missing-' + run + '@example.invalid', password },
  });
  status(unknown, 401, 'usuario inexistente');
  await prepareLogin(outsider);
  const badPassword = await outsider.request('/api/auth/login', {
    method: 'POST', body: { email: outsiderUser.email, password: password + '!' },
  });
  status(badPassword, 401, 'contraseña incorrecta');
  assert.equal(unknown.body.message, badPassword.body.message);
  await login(outsider, credentials(outsiderUser));
  await login(member, credentials(memberUser));

  status(await owner.request('/api/organizations', {
    method: 'POST', body: { name: 'No debe quedar persistida ' + run }, csrf: outsider.csrf,
  }), 403, 'CSRF de otra sesión');
  status(await owner.request('/api/organizations', {
    method: 'POST', body: { name: 'No debe quedar persistida ' + run }, origin: false,
  }), 403, 'origen ausente');
  assert.deepEqual(status(await owner.request('/api/organizations'), 200, 'empresa inexistente tras rechazo'), []);
  const first = status(await owner.request('/api/organizations', {
    method: 'POST', body: { name: 'Taller Norte' }, origin: false, referer: localOrigin + '/inicio',
  }), 201, 'crear empresa con Referer del origen permitido');
  const second = status(await owner.request('/api/organizations', {
    method: 'POST', body: { name: 'Taller Sur' },
  }), 201, 'crear otra empresa');
  assert.equal(first.role, 'OWNER');
  assert.equal(second.role, 'OWNER');
  for (const organization of [first, second]) {
    const result = await owner.request('/api/organizations/' + organization.id + '/members', {
      method: 'POST', body: { email: memberUser.email },
    });
    const joined = status(result, 201, 'asignar membresía');
    assert.equal(joined.userId, memberUser.id);
    assert.equal(joined.role, 'MEMBER');
  }

  const firstPath = '/api/organizations/' + first.id;
  const secondPath = '/api/organizations/' + second.id;
  assert.deepEqual(status(await outsider.request('/api/organizations'), 200, 'aislamiento en listado de empresas'), []);
  status(await outsider.request(firstPath), 404, 'aislamiento en detalle');
  status(await outsider.request(firstPath + '/members'), 404, 'aislamiento en miembros');
  status(await outsider.request(firstPath + '/members', {
    method: 'POST', body: { email: outsiderUser.email },
  }), 404, 'impedir una escritura en otra empresa');
  status(await member.request(firstPath + '/members'), 403, 'miembro sin permiso administrativo');
  status(await owner.request(firstPath + '/members/' + ownerUser.id, {
    method: 'DELETE',
  }), 403, 'conservar al propietario');
  status(await owner.request(firstPath + '/members', {
    method: 'POST', body: { email: memberUser.email },
  }), 201, 'repetir el alta manteniendo una sola membresía');
  const members = status(await owner.request(firstPath + '/members'), 200, 'dueño consulta miembros');
  assert.deepEqual(new Set(members.map((user) => user.userId)), new Set([ownerUser.id, memberUser.id]));

  const priorCookie = member.cookie;
  const previousToken = priorCookie.match(/(?:^|; )nexus_session=([^;]+)/)[1];
  const originalSession = await migration.session.findUniqueOrThrow({
    where: { tokenDigest: createHash('sha256').update(previousToken).digest('hex') },
  });
  const active = status(await member.request('/api/auth/organization', {
    method: 'POST', body: { organizationId: first.id },
  }), 200, 'seleccionar con membresía');
  member.csrf = active.csrfToken;
  assert.equal(active.activeOrganizationId, first.id);
  assert.notEqual(member.cookie, priorCookie);
  const rotated = await migration.session.findFirstOrThrow({
    where: { userId: memberUser.id, revokedAt: null },
  });
  assert.equal(rotated.expiresAt.getTime(), originalSession.expiresAt.getTime());
  status(await member.request('/api/auth/session', { cookie: priorCookie }), 401, 'cookie anterior tras la rotación');
  status(await owner.request(firstPath + '/members/' + memberUser.id, {
    method: 'DELETE',
  }), 204, 'revocar membresía mientras el miembro conserva sesión');

  const current = status(await member.request('/api/auth/session'), 200, 'sesión válida con contexto revocado');
  assert.equal(current.activeOrganizationId, null);
  member.csrf = current.csrfToken;
  status(await member.request(firstPath), 404, 'empresa revocada');
  status(await member.request('/api/auth/organization', {
    method: 'POST', body: { organizationId: first.id },
  }), 404, 'selección revocada');
  const remaining = status(await member.request('/api/organizations'), 200, 'preservar acceso a la otra empresa');
  assert.deepEqual(remaining.map((org) => org.id), [second.id]);
  status(await member.request(secondPath), 200, 'acceso todavía autorizado');

  const validCookie = member.cookie;
  status(await member.request('/api/auth/logout', { method: 'POST' }), 204, 'cerrar sesión');
  assert(!member.cookie.includes('nexus_session='));
  status(await member.request('/api/auth/session', { cookie: validCookie }), 401, 'sesión revocada tras salir');

  const expiring = browser(apiUrl);
  await login(expiring, credentials(expiryUser));
  const now = Date.now();
  await migration.session.updateMany({
    where: { userId: expiryUser.id, revokedAt: null },
    data: {
      createdAt: new Date(now - 2 * futureSession),
      lastSeenAt: new Date(now - futureSession - 5_000),
      idleExpiresAt: new Date(now - 5_000),
      expiresAt: new Date(now + futureSession),
    },
  });
  status(await expiring.request('/api/auth/session'), 401, 'vencimiento por inactividad');
  await login(expiring, credentials(expiryUser));
  const session = await migration.session.findFirstOrThrow({
    where: { userId: expiryUser.id },
    orderBy: { createdAt: 'desc' },
  });
  await migration.session.update({
    where: { id: session.id },
    data: {
      createdAt: new Date(now - 10 * 60 * 60 * 1000),
      lastSeenAt: new Date(now - futureSession),
      idleExpiresAt: new Date(now - 5_000),
      expiresAt: new Date(now - 5_000),
    },
  });
  status(await expiring.request('/api/auth/session'), 401, 'vencimiento absoluto');

  const audit = await migration.auditEvent.findMany({ where: { organizationId: first.id } });
  assert(audit.some((event) => event.kind === 'ORGANIZATION_CREATED' && event.userId === ownerUser.id));
  assert.equal(audit.filter((event) => event.kind === 'MEMBERSHIP_GRANTED' && event.subjectUserId === memberUser.id).length, 1);
  assert(audit.some((event) => event.kind === 'MEMBERSHIP_REVOKED' && event.userId === ownerUser.id && event.subjectUserId === memberUser.id));
  assert(!JSON.stringify(audit).includes(password));
  await assert.rejects(appRole.auditEvent.findMany({ take: 1 }), 'la API no puede leer la auditoría');
  await assert.rejects(appRole.auditEvent.deleteMany({ where: { organizationId: first.id } }), 'la API no puede borrar la auditoría');
});

test('cookies seguras con un origen HTTPS', { timeout: 25_000 }, async (context) => {
  const base = await startApi(context, 'https://nexus.example.invalid');
  const secure = browser(base);
  const response = await prepareLogin(secure);
  const cookie = response.setCookies.find((header) => header.startsWith('__Host-nexus_challenge='));
  assert(cookie);
  assert.match(cookie, /(?:^|;)\s*Secure(?:;|$)/i);
  assert.match(cookie, /(?:^|;)\s*HttpOnly(?:;|$)/i);
  assert.match(cookie, /SameSite=Lax/i);
  assert.match(cookie, /Path=\//i);
  assert.doesNotMatch(cookie, /(?:^|;)\s*Domain=/i);
});
