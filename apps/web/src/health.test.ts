import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkHealth } from './health.ts';

const liveResponse = () => Response.json({ status: 'ok' });
const readyResponse = () => Response.json({ status: 'ready' });
const databaseUnavailable = () => Response.json({ status: 'unavailable' }, { status: 503 });

test('consulta vivo y listo en orden y confirma ambos servicios', async () => {
  const paths: string[] = [];
  const fetchRequest: typeof fetch = async (path, options) => {
    paths.push(String(path));
    assert.equal(options?.cache, 'no-store');
    return path === '/health/live' ? liveResponse() : readyResponse();
  };

  assert.deepEqual(await checkHealth(new AbortController().signal, fetchRequest), {
    kind: 'ready',
  });
  assert.deepEqual(paths, ['/health/live', '/health/ready']);
});

test('distingue un 503 de PostgreSQL y vuelve a comprobar luego de recuperarse', async () => {
  let available = false;
  const fetchRequest: typeof fetch = async (path) => {
    if (path === '/health/live') return liveResponse();

    return available ? readyResponse() : databaseUnavailable();
  };
  const { signal } = new AbortController();

  assert.deepEqual(await checkHealth(signal, fetchRequest), { kind: 'database-unavailable' });
  available = true;
  assert.deepEqual(await checkHealth(signal, fetchRequest), { kind: 'ready' });
});

test('deja la base sin verificar si la API deja de responder al consultar disponibilidad', async () => {
  const fetchRequest: typeof fetch = async (path) => {
    if (path === '/health/live') return liveResponse();

    throw new TypeError('network disconnected');
  };

  assert.deepEqual(await checkHealth(new AbortController().signal, fetchRequest), {
    kind: 'unverified',
    live: true,
    reason: 'network',
  });
});

test('un error de proxy deja la base sin verificar sin intentar acceder al segundo endpoint', async () => {
  const paths: string[] = [];
  const fetchRequest: typeof fetch = async (path) => {
    paths.push(String(path));
    return new Response(null, { status: 500 });
  };

  assert.deepEqual(await checkHealth(new AbortController().signal, fetchRequest), {
    kind: 'unverified',
    live: false,
    reason: 'network',
  });
  assert.deepEqual(paths, ['/health/live']);
});

test('un fallback de HTML en vivo no informa disponibilidad', async () => {
  const fetchRequest: typeof fetch = async () =>
    new Response('<title>Nexus</title>', { headers: { 'content-type': 'text/html' } });

  assert.deepEqual(await checkHealth(new AbortController().signal, fetchRequest), {
    kind: 'unverified',
    live: false,
    reason: 'invalid-response',
  });
});

test('rechaza un 503 de disponibilidad cuyo JSON no coincide con el contrato', async () => {
  const fetchRequest: typeof fetch = async (path) =>
    path === '/health/live' ? liveResponse() : Response.json({ message: 'Error' }, { status: 503 });

  assert.deepEqual(await checkHealth(new AbortController().signal, fetchRequest), {
    kind: 'unverified',
    live: true,
    reason: 'invalid-response',
  });
});
