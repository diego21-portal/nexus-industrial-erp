import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { seedDemo } from './demo-data.mjs';
import { browser, identityDatabase, localOrigin, login, startApi } from './identity-fixture.mjs';

const minute = 60_000;
const day = 86_400_000;
const dayString = (instant) => new Date(instant).toISOString().slice(0, 10);

test('bandeja e indicadores de operaciones con PostgreSQL real', { timeout: 120_000 }, async (context) => {
  const { migration, appRole } = identityDatabase(context);
  const password = randomBytes(24).toString('base64url');
  const { north, south, users, material, warehouse } = await seedDemo('qa10-' + randomBytes(4).toString('hex'), password);
  const organizationId = north.id;
  const org = '/api/organizations/' + north.id;
  const foreign = '/api/organizations/' + south.id;
  const operations = org + '/operations';
  const inbox = operations + '/inbox';
  const orders = org + '/work-orders';
  const now = Date.now();
  const today = dayString(now);
  const range = { from: dayString(now - day), to: dayString(now + 2 * day) };

  process.env.AUTH_ALLOW_INSECURE_LOCAL_HTTP = 'true';
  let closeFirst;
  const base = await startApi({ after: (close) => { closeFirst = close; } }, localOrigin);
  context.after(async () => {
    if (closeFirst) await closeFirst();
  });
  const session = async (endpoint, user) => {
    const client = browser(endpoint);
    await login(client, { email: user.email, password });
    return client;
  };
  const clients = [];
  for (const key of ['admin', 'oficina', 'control', 'operario', 'suplente', 'sur']) {
    clients.push(await session(base, users[key]));
  }
  const [owner, planner, supervisor, worker, substitute, outsider] = clients;

  async function call(client, method, path, body, expected) {
    const response = await client.request(path, { method, body });
    assert.equal(response.status, expected, method + ' ' + path + ' · ' + JSON.stringify(response.body));
    if (path.includes('/operations/')) {
      assert.equal(response.cache, 'no-store');
      if (expected >= 400) assert.match(response.body.correlationId, /^[a-f0-9-]{36}$/i);
    }
    return response.body;
  }
  const post = (client, path, body, expected = 201) => call(client, 'POST', path, body, expected);
  const put = (client, path, body, expected = 200) => call(client, 'PUT', path, body, expected);
  const get = (client, path, expected = 200) => call(client, 'GET', path, undefined, expected);
  const act = (client, order, action, data = {}, key = randomUUID()) => post(client, orders + '/' + order.id + '/' + action, {
    expectedVersion: order.version, requestId: key, ...data,
  });
  const metricPath = (query = range, path = operations) => path + '/metrics?' + new URLSearchParams(query);
  const readPath = (id) => inbox + '/' + id + '/read';
  const addAsset = (code, name) => post(planner, org + '/maintenance/assets', { code, name, location: 'Nave A' });

  async function assign(title, lines, generated) {
    const created = generated ?? await post(planner, orders, {
      title, requester: 'Control de planta', priority: 'MEDIA', requestId: randomUUID(),
    });
    const evaluated = await act(planner, created, 'evaluate', { scope: 'Inspección de ajuste', materialNeeds: 'Consumo de prueba' });
    const approved = await act(supervisor, evaluated, 'approve');
    const planned = await act(planner, approved, 'plan', { plannedStart: today, plannedEnd: today, lines });
    return act(planner, planned, 'assign', { assigneeId: users.operario.id });
  }

  const line = (item, quantity) => ({ materialId: item.id, warehouseId: warehouse.id, quantity });
  const receive = (item, quantity, kind = 'IN') => post(owner, org + '/inventory/movements', {
    ...line(item, quantity), requestId: randomUUID(), kind, reason: 'Datos sintéticos de conciliación',
  });
  const slot = (asset, start, end) => ({
    assetId: asset.id,
    startsAt: new Date(now + start * minute).toISOString(),
    endsAt: new Date(now + end * minute).toISOString(),
  });

  async function close(order, quantity) {
    const reserved = await act(planner, order, 'reserve');
    const started = await act(worker, reserved, 'start');
    const detail = await get(worker, orders + '/' + order.id);
    const reservationId = detail.lines[0].reservations[0].id;
    const consumed = await act(worker, started, 'consume', { reservationId, quantity });
    const submitted = await act(worker, consumed, 'submit', { result: 'Intervención terminada.' });
    return act(supervisor, submitted, 'close', { conformity: 'Trabajo conforme.' });
  }

  const press = await addAsset('PRENSA-OPS', 'Prensa de ensayo');
  const pump = await addAsset('BOMBA-OPS', 'Bomba de ensayo');
  const grease = await post(owner, org + '/inventory/materials', {
    sku: 'GRASA-OPS', name: 'Grasa sintética', unit: 'kg', isDivisible: true,
  });
  await receive(material, '10');
  await receive(grease, '1.000');
  await receive(material, '1', 'OUT');
  let onTime = await assign('Ajuste de prensa', [line(material, '2')]);
  let readReceipt;

  await context.test('avisos históricos, ámbitos vigentes y lectura idempotente', async () => {
    const initial = await get(worker, inbox);
    assert.equal(initial.notices.length, 1);
    assert.equal(initial.notices[0].action, 'assign');
    assert.equal(initial.notices[0].readAt, null);
    const reservedWindow = slot(press, -20, 20);
    const requestId = randomUUID();
    const first = await act(planner, onTime, 'schedule', reservedWindow, requestId);
    const replay = await act(planner, onTime, 'schedule', reservedWindow, requestId);
    assert.deepEqual(replay, first);
    const released = await act(planner, first, 'unschedule');
    onTime = await act(planner, released, 'schedule', reservedWindow);
    const result = await get(worker, inbox);
    const events = await migration.workOrderEvent.findMany({
      where: { organizationId, orderId: onTime.id, action: { in: ['assign', 'schedule', 'unschedule'] } },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    });
    assert.deepEqual(result, {
      page: 1, hasMore: false,
      notices: events.map((row) => ({
        eventId: row.id, orderId: onTime.id, title: 'Ajuste de prensa', action: row.action,
        occurredAt: row.createdAt.toISOString(), readAt: null,
      })),
    });
    assert.equal(events.length, 4);
    assert(events.every(({ assigneeId }) => assigneeId === users.operario.id));
    const schedule = events.find(({ action }) => action === 'schedule');
    assert.deepEqual(await get(substitute, inbox), { page: 1, hasMore: false, notices: [] });
    await get(outsider, inbox, 404);
    await get(planner, inbox, 403);
    await get(worker, inbox + '?page=0', 400);
    await get(worker, inbox + '?userId=' + users.suplente.id, 400);
    await put(substitute, readPath(schedule.id), {}, 404);
    await put(worker, readPath(schedule.id), { userId: users.suplente.id }, 400);
    assert.equal((await worker.request(readPath(schedule.id), { method: 'PUT', body: {}, csrf: false })).status, 403);

    const receipts = await Promise.all([put(worker, readPath(schedule.id), {}), put(worker, readPath(schedule.id), {})]);
    assert.deepEqual(receipts[0], receipts[1]);
    readReceipt = receipts[0];
    assert.equal(readReceipt.eventId, schedule.id);
    assert.equal(await migration.workOrderNoticeRead.count({ where: { organizationId } }), 1);
    const persisted = await migration.workOrderNoticeRead.findFirstOrThrow({ where: { organizationId } });
    assert.equal(persisted.readAt.toISOString(), readReceipt.readAt);
    assert.equal((await get(worker, inbox)).notices.find(({ eventId }) => eventId === schedule.id).readAt, readReceipt.readAt);
    await assert.rejects(appRole.workOrderNoticeRead.updateMany({ where: { organizationId }, data: { readAt: new Date() } }));
    await assert.rejects(appRole.workOrderNoticeRead.deleteMany({ where: { organizationId } }));
    await assert.rejects(appRole.auditEvent.deleteMany({ where: { organizationId } }));
  });

  await context.test('cierres programados y Kardex conciliados por equipo, material y unidad', async () => {
    const later = await assign('Lubricación de prensa', [line(grease, '0.375')]);
    const late = await act(planner, later, 'schedule', slot(press, -120, -60));
    assert.deepEqual((await get(owner, metricPath())).completion.assets, [], 'las OT abiertas no son cierres programados');
    const [completedInTime, completedLate] = [await close(onTime, '2'), await close(late, '0.375')];
    assert.equal(completedInTime.status, 'CERRADA');
    assert.equal(completedLate.status, 'CERRADA');
    const maintenance = org + '/maintenance';
    const plan = await post(planner, maintenance + '/assets/' + pump.id + '/plans', {
      title: 'Inspección de bomba', instructions: 'Verificar rodamiento.', priority: 'ALTA',
      intervalDays: 7, firstDueDate: today,
    });
    const occurrence = await post(planner, maintenance + '/plans/' + plan.id + '/generate', { dueDate: today });
    const preventive = await assign('Inspección de bomba', [line(material, '1')],
      await get(planner, orders + '/' + occurrence.orderId));
    await close(preventive, '1');

    const result = await get(owner, metricPath());
    assert.deepEqual(result.completion, {
      page: 1, hasMore: false, assets: [{ assetId: press.id, assetCode: press.code, assetName: press.name, closed: 2, onTime: 1 }],
    });
    assert.deepEqual(result.consumption, {
      page: 1, hasMore: false, items: [
        { assetId: pump.id, assetCode: pump.code, assetName: pump.name, materialId: material.id, sku: material.sku, unit: 'unidad', quantity: '1.000' },
        { assetId: press.id, assetCode: press.code, assetName: press.name, materialId: grease.id, sku: grease.sku, unit: 'kg', quantity: '0.375' },
        { assetId: press.id, assetCode: press.code, assetName: press.name, materialId: material.id, sku: material.sku, unit: 'unidad', quantity: '2.000' },
      ],
    });
    assert.deepEqual({ from: result.from, to: result.to }, range);

    const limited = await get(supervisor, metricPath());
    assert.deepEqual(limited.completion, result.completion);
    assert.equal(limited.consumption, null);
    assert.equal((await get(owner, metricPath({ ...range, consumptionPage: '2' }))).consumption.items.length, 0);
    assert.equal((await get(owner, metricPath({ ...range, page: '2' }))).completion.assets.length, 0);
    const exclusive = await get(owner, metricPath({ from: range.from, to: today }));
    assert.deepEqual(exclusive.completion.assets, []);
    assert.deepEqual(exclusive.consumption.items, []);
    assert.deepEqual((await get(outsider, metricPath(range, foreign + '/operations'))).completion.assets, []);
    await get(outsider, metricPath(), 404);
    await get(worker, metricPath(), 403);
    await get(owner, metricPath({ ...range, to: range.from }), 400);
    await get(owner, metricPath({ from: '2032-01-01', to: '2032-04-01' }), 400);
    await get(owner, metricPath({ from: '2031-02-29', to: '2031-03-01' }), 400);
    await get(owner, metricPath({ ...range, materialId: material.id }), 400);
  });

  await context.test('reinicio de la API y revocación mantienen la bandeja consistente', async () => {
    const changing = await assign('Inspección para reasignar', []);
    const oldNotice = (await get(worker, inbox)).notices.find(({ orderId }) => orderId === changing.id);
    const close = closeFirst;
    closeFirst = undefined;
    await close();
    const restarted = await startApi(context, localOrigin);
    const nextWorker = await session(restarted, users.operario);
    const nextOwner = await session(restarted, users.admin);
    const nextSupervisor = await session(restarted, users.control);
    const nextSubstitute = await session(restarted, users.suplente);
    assert.deepEqual(await put(nextWorker, readPath(readReceipt.eventId), {}), readReceipt);
    const readAfterRestart = (await get(nextWorker, inbox)).notices.find(({ eventId }) => eventId === readReceipt.eventId);
    assert.equal(readAfterRestart.readAt, readReceipt.readAt);
    await call(nextOwner, 'DELETE', org + '/members/' + users.operario.id, undefined, 204);
    await get(nextWorker, inbox, 404);
    await put(nextWorker, readPath(oldNotice.eventId), {}, 404);
    await act(nextSupervisor, changing, 'reassign', { assigneeId: users.suplente.id });
    const transferred = (await get(nextSubstitute, inbox)).notices;
    assert.equal(transferred.length, 1);
    assert.equal(transferred[0].action, 'reassign');
    assert.equal(transferred[0].orderId, changing.id);
    assert.notEqual(transferred[0].eventId, oldNotice.eventId);
    await put(nextSubstitute, readPath(oldNotice.eventId), {}, 404);
  });
});
