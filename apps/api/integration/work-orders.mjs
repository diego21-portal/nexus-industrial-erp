import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { hashPassword } from '../dist/auth/password.js';
import { InventoryService } from '../dist/inventory/inventory.service.js';
import { WorkOrdersService } from '../dist/work-orders/work-orders.service.js';
import { browser, identityDatabase, localOrigin, login, startApi } from './identity-fixture.mjs';

function serviceWithTransaction(client, run) {
  const database = {
    getClient: () => ({
      $transaction: (operation, options) => client.$transaction((tx) => run(tx, operation), options),
    }),
  };
  return new WorkOrdersService(database, new InventoryService(database));
}

async function race(client, left, right) {
  const pending = Promise.withResolvers();
  const connections = new Set();
  const service = serviceWithTransaction(client, async (tx, operation) => {
    const [{ pid }] = await tx.$queryRaw`SELECT pg_backend_pid() AS pid`;
    connections.add(pid);
    if (connections.size === 2) pending.resolve();
    const timer = setTimeout(() => pending.reject(new Error('Faltan conexiones independientes.')), 3000);
    try {
      await pending.promise;
    } finally {
      clearTimeout(timer);
    }
    return operation(tx);
  });
  const results = await Promise.allSettled([left(service), right(service)]);
  assert.equal(connections.size, 2);
  for (const result of results) {
    if (result.status === 'rejected' && result.reason.getStatus?.() !== 409) throw result.reason;
  }
  return results;
}

function onlyWinner(results, expectedCode) {
  const wins = results.filter((entry) => entry.status === 'fulfilled');
  const losses = results.filter((entry) => entry.status === 'rejected');
  assert.equal(wins.length, 1);
  assert.equal(losses.length, 1);
  assert.equal(losses[0].reason.getResponse().code, expectedCode);
  return wins[0].value;
}

const requested = () => ({ title: 'Cambio de rodamiento', requester: 'Línea A', priority: 'ALTA', requestId: randomUUID() });
const evaluation = { scope: 'Revisar el eje', materialNeeds: 'Verificar repuestos' };
const dates = { plannedStart: '2027-01-10', plannedEnd: '2027-01-12' };
const input = (order, data = {}) => ({ requestId: randomUUID(), expectedVersion: order.version, ...data });

