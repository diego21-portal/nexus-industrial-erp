import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const database = URL.parse(process.env.DATABASE_URL ?? '');
if (process.env.NEXUS_IDENTITY_TEST_DB !== 'disposable' ||
    !database || !['127.0.0.1', 'localhost', '[::1]'].includes(database.hostname) ||
    !['postgres:', 'postgresql:'].includes(database.protocol) || database.username !== 'nexus_app') {
  throw new Error('El ensayo requiere PostgreSQL local descartable con el rol nexus_app.');
}

const listener = createServer().listen(0, '127.0.0.1');
await once(listener, 'listening');
const { port } = listener.address();
await new Promise((resolve, reject) => listener.close((error) => error ? reject(error) : resolve()));

const publishedOrigin = 'https://erp.example.invalid';
const internalOrigin = 'http://127.0.0.1:' + port;
const [entry, staticDirectory] = process.argv.slice(2);
const executable = entry ? resolve(entry) : fileURLToPath(new URL('../../apps/api/dist/main.js', import.meta.url));
const webBuild = staticDirectory ? resolve(staticDirectory) : fileURLToPath(new URL('../../apps/web/dist/', import.meta.url));
const child = spawn(process.execPath, [executable], {
  env: {
    ...process.env, NODE_ENV: 'production', API_HOST: '127.0.0.1', API_PORT: String(port),
    APP_STATIC_DIR: webBuild, APP_ORIGIN: publishedOrigin, AUTH_ALLOW_INSECURE_LOCAL_HTTP: 'false',
  },
  stdio: 'ignore',
});
const stopped = once(child, 'exit');

function get(path, options) {
  return fetch(internalOrigin + path, { redirect: 'error', signal: AbortSignal.timeout(3_000), ...options });
}

async function waitReady() {
  for (let attempt = 0; attempt < 40; attempt++) {
    if (child.exitCode !== null || child.signalCode !== null) {
      throw new Error('Nexus salió antes de estar listo. Verificá el build y la configuración.');
    }
    try {
      const ready = await get('/health/ready');
      if (ready.ok && (await ready.json()).status === 'ready') return;
    } catch {
      // Allow the API time to bind, connect and accept requests.
    }
    await delay(250);
  }
  throw new Error('No se comprobó disponibilidad del runtime con PostgreSQL.');
}

try {
  await waitReady();

  const home = await get('/');
  assert.equal(home.status, 200);
  assert.match(home.headers.get('Content-Type') ?? '', /^text\/html/);
  assert.equal(home.headers.get('Cache-Control'), 'no-cache');
  assert.match(home.headers.get('Content-Security-Policy') ?? '', /frame-ancestors 'none'/);
  assert.equal(home.headers.get('X-Content-Type-Options'), 'nosniff');
  const document = await home.text();
  assert.match(document, /Nexus Industrial ERP/);
  const asset = document.match(/src="(\/assets\/[^"]+\.js)"/)?.[1];
  assert.ok(asset, 'El HTML referencia el JavaScript compilado por Vite.');
  const script = await get(asset);
  assert.equal(script.status, 200);
  assert.match(script.headers.get('Cache-Control') ?? '', /immutable/);
  await script.arrayBuffer();

  const manifest = await get('/manifest.webmanifest');
  assert.equal(manifest.status, 200);
  assert.equal(manifest.headers.get('Cache-Control'), 'no-cache');
  const app = await manifest.json();
  assert.equal(app.display, 'standalone');
  assert.ok(app.icons?.some(({ src }) => /^\/icons\/[^/]+\.png$/.test(src)), 'El manifiesto tiene iconos locales.');
  const icon = await get(app.icons.find(({ src }) => /^\/icons\/[^/]+\.png$/.test(src)).src);
  assert.equal(icon.status, 200);
  assert.equal(icon.headers.get('Content-Type'), 'image/png');
  await icon.arrayBuffer();

  const unknown = await get('/api/runtime-smoke-missing');
  assert.equal(unknown.status, 404);
  assert.match(unknown.headers.get('Content-Type') ?? '', /^application\/json/);

  const challenge = await get('/api/auth/csrf', { headers: { Origin: publishedOrigin } });
  assert.equal(challenge.status, 200);
  assert.equal(challenge.headers.get('Cache-Control'), 'no-store');
  const cookie = challenge.headers.get('Set-Cookie') ?? '';
  assert.match(cookie, /^__Host-nexus_challenge=/);
  assert.match(cookie, /; Secure(?:;|$)/);
  assert.match(cookie, /; HttpOnly(?:;|$)/);
  await challenge.json();

  console.log('Runtime listo. Web, recursos móviles, salud y cookie segura verificados en un mismo origen.');
} finally {
  if (child.exitCode === null && child.signalCode === null) child.kill('SIGTERM');
  const timer = setTimeout(() => child.kill('SIGKILL'), 3_000);
  try {
    await stopped;
  } finally {
    clearTimeout(timer);
  }
}
