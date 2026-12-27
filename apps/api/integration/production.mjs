import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { InventoryService } from '../dist/inventory/inventory.service.js';
import { WorkOrdersService } from '../dist/work-orders/work-orders.service.js';
import { seedDemo } from './demo-data.mjs';
import { browser, identityDatabase, localOrigin, login, startApi } from './identity-fixture.mjs';

const day = '2031-03-01';
const instant = (time) => day + 'T' + time + ':00.000Z';
const window = (assetId, start, end) => ({ assetId, startsAt: instant(start), endsAt: instant(end) });

function calendarWriter(client, run) {
  const database = { getClient: () => ({
    $transaction: (operation, options) => client.$transaction((transaction) => run(transaction, operation), options),
  }) };
  return new WorkOrdersService(database, new InventoryService(database));
}

async function race(client, operations, expectedConflict) {
  // Exercise two independent PostgreSQL transactions, with both connections
  // held before either transaction reaches the command engine.
  const joined = Promise.withResolvers();
  const connections = new Set();
  const services = calendarWriter(client, async (transaction, operation) => {
    const [{ pid }] = await transaction.$queryRaw`SELECT pg_backend_pid() AS pid`;
    connections.add(pid);
    if (connections.size === 2) joined.resolve();
    const timer = setTimeout(() => joined.reject(new Error('Se necesitan dos conexiones PostgreSQL.')), 3_000);
    try {
      await joined.promise;
      return await operation(transaction);
    } finally {
      clearTimeout(timer);
    }
  });
  const results = await Promise.allSettled(operations.map((operation) => operation(services)));
  assert.equal(connections.size, 2);
  const accepted = results.flatMap((result, index) => result.status === 'fulfilled' ? [index] : []);
  assert.equal(accepted.length, 1, 'exactamente una transacción debe confirmarse');
  const winner = accepted[0];
  const loser = winner === 0 ? 1 : 0;
  const error = results[loser].reason;
  assert.equal(error.getStatus(), 409);
  assert.equal(error.getResponse().code, expectedConflict);
  return { winner, loser, receipt: results[winner].value };
}

