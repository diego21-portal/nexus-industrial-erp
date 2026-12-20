import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { hashPassword } from '../dist/auth/password.js';
import { localDatabase } from './demo-data.mjs';
import { browser, localOrigin, login, startApi } from './identity-fixture.mjs';

const routes = ['inventory/balances', 'work-orders'];
const warmupSeconds = 60;
const measurementSeconds = 300;

// Bulk setup only. Measurements below go through HTTP with real user sessions.
async function company(tx, name, passwordHash) {
  const { id: org } = await tx.organization.create({ data: { name } });
  const accounts = await tx.user.createManyAndReturn({
    data: Array.from({ length: 10 }, (_, index) => ({
      email: name + index + '@example.invalid', displayName: name + index, passwordHash,
    })),
    select: { id: true, email: true },
  });
  const { id: role } = await tx.organizationRole.create({ data: {
    organizationId: org, name: 'Consulta', nameKey: 'consulta', permissions: ['INVENTORY_READ', 'WORK_ORDERS_READ'],
  } });
  const actor = accounts[0].id;
  await tx.membership.createMany({ data: accounts.map(({ id: userId }) => ({
    userId, organizationId: org, ...(userId === actor ? { role: 'OWNER' } : { customRoleId: role }),
  })) });
  const { id: warehouse } = await tx.warehouse.create({
    data: { organizationId: org, code: 'CENTRAL', name: 'Central' },
  });
  assert.equal(await tx.$executeRaw`
    INSERT INTO materials (organization_id, sku, name, unit, is_divisible)
    SELECT ${org}::uuid, 'MAT-' || n, 'Pieza ' || n, 'unidad', false FROM generate_series(1, 1000) AS n
  `, 1000);
  assert.equal(await tx.$executeRaw`
    INSERT INTO stock_movements (organization_id, material_id, warehouse_id, actor_user_id, kind,
                                 quantity, physical_delta, reserved_delta, reason, request_id)
    SELECT organization_id, id, ${warehouse}::uuid, ${actor}::uuid, 'IN', 1, 1, 0, 'QA-14', gen_random_uuid()
    FROM materials CROSS JOIN generate_series(1, 10) WHERE organization_id = ${org}::uuid
  `, 10000);
  assert.equal(await tx.$executeRaw`
    INSERT INTO stock_balances (organization_id, material_id, warehouse_id, physical)
    SELECT organization_id, material_id, warehouse_id, sum(physical_delta)
    FROM stock_movements WHERE organization_id = ${org}::uuid GROUP BY 1, 2, 3
  `, 1000);
  assert.equal(await tx.$executeRaw`
    WITH orders AS (
      INSERT INTO work_orders (organization_id, created_by_user_id, title, requester, priority)
      SELECT ${org}::uuid, ${actor}::uuid, 'Inspección ' || n, 'Taller', 'MEDIA'
      FROM generate_series(1, 500) AS n RETURNING id
    ), events AS (
      INSERT INTO work_order_events (organization_id, order_id, actor_user_id, action, request_id,
                                     payload_hash, version, to_status)
      SELECT ${org}::uuid, id, ${actor}::uuid, 'create', gen_random_uuid(),
             encode(sha256(uuid_send(id)), 'hex'), 1, 'SOLICITADA' FROM orders RETURNING id
    )
    INSERT INTO audit_events (organization_id, user_id, kind, work_order_event_id)
    SELECT ${org}::uuid, ${actor}::uuid, 'WORK_ORDER_CREATE', id FROM events
  `, 500);
  return accounts.map(({ email }) => ({ org, email }));
}

function report(label, samples) {
  for (const route of routes) {
    const observations = samples.filter((item) => item.route === route);
    const durations = observations.filter((item) => item.ok).map(({ elapsed }) => elapsed).sort((a, b) => a - b);
    const errors = observations.length - durations.length;
    const p95 = durations[Math.ceil(durations.length * 0.95) - 1];
    console.log({ label, route, requests: observations.length, errors, p95Ms: p95?.toFixed(2) });
    assert.equal(errors, 0, route);
    if (label === 'medición') assert(p95 < 300, route + ' supera el objetivo de p95');
  }
}

test('QA-14 · saldos y OT en dos empresas, 20 sesiones y 25 filas por página', { timeout: 450_000 }, async (context) => {
  const db = localDatabase();
  context.after(() => db.$disconnect());
  const password = randomBytes(24).toString('base64url');
  const passwordHash = await hashPassword(password);
  const users = await db.$transaction(async (tx) => {
    assert.equal(await tx.organization.count(), 0, 'Usá una base de rendimiento descartable, migrada y sin empresas.');
    return [...await company(tx, 'norte', passwordHash), ...await company(tx, 'sur', passwordHash)];
  }, { timeout: 30_000 });
  process.env.AUTH_ALLOW_INSECURE_LOCAL_HTTP = 'true';
  const base = await startApi(context, localOrigin);
  for (const user of users) {
    user.client = browser(base);
    await login(user.client, { email: user.email, password });
  }

  async function read({ client, org }, route, page) {
    const start = performance.now();
    let ok = false;
    try {
      const { status, body } = await client.request('/api/organizations/' + org + '/' + route + '?page=' + page);
      const rows = route === 'work-orders' ? body.orders : body;
      ok = status === 200 && Array.isArray(rows) && rows.length === 25;
    } catch {
      // Count timeouts and unreadable responses as failed requests, never as a short latency.
    }
    return { route, ok, elapsed: performance.now() - start };
  }

  report('primera lectura', await Promise.all(routes.map((route, i) => read(users[i], route, 1))));
  async function phase(label, seconds) {
    const samples = [];
    const start = performance.now();
    await Promise.all(users.map(async (user, index) => {
      for (let tick = 0; tick < seconds; tick++) {
        const scheduled = start + 1000 * tick + index * 50;
        await delay(Math.max(0, scheduled - performance.now()));
        const route = routes[(tick + index) % 2];
        const pages = route === 'work-orders' ? 20 : 40;
        samples.push(await read(user, route, 1 + ((Math.floor(tick / 2) + index) % pages)));
      }
    }));
    report(label, samples);
  }
  await phase('calentamiento', warmupSeconds);
  await phase('medición', measurementSeconds);
});