test('QA-06/09/10/11 · órdenes de trabajo con PostgreSQL real', { timeout: 120_000 }, async (context) => {
  const { migration, appRole } = identityDatabase(context);
  const password = randomBytes(24).toString('base64url');
  const passwordHash = await hashPassword(password);
  process.env.AUTH_ALLOW_INSECURE_LOCAL_HTTP = 'true';
  const endpoint = await startApi(context, localOrigin);
  const clients = [];
  for (const displayName of ['Owner', 'Oficina', 'Control', 'Operario', 'Suplente', 'Otra empresa', 'Depósito', 'Compras']) {
    const user = await migration.user.create({
      data: { displayName, email: randomUUID() + '@example.invalid', passwordHash },
    });
    const client = browser(endpoint);
    client.user = user;
    await login(client, { email: user.email, password });
    clients.push(client);
  }
  const [owner, planner, supervisor, operator, substitute, outsider, store, buyer] = clients;
  const call = async (client, method, path, body, expected) => {
    const response = await client.request(path, { method, body });
    assert.equal(response.status, expected, method + ' ' + path + ' · ' + JSON.stringify(response.body));
    if (path.includes('/work-orders')) {
      assert.equal(response.cache, 'no-store');
      if (expected >= 400) {
        assert(response.body.code);
        assert.match(response.body.correlationId, /^[a-f0-9-]{36}$/);
        assert(!JSON.stringify(response.body).includes(password));
      }
    }
    return response.body;
  };
  const get = (actor, path, status = 200) => call(actor, 'GET', path, undefined, status);
  const post = (actor, path, data, status = 201) => call(actor, 'POST', path, data, status);
  const put = (actor, path, data) => call(actor, 'PUT', path, data, 200);
  const root = '/api/organizations';
  const { id: organizationId } = await post(owner, root, { name: 'Taller A' });
  const other = await post(outsider, root, { name: 'Taller B' });
  const org = root + '/' + organizationId;
  const foreign = root + '/' + other.id;
  const orders = org + '/work-orders';
  const inv = org + '/inventory';
  const purchases = org + '/purchases';
  const member = (client) => org + '/members/' + client.user.id;
  const roles = new Map();
  for (const [actor, permissions] of [
    [planner, ['WORK_ORDERS_PLAN']],
    [supervisor, ['WORK_ORDERS_SUPERVISE', 'PURCHASES_APPROVE']],
    [operator, ['WORK_ORDERS_EXECUTE']],
    [substitute, ['WORK_ORDERS_EXECUTE']],
    [store, ['INVENTORY_MANAGE', 'PURCHASES_RECEIVE']],
    [buyer, ['PURCHASES_MANAGE']],
  ]) {
    await post(owner, org + '/members', { email: actor.user.email });
    const role = await post(owner, org + '/roles', { name: actor.user.displayName, permissions });
    if (actor === operator) assert.deepEqual(role.permissions, ['WORK_ORDERS_EXECUTE']);
    if (actor === planner || actor === supervisor) assert(role.permissions.includes('WORK_ORDERS_READ'));
    roles.set(actor, role);
    await put(owner, member(actor) + '/role', { roleId: role.id });
  }
  const material = { sku: 'ROD-001', name: 'Rodamiento', unit: 'unidad', isDivisible: false };
  const { id: materialId } = await post(store, inv + '/materials', material);
  const { id: warehouseId } = await post(store, inv + '/warehouses', { code: 'CENTRAL', name: 'Central' });
  const outside = await post(outsider, foreign + '/inventory/materials', material);
  const line = { materialId, warehouseId, quantity: '7' };
  const stock = { organizationId, materialId, warehouseId };
  const detail = (order) => orders + '/' + order.id;
  const act = (actor, order, action, data = {}, expected = 201) =>
    post(actor, detail(order) + '/' + action, input(order, data), expected);
  const approved = async (params = {}) => {
    const order = await post(planner, orders, { ...requested(), ...params });
    const evaluated = await act(planner, order, 'evaluate', evaluation);
    return act(supervisor, evaluated, 'approve');
  };
  const assigned = async (lines, assigneeId = operator.user.id) => {
    const planned = await act(planner, await approved(), 'plan', { ...dates, lines });
    return act(planner, planned, 'assign', { assigneeId });
  };
  async function reconcile(key, physical, reserved) {
    const [row] = await migration.$queryRaw`
      SELECT b.physical::text, b.reserved::text, (b.physical - b.reserved)::text AS available,
        (SELECT COALESCE(SUM(r.remaining), 0) FROM stock_reservations r
          WHERE (r.organization_id, r.material_id, r.warehouse_id) = (b.organization_id, b.material_id, b.warehouse_id))::text AS remaining,
        SUM(m.physical_delta)::text AS "netPhysical", SUM(m.reserved_delta)::text AS "netReserved"
      FROM stock_balances b JOIN stock_movements m USING (organization_id, material_id, warehouse_id)
      WHERE b.organization_id = ${key.organizationId}::uuid AND b.material_id = ${key.materialId}::uuid
        AND b.warehouse_id = ${key.warehouseId}::uuid
      GROUP BY b.organization_id, b.material_id, b.warehouse_id
    `;
    assert.equal(row.physical, physical.toFixed(3));
    assert.equal(row.reserved, reserved.toFixed(3));
    assert.equal(row.available, (physical - reserved).toFixed(3));
    assert.equal(row.netPhysical, row.physical);
    assert.equal(row.netReserved, row.reserved);
    assert.equal(Number(row.remaining), reserved);
  }

  await context.test('QA-09 · acceso, filtros, estructura, fechas y transiciones sin materiales', async () => {
    const request = requested();
    assert.equal((await planner.request(orders, { method: 'POST', body: request, csrf: false })).status, 403);
    await post(store, orders, request, 403);
    await post(planner, orders, { ...request, version: 1 }, 400);
    const order = await post(planner, orders, request);
    assert.equal(order.status, 'SOLICITADA');
    assert.equal(order.version, 1);
    assert.deepEqual(await post(planner, orders, request), order);
    assert.equal((await post(planner, orders, { ...request, title: 'Otra' }, 409)).code, 'REQUEST_REUSED');
    await get(outsider, detail(order), 404);
    await get(outsider, foreign + '/work-orders/' + order.id, 404);
    await get(operator, detail(order), 404);
    await get(operator, orders + '/catalog', 403);
    assert.deepEqual((await get(operator, orders)).orders, []);
    assert.equal((await get(planner, orders + '?status=SOLICITADA&search=cambio')).orders.length, 1);
    assert.deepEqual((await get(planner, orders + '?search=%25')).orders, []);
    await get(planner, orders + '?page=0', 400);
    const catalog = await get(planner, orders + '/catalog');
    assert(catalog.operators.every((row) => !('email' in row)));
    assert.deepEqual(catalog.materials.map((row) => row.id), [materialId]);
    await get(planner, org + '/members', 403);
    await get(operator, inv + '/balances', 403);
    await act(supervisor, order, 'close', { conformity: 'Intento de salto' }, 409);
    await act(planner, order, 'cancel', { reason: 'Sin permiso' }, 403);
    const evaluated = await act(planner, order, 'evaluate', evaluation);
    await act(planner, evaluated, 'approve', {}, 403);
    const ok = await act(supervisor, evaluated, 'approve');
    await act(planner, ok, 'plan', { ...dates, plannedEnd: '2027-01-09', lines: [] }, 400);
    await act(planner, ok, 'plan', { ...dates, lines: [line, line] }, 400);
    await act(planner, ok, 'plan', { ...dates, lines: [{ ...line, materialId: outside.id }] }, 404);
    await act(planner, ok, 'plan', { ...dates, lines: [{ ...line, quantity: '1.5' }] }, 400);
    const planned = await act(planner, ok, 'plan', { ...dates, lines: [] });
    await act(planner, planned, 'assign', { assigneeId: outsider.user.id }, 404);
    await act(planner, planned, 'assign', { assigneeId: planner.user.id }, 409);
    const ready = await act(planner, planned, 'assign', { assigneeId: operator.user.id });
    await act(supervisor, ready, 'reassign', { assigneeId: substitute.user.id }, 409);
    await act(planner, ready, 'reserve', {}, 409);
    await act(substitute, ready, 'start', {}, 404);
    await act(owner, ready, 'start', {}, 403);
    const started = await act(operator, ready, 'start');
    await act(supervisor, started, 'cancel', { reason: 'Iniciada' }, 409);
    const control = await act(operator, started, 'submit', { result: 'Inspección' });
    await act(supervisor, control, 'return', { reason: ' ' }, 400);
    const closed = await act(supervisor, control, 'close', { conformity: 'Conforme' });
    assert.equal(closed.status, 'CERRADA');
    await act(supervisor, closed, 'return', { reason: 'Reabrir' }, 409);
    assert.deepEqual((await get(planner, detail(order))).allowedActions, []);
    assert.deepEqual(await post(planner, orders, request), order, 'la respuesta original precede al estado actual');
  });

  await context.test('QA-11 · compra, 6 + reintento + 4, dos OT por 7, consumo 6, liberación 1 y cierre', async () => {
    const supplier = await post(buyer, purchases + '/suppliers', { code: 'ROD', name: 'Rodamientos del Norte' });
    const purchase = await post(buyer, purchases + '/orders', {
      supplierId: supplier.id, lines: [{ materialId, quantity: '10', unitPrice: '10.00' }],
    });
    const oc = purchases + '/orders/' + purchase.id;
    await put(owner, purchases + '/approval-limits/' + supervisor.user.id, { maxAmount: '100' });
    await post(buyer, oc + '/submit', {});
    await post(supervisor, oc + '/approve', {});
    const delivery = (quantity) => ({
      requestId: randomUUID(), reference: 'Remito ' + quantity, warehouseId,
      lines: [{ orderLineId: purchase.lines[0].id, quantity }],
    });
    const first = delivery('6');
    const receipt = await post(store, oc + '/receive', first);
    assert.deepEqual(await post(store, oc + '/receive', first), receipt);
    await reconcile(stock, 6, 0);
    await post(store, oc + '/receive', delivery('4'));
    assert.equal((await get(buyer, oc)).receipts.length, 2);
    await reconcile(stock, 10, 0);

    const a = await assigned([line]);
    const b = await assigned([line]);
    await act(operator, a, 'start', {}, 409);
    await act(operator, a, 'reserve', {}, 403);
    const keys = new Map([a, b].map((order) => [order.id, input(order)]));
    const reserve = (order) => (svc) => svc.act(planner.user.id, organizationId, order.id, 'reserve', keys.get(order.id));
    const winner = onlyWinner(await race(appRole, reserve(a), reserve(b)), 'INSUFFICIENT_STOCK');
    const loser = a.id === winner.id ? b : a;
    assert.deepEqual(await post(planner, detail(winner) + '/reserve', keys.get(winner.id)), winner);
    await reconcile(stock, 10, 7);
    const blocked = await get(planner, detail(loser));
    assert.equal(blocked.lines[0].shortage, '4.000');
    assert.equal(blocked.lines[0].reserved, '0.000');
    assert.equal(blocked.version, loser.version);
    const active = await act(operator, winner, 'start');
    const { lines } = await get(operator, detail(active));
    const reservationId = lines[0].reservations[0].id;
    await act(operator, active, 'consume', { reservationId, quantity: '8' }, 409);
    await act(operator, active, 'consume', { reservationId, quantity: '0.5' }, 400);
    await act(planner, loser, 'release', { reservationId, quantity: '1' }, 404);
    const consumption = input(active, { reservationId, quantity: '6' });
    const used = await act(operator, active, 'consume', consumption);
    await reconcile(stock, 4, 1);
    await act(operator, used, 'release', { reservationId, quantity: '2' }, 409);
    const free = await act(operator, used, 'release', { reservationId, quantity: '1' });
    const control = await act(operator, free, 'submit', { result: 'Se cambiaron seis rodamientos' });
    const closed = await act(supervisor, control, 'close', { conformity: 'Verificación satisfactoria' });
    assert.equal(closed.status, 'CERRADA');
    assert.deepEqual(await act(operator, active, 'consume', consumption), used, 'reintento tras el cierre');
    await act(operator, active, 'consume', { ...consumption, quantity: '5' }, 409);
    await reconcile(stock, 4, 0);
    const saved = await get(supervisor, detail(closed));
    assert.equal(saved.lines[0].consumed, '6.000');
    assert.deepEqual(saved.events.map((event) => event.version), Array.from({ length: closed.version }, (_, i) => i + 1));
    assert.deepEqual(saved.events.flatMap((event) => event.movements.map((movement) => movement.kind)),
      ['RESERVE', 'CONSUME', 'RELEASE']);
    assert.equal(saved.events.at(-1).actorUserId, supervisor.user.id);
    const history = await migration.workOrderEvent.findMany({ where: { organizationId, orderId: closed.id } });
    assert.equal(await migration.auditEvent.count({ where: {
      organizationId, workOrderEventId: { in: history.map((event) => event.id) },
    } }), closed.version);
    const ledger = await get(store, inv + '/movements');
    assert.equal(ledger.length, 5);
    assert(ledger.filter((entry) => entry.kind !== 'IN').every((entry) => entry.reason === 'OT ' + closed.id));
    assert.deepEqual((await get(outsider, foreign + '/work-orders')).orders, []);
    assert.deepEqual(await get(outsider, foreign + '/inventory/movements'), []);
    await get(outsider, foreign + '/work-orders/' + closed.id, 404);
    await act(supervisor, loser, 'cancel', { reason: 'Reprogramación' });
  });

  await context.test('QA-06/10 · simultaneidad, huella, rollback integral y cancelación única', async () => {
    const order = await assigned([{ ...line, quantity: '3' }]);
    const request = input(order);
    const reserve = (svc) => svc.act(planner.user.id, organizationId, order.id, 'reserve', request);
    const requestKey = { organizationId, actorUserId: planner.user.id, requestId: request.requestId };
    const injected = new Error('Fallo antes de confirmar');
    const broken = serviceWithTransaction(appRole, async (tx, operation) => {
      await operation(tx);
      throw injected;
    });
    const eventsBefore = await migration.auditEvent.count({ where: { organizationId } });
    await assert.rejects(reserve(broken), (error) => error === injected);
    assert.equal(await migration.workOrderEvent.count({ where: requestKey }), 0);
    assert.equal(await migration.auditEvent.count({ where: { organizationId } }), eventsBefore);
    assert.equal(await migration.stockReservation.count({ where: { organizationId, workOrderId: order.id } }), 0);
    assert.equal((await get(planner, detail(order))).version, order.version);
    await reconcile(stock, 4, 0);
    const [a, b] = await race(appRole, reserve, reserve);
    assert.equal(a.status, 'fulfilled');
    assert.deepEqual(a, b);
    assert.equal(await migration.workOrderEvent.count({ where: requestKey }), 1);
    await reconcile(stock, 4, 3);
    const reserved = a.value;
    await act(planner, reserved, 'reserve', {}, 409);
    const { lines } = await get(planner, detail(order));
    const reservationId = lines[0].reservations[0].id;
    const partlyReleased = await act(planner, reserved, 'release', { reservationId, quantity: '1' });
    await act(operator, partlyReleased, 'start', {}, 409);
    const full = await act(planner, partlyReleased, 'reserve');
    await reconcile(stock, 4, 3);
    const cancellation = input(full, { reason: 'Se suspende la intervención' });
    const cancelled = await act(supervisor, full, 'cancel', cancellation);
    assert.deepEqual(await act(supervisor, full, 'cancel', cancellation), cancelled);
    assert.equal(cancelled.status, 'CANCELADA');
    await act(planner, cancelled, 'reserve', {}, 409);
    const saved = await get(supervisor, detail(order));
    assert.equal(saved.events.at(-1).movements.length, 2);
    assert.equal(saved.lines[0].reserved, '0.000');
    await reconcile(stock, 4, 0);

    const data = requested();
    const attempts = await race(appRole,
      (svc) => svc.create(planner.user.id, organizationId, data),
      (svc) => svc.create(planner.user.id, organizationId, { ...data, title: 'Distinto destino' }));
    const created = onlyWinner(attempts, 'REQUEST_REUSED');
    await act(supervisor, created, 'cancel', { reason: 'Duplicada' });
  });

  await context.test('QA-09 · competencia de inicio y cancelación con la misma versión', async () => {
    for (let iteration = 0; iteration < 2; iteration += 1) {
      const assignedOrder = await assigned([{ ...line, quantity: '2' }]);
      const ready = await act(planner, assignedOrder, 'reserve');
      const responses = await race(appRole,
        (svc) => svc.act(supervisor.user.id, organizationId, ready.id, 'cancel', input(ready, { reason: 'Parada' })),
        (svc) => svc.act(operator.user.id, organizationId, ready.id, 'start', input(ready)));
      const result = onlyWinner(responses, 'STALE_VERSION');
      const after = await get(planner, detail(ready));
      assert.equal(after.version, ready.version + 1);
      assert.equal(after.events.length, after.version);
      assert.equal(after.status, result.status);
      assert(['CANCELADA', 'EN_EJECUCION'].includes(result.status));
      if (result.status === 'EN_EJECUCION') {
        await reconcile(stock, 4, 2);
        await act(operator, result, 'release', { reservationId: after.lines[0].reservations[0].id, quantity: '2' });
      }
      await reconcile(stock, 4, 0);
    }
  });

  await context.test('QA-06 · la segunda línea falla y revierte la primera, con unidades divisibles', async () => {
    const parts = await Promise.all(['GRASA', 'ACEITE'].map((sku) => post(store, inv + '/materials', {
      sku, name: sku, unit: 'kg', isDivisible: true,
    })));
    const [first, second] = parts.map(({ id }) => id).sort();
    const add = (id) => post(store, inv + '/movements', {
      kind: 'IN', quantity: '1.125', warehouseId, materialId: id, requestId: randomUUID(), reason: 'Ensayo',
    });
    await add(first);
    const order = await assigned([second, first].map((id) => ({ materialId: id, warehouseId, quantity: '0.125' })));
    const key = input(order);
    await act(planner, order, 'reserve', key, 409);
    await reconcile({ ...stock, materialId: first }, 1.125, 0);
    assert.equal(await migration.stockReservation.count({ where: { organizationId, workOrderId: order.id } }), 0);
    await add(second);
    const held = await act(planner, order, 'reserve', key);
    for (const id of [first, second]) await reconcile({ ...stock, materialId: id }, 1.125, 0.125);
    await act(supervisor, held, 'cancel', { reason: 'Ensayo terminado' });
    for (const id of [first, second]) await reconcile({ ...stock, materialId: id }, 1.125, 0);
    const event = await migration.workOrderEvent.findFirstOrThrow({ where: { organizationId, orderId: order.id } });
    await assert.rejects(migration.stockReservation.create({
      data: { ...stock, workOrderId: order.id, quantity: 1, remaining: 1 },
    }), { code: 'P2003' });
    await assert.rejects(migration.workOrderLine.create({
      data: { ...stock, orderId: order.id, materialId: outside.id, quantity: 1 },
    }), { code: 'P2003' });
    await assert.rejects(appRole.workOrderEvent.update({
      where: { id: event.id }, data: { note: 'Cambio prohibido' },
    }));
    await assert.rejects(appRole.workOrderEvent.delete({ where: { id: event.id } }));
    await assert.rejects(appRole.auditEvent.deleteMany({ where: { workOrderEventId: event.id } }));
  });

  await context.test('QA-02/03/09 · revocación, reasignación, devolución a ejecución y cierre', async () => {
    const order = await assigned([{ ...line, quantity: '3' }]);
    const reserved = await act(planner, order, 'reserve');
    const active = await act(operator, reserved, 'start');
    const reservationId = (await get(operator, detail(active))).lines[0].reservations[0].id;
    const usedKey = input(active, { reservationId, quantity: '1' });
    const used = await act(operator, active, 'consume', usedKey);
    const submitted = await act(operator, used, 'submit', { result: 'Control inicial' });
    const rejected = await act(supervisor, submitted, 'close', { conformity: 'Cierre anticipado' }, 409);
    assert.equal(rejected.code, 'OPEN_RESERVATIONS');
    const returned = await act(supervisor, submitted, 'return', { reason: 'Resolver remanente' });
    await call(owner, 'DELETE', member(operator), undefined, 204);
    await post(operator, detail(order) + '/consume', usedKey, 404);
    await act(operator, returned, 'consume', { reservationId, quantity: '1' }, 404);
    await get(operator, detail(order), 404);
    await reconcile(stock, 3, 2);
    const reassigned = await act(supervisor, returned, 'reassign', { assigneeId: substitute.user.id });
    assert.equal(reassigned.status, 'EN_EJECUCION');
    assert.equal(reassigned.version, returned.version + 1);
    await post(owner, org + '/members', { email: operator.user.email });
    await put(owner, member(operator) + '/role', { roleId: roles.get(operator).id });
    await get(operator, detail(order), 404);
    await post(operator, detail(order) + '/consume', usedKey, 404);
    assert(!(await get(operator, orders)).orders.some((row) => row.id === order.id));
    const followUp = await get(substitute, detail(order));
    assert.equal(followUp.lines[0].consumed, '1.000');
    assert.equal(followUp.lines[0].reserved, '2.000');
    assert.equal(followUp.events.at(-2).note, 'Resolver remanente');
    assert.equal(followUp.events.at(-1).assigneeName, substitute.user.displayName);
    const released = await act(substitute, reassigned, 'release', { reservationId, quantity: '2' });
    const result = await act(substitute, released, 'submit', { result: 'Corrección completada' });
    await act(supervisor, result, 'close', { conformity: 'Verificado' });
    await reconcile(stock, 3, 0);

    const pending = await assigned([]);
    await put(owner, member(operator) + '/role', { roleId: null });
    await act(operator, pending, 'start', {}, 403);
    const newOrder = await act(supervisor, pending, 'reassign', { assigneeId: substitute.user.id });
    assert.equal(newOrder.status, 'ASIGNADA');
    await act(substitute, newOrder, 'start');
    await put(owner, member(planner) + '/role', { roleId: null });
    await act(planner, order, 'reserve', { requestId: reserved.requestId }, 403);
  });
});