test('agenda de producción con PostgreSQL real', { timeout: 120_000 }, async (context) => {
  const { migration, appRole } = identityDatabase(context);
  const password = randomBytes(24).toString('base64url');
  const { north, south, users } = await seedDemo('qa09-' + randomBytes(4).toString('hex'), password);
  const organizationId = north.id;
  process.env.AUTH_ALLOW_INSECURE_LOCAL_HTTP = 'true';
  const base = await startApi(context, localOrigin);
  const clients = {};
  for (const user of ['admin', 'oficina', 'control', 'operario', 'sur']) {
    const identity = users[user];
    const client = browser(base);
    await login(client, { email: identity.email, password });
    clients[user] = { id: identity.id, client };
  }
  const { admin, oficina, control, operario, sur } = clients;
  const anonymous = { client: browser(base) };

  const org = (id) => '/api/organizations/' + id;
  const production = org(north.id) + '/production';
  const foreignProduction = org(south.id) + '/production';
  const workOrders = org(north.id) + '/work-orders';
  const maintenance = org(north.id) + '/maintenance';

  async function call(actor, method, path, body, expected) {
    const response = await actor.client.request(path, { method, body });
    assert.equal(response.status, expected, method + ' ' + path + ' · ' + JSON.stringify(response.body));
    if (path.includes('/production') || path.includes('/work-orders')) {
      assert.equal(response.cache, 'no-store');
      if (expected >= 400) assert.match(response.body.correlationId, /^[a-f0-9-]{36}$/i);
    }
    return response.body;
  }

  const get = (actor, path, expected = 200) => call(actor, 'GET', path, undefined, expected);
  const post = (actor, path, body, expected = 201) => call(actor, 'POST', path, body, expected);
  const orderDetail = (actor, orderId, expected = 200) => get(actor, production + '/orders/' + orderId, expected);
  const workDetail = (actor, orderId) => get(actor, workOrders + '/' + orderId);
  const actionBody = (order, data = {}) => ({ expectedVersion: order.version, requestId: randomUUID(), ...data });
  const send = (actor, orderId, action, body, expected = 201) =>
    post(actor, workOrders + '/' + orderId + '/' + action, body, expected);
  const act = (actor, order, action, data = {}, expected = 201) =>
    send(actor, order.id, action, actionBody(order, data), expected);

  const agenda = (actor, fields = {}, expected = 200, endpoint = production) => {
    const query = new URLSearchParams({ from: instant('00:00'), to: instant('23:59'), ...fields });
    return get(actor, endpoint + '/agenda?' + query, expected);
  };

  async function plan(title, existing) {
    const created = existing ?? await post(oficina, workOrders, {
      requestId: randomUUID(), title, requester: 'Taller Norte', priority: 'MEDIA',
    });
    const evaluated = await act(oficina, created, 'evaluate', { scope: 'Ajuste de equipo', materialNeeds: 'Sin materiales' });
    const approved = await act(control, evaluated, 'approve');
    return act(oficina, approved, 'plan', { plannedStart: day, plannedEnd: day, lines: [] });
  }

  const press = await post(oficina, maintenance + '/assets', { code: 'PRENSA-A', name: 'Prensa A', location: 'Nave Norte' });
  const lathe = await post(oficina, maintenance + '/assets', { code: 'TORNO-B', name: 'Torno B', location: 'Nave Norte' });
  const southPress = await post(sur, org(south.id) + '/maintenance/assets', {
    code: press.code, name: 'Prensa Sur', location: 'Nave Sur',
  });
  const first = await plan('Ajuste inicial');
  const second = await plan('Ajuste complementario');

  await context.test('QA-22 · agenda UTC y permisos por organización', async () => {
    assert.deepEqual(await get(oficina, production + '/orders?search=inicial'), {
      page: 1, hasMore: false,
      orders: [{ id: first.id, title: 'Ajuste inicial', version: first.version, status: 'PLANIFICADA', booking: null }],
    });
    const detail = (await orderDetail(oficina, first.id)).order;
    assert.equal(detail.canEdit, true);
    assert.equal(detail.requiredAssetId, null);
    assert.deepEqual(detail.predecessors, []);
    assert.equal((await orderDetail(control, first.id)).order.canEdit, false);
    assert.deepEqual((await get(oficina, production + '/assets?search=prensa')).assets, [press]);
    assert.deepEqual((await get(oficina, production + '/assets?search=%25')).assets, []);
    assert.deepEqual((await get(control, production + '/assets?page=2')).assets, []);
    assert.deepEqual((await get(oficina, foreignProduction + '/assets')).assets, [southPress]);
    assert.deepEqual((await agenda(oficina, { assetId: press.id })).bookings, []);
    await get(anonymous, production + '/orders', 401);
    await get(operario, production + '/orders', 403);
    await get(sur, production + '/orders', 404);
    await get(sur, foreignProduction + '/orders/' + first.id, 404);
    await get(admin, production + '/orders?organization=otra', 400);
    await get(oficina, production + '/orders?page=0', 400);
    await agenda(oficina, { from: instant('12:00'), to: instant('12:00') }, 400);
    await agenda(oficina, { to: '2031-05-01T00:00:00.000Z' }, 400);
    await agenda(oficina, { from: '2031-03-01T00:00:00-03:00' }, 400);
    await act(control, first, 'schedule', window(press.id, '08:00', '09:00'), 403);
    const denied = await oficina.client.request(workOrders + '/' + first.id + '/schedule', {
      method: 'POST', csrf: false, body: actionBody(first, window(press.id, '08:00', '09:00')),
    });
    assert.equal(denied.status, 403);
    await act(oficina, first, 'schedule', window(southPress.id, '08:00', '09:00'), 404);
    await act(oficina, first, 'schedule', window(press.id, '08:00', '08:00'), 400);
    await act(oficina, first, 'schedule', {
      ...window(press.id, '08:00', '09:00'), endsAt: '2031-03-08T08:00:00.001Z',
    }, 400);
    assert.equal((await workDetail(oficina, first.id)).version, first.version);
  });

  await context.test('QA-23 · competencia de franjas, reprogramación y liberación', async () => {
    const orders = [first, second];
    const requests = orders.map((order) => actionBody(order, window(press.id, '08:00', '09:00')));
    const { winner, loser, receipt } = await race(appRole, orders.map((order, index) => (service) =>
      service.act(oficina.id, north.id, order.id, 'schedule', requests[index])), 'SCHEDULE_OVERLAP');
    assert.equal(receipt.id, orders[winner].id);
    assert.equal(receipt.version, orders[winner].version + 1);
    const scheduled = (await agenda(control)).bookings;
    assert.deepEqual(scheduled.map(({ orderId }) => orderId), [receipt.id]);
    assert.equal((await orderDetail(oficina, orders[loser].id)).order.version, orders[loser].version);

    // Exactly adjacent intervals may share the same asset.
    const adjacent = await act(oficina, orders[loser], 'schedule', window(press.id, '09:00', '10:00'));
    assert.deepEqual((await agenda(control)).bookings.map(({ orderId }) => orderId), [receipt.id, adjacent.id]);
    assert.deepEqual((await agenda(control, { to: instant('09:00') })).bookings.map(({ orderId }) => orderId), [receipt.id]);
    assert.deepEqual((await agenda(control, { from: instant('09:00') })).bookings.map(({ orderId }) => orderId), [adjacent.id]);
    assert.deepEqual((await agenda(oficina, {}, 200, foreignProduction)).bookings, []);

    const original = (await orderDetail(oficina, adjacent.id)).order;
    const denial = await act(oficina, adjacent, 'schedule', window(press.id, '08:59', '09:30'), 409);
    assert.equal(denial.code, 'SCHEDULE_OVERLAP');
    const stale = await act(oficina, orders[loser], 'schedule', window(lathe.id, '09:00', '10:00'), 409);
    assert.equal(stale.code, 'STALE_VERSION');

    const abort = new Error('Fallo sintético antes de confirmar la reprogramación.');
    const failing = calendarWriter(appRole, async (transaction, operation) => {
      await operation(transaction);
      throw abort;
    });
    const next = actionBody(adjacent, window(lathe.id, '09:00', '10:00'));
    await assert.rejects(failing.act(oficina.id, north.id, adjacent.id, 'schedule', next), (error) => error === abort);
    assert.deepEqual((await orderDetail(oficina, adjacent.id)).order, original);
    const detail = await workDetail(oficina, adjacent.id);
    assert.equal(detail.events.filter(({ action }) => action === 'schedule').length, 1);

    const moved = await send(oficina, adjacent.id, 'schedule', next);
    const replay = await send(oficina, adjacent.id, 'schedule', {
      ...next, startsAt: next.startsAt.replace('.000Z', 'Z'), endsAt: next.endsAt.replace('.000Z', 'Z'),
    });
    assert.deepEqual(replay, moved);
    assert.equal((await send(oficina, adjacent.id, 'schedule', { ...next, endsAt: instant('11:00') }, 409)).code, 'REQUEST_REUSED');

    // Cancellation frees the old slot and the released row ceases to appear in reads.
    const cancelled = await act(control, receipt, 'cancel', { reason: 'Se libera el equipo para otra orden.' });
    assert.equal(cancelled.status, 'CANCELADA');
    assert.equal((await orderDetail(oficina, receipt.id)).order.booking, null);
    const persisted = await migration.productionBooking.findUniqueOrThrow({
      where: { organizationId_orderId: { organizationId, orderId: receipt.id } },
    });
    assert(persisted.releasedAt);
    const reused = await act(oficina, moved, 'schedule', window(press.id, '08:00', '09:00'));
    const released = await act(oficina, reused, 'unschedule');
    assert.equal(released.version, reused.version + 1);
    assert.equal((await act(oficina, released, 'unschedule', {}, 409)).code, 'BOOKING_NOT_FOUND');
    assert.deepEqual((await agenda(control)).bookings, []);
    const audited = await migration.auditEvent.count({ where: { organizationId, kind: 'WORK_ORDER_SCHEDULE' } });
    assert.equal(audited, 4, 'los rechazos y reintentos no escriben auditoría adicional');
  });

  await context.test('QA-24 · dependencias acíclicas y precedencia temporal', async () => {
    let a = await plan('Revisión de alineación');
    let b = await plan('Montaje de soportes');
    let c = await plan('Cierre de montaje');
    const d = await plan('Orden concurrente D');
    const e = await plan('Orden concurrente E');

    b = await act(oficina, b, 'add-dependency', { predecessorId: a.id });
    c = await act(oficina, c, 'add-dependency', { predecessorId: b.id });
    const cycles = await act(oficina, a, 'add-dependency', { predecessorId: c.id }, 409);
    assert.equal(cycles.code, 'DEPENDENCY_CYCLE');
    assert.equal((await act(oficina, a, 'add-dependency', { predecessorId: a.id }, 409)).code, 'DEPENDENCY_CYCLE');
    assert.equal((await act(oficina, b, 'add-dependency', { predecessorId: a.id }, 409)).code, 'DEPENDENCY_ALREADY_EXISTS');
    assert.deepEqual((await orderDetail(control, b.id)).order.predecessors.map(({ id }) => id), [a.id]);

    a = await act(oficina, a, 'schedule', window(press.id, '11:00', '12:00'));
    b = await act(oficina, b, 'schedule', window(lathe.id, '12:00', '13:00'));
    c = await act(oficina, c, 'schedule', window(press.id, '13:00', '14:00'));
    assert.equal((await act(oficina, a, 'schedule', window(press.id, '11:00', '12:01'), 409)).code, 'DEPENDENCY_TIME_CONFLICT');
    assert.equal((await act(oficina, b, 'schedule', window(lathe.id, '11:59', '13:00'), 409)).code, 'DEPENDENCY_TIME_CONFLICT');
    assert.equal((await orderDetail(control, a.id)).order.booking.endsAt, instant('12:00'));
    assert.equal((await orderDetail(control, b.id)).order.booking.startsAt, instant('12:00'));
    assert.equal((await orderDetail(control, c.id)).order.version, c.version);

    b = await act(oficina, b, 'remove-dependency', { predecessorId: a.id });
    assert.deepEqual((await orderDetail(oficina, b.id)).order.predecessors, []);
    assert.equal((await act(oficina, b, 'remove-dependency', { predecessorId: a.id }, 409)).code, 'DEPENDENCY_NOT_FOUND');
    b = await act(oficina, b, 'schedule', window(lathe.id, '11:30', '13:00'));
    assert.equal((await act(oficina, b, 'add-dependency', { predecessorId: a.id }, 409)).code, 'DEPENDENCY_TIME_CONFLICT');

    const { receipt, loser } = await race(appRole, [
      (service) => service.act(oficina.id, north.id, d.id, 'add-dependency', actionBody(d, { predecessorId: e.id })),
      (service) => service.act(oficina.id, north.id, e.id, 'add-dependency', actionBody(e, { predecessorId: d.id })),
    ], 'DEPENDENCY_CYCLE');
    const lost = [d, e][loser];
    assert.equal((await orderDetail(oficina, receipt.id)).order.predecessors.length, 1);
    assert.equal((await orderDetail(oficina, lost.id)).order.version, lost.version);
    assert.deepEqual((await orderDetail(oficina, lost.id)).order.predecessors, []);

    const cancelled = await act(control, c, 'cancel', { reason: 'Se canceló el cierre.' });
    assert.equal((await act(oficina, a, 'add-dependency', { predecessorId: cancelled.id }, 409)).code, 'PREDECESSOR_CANCELLED');
  });

  await context.test('la reserva preventiva conserva su activo y no se edita en ejecución', async () => {
    const prevention = await post(oficina, maintenance + '/assets/' + press.id + '/plans', {
      title: 'Inspección programada de prensa',
      instructions: 'Comprobar los soportes.',
      intervalDays: 30,
      priority: 'MEDIA',
      firstDueDate: '2000-01-01',
    });
    const occurrence = await post(oficina, maintenance + '/plans/' + prevention.id + '/generate', { dueDate: '2000-01-01' });
    const generated = await plan('Inspección programada de prensa', { id: occurrence.orderId, version: 1 });
    assert.equal((await orderDetail(oficina, generated.id)).order.requiredAssetId, press.id);
    assert.equal((await act(oficina, generated, 'schedule', window(lathe.id, '16:00', '17:00'), 409)).code, 'ASSET_MISMATCH');
    const assigned = await act(oficina, generated, 'assign', { assigneeId: operario.id });
    const scheduled = await act(oficina, assigned, 'schedule', window(press.id, '16:00', '17:00'));
    const started = await act(operario, scheduled, 'start');
    assert.equal(started.status, 'EN_EJECUCION');
    assert.equal((await orderDetail(oficina, started.id)).order.canEdit, false);
    const blocked = await act(oficina, started, 'schedule', window(press.id, '17:00', '18:00'), 409);
    assert.equal(blocked.code, 'INVALID_STATE');
    assert.equal((await orderDetail(oficina, started.id)).order.booking.startsAt, instant('16:00'));
  });
});
