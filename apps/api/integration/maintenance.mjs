import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { hashPassword } from '../dist/auth/password.js';
import { MaintenanceService } from '../dist/maintenance/maintenance.service.js';
import { browser, identityDatabase, localOrigin, login, startApi } from './identity-fixture.mjs';

function serviceWithTransaction(client, run) {
  return new MaintenanceService({
    getClient: () => ({
      $transaction: (operation, options) => client.$transaction((tx) => run(tx, operation), options),
    }),
  });
}

function synchronizedService(client) {
  const ready = Promise.withResolvers();
  const connections = new Set();
  const service = serviceWithTransaction(client, async (tx, operation) => {
    const [{ pid }] = await tx.$queryRaw`SELECT pg_backend_pid() AS pid`;
    connections.add(pid);
    if (connections.size === 2) ready.resolve();
    const timer = setTimeout(() => ready.reject(new Error('Faltan dos conexiones de PostgreSQL independientes.')), 3_000);
    try {
      await ready.promise;
    } finally {
      clearTimeout(timer);
    }
    return operation(tx);
  });
  return { service, connections };
}

function dateOffset(date, days) {
  const result = new Date(date + 'T00:00:00.000Z');
  result.setUTCDate(result.getUTCDate() + days);
  return result.toISOString().slice(0, 10);
}

const root = '/api/organizations';
const maintenanceAt = (organizationId) => root + '/' + organizationId + '/maintenance';
const workAt = (organizationId) => root + '/' + organizationId + '/work-orders';
const assetInput = { code: 'PRENSA-01', name: 'Prensa hidráulica', location: 'Nave A' };
const planInput = {
  title: 'Inspección de rodamientos',
  instructions: 'Medir juego axial y verificar lubricación.',
  priority: 'ALTA',
  intervalDays: 7,
};

test('mantenimiento preventivo con PostgreSQL real', { timeout: 120_000 }, async (context) => {
  const { migration, appRole } = identityDatabase(context);
  const password = randomBytes(24).toString('base64url');
  const passwordHash = await hashPassword(password);
  process.env.AUTH_ALLOW_INSECURE_LOCAL_HTTP = 'true';
  const base = await startApi(context, localOrigin);
  const accounts = [];
  for (const displayName of ['Propietario', 'Planificador', 'Mantenimiento', 'Operario', 'Empresa B']) {
    const { id, email } = await migration.user.create({
      data: { displayName, email: randomUUID() + '@example.invalid', passwordHash },
    });
    const client = browser(base);
    await login(client, { email, password });
    accounts.push({ id, email, client, displayName });
  }
  const [owner, planner, maintainer, operator, foreign] = accounts;
  const anonymous = { client: browser(base) };
  const call = async (actor, method, path, body, expected) => {
    const response = await actor.client.request(path, { method, body });
    assert.equal(response.status, expected, method + ' ' + path + ' · ' + JSON.stringify(response.body));
    if (path.includes('/maintenance')) {
      assert.equal(response.cache, 'no-store');
      if (expected >= 400) {
        assert(response.body.code);
        assert.match(response.body.correlationId, /^[a-f0-9-]{36}$/);
      }
    }
    return response.body;
  };
  const get = (actor, path, expected = 200) => call(actor, 'GET', path, undefined, expected);
  const post = (actor, path, body, expected = 201) => call(actor, 'POST', path, body, expected);
  const put = (actor, path, body, expected = 200) => call(actor, 'PUT', path, body, expected);
  const { id: organizationId } = await post(owner, root, { name: 'Taller preventivo A' });
  const { id: otherId } = await post(foreign, root, { name: 'Taller preventivo B' });
  const org = root + '/' + organizationId;
  const api = maintenanceAt(organizationId);
  const otherApi = maintenanceAt(otherId);
  const permissions = [
    [planner, ['MAINTENANCE_MANAGE', 'WORK_ORDERS_PLAN']],
    [maintainer, ['MAINTENANCE_MANAGE']],
    [operator, ['MAINTENANCE_READ', 'WORK_ORDERS_EXECUTE']],
  ];
  const roles = new Map();
  for (const [actor, grants] of permissions) {
    await post(owner, org + '/members', { email: actor.email });
    const role = await post(owner, org + '/roles', { name: actor.displayName, permissions: grants });
    assert(role.permissions.includes('MAINTENANCE_READ'));
    if (actor === operator) assert(!role.permissions.includes('WORK_ORDERS_READ'));
    await put(owner, org + '/members/' + actor.id + '/role', { roleId: role.id });
    roles.set(actor, role.id);
  }

  const asset = await post(maintainer, api + '/assets', assetInput);
  const assetPath = api + '/assets/' + asset.id;
  const foreignAsset = await post(foreign, otherApi + '/assets', assetInput);
  const { today } = await get(planner, assetPath);
  assert.match(today, /^\d{4}-\d{2}-\d{2}$/);
  const firstDueDate = dateOffset(today, -14);
  const future = dateOffset(today, 14);
  const cycle = (id, action) => api + '/plans/' + id + '/' + action;
  const makePlan = (overrides = {}) => post(maintainer, assetPath + '/plans', { ...planInput, firstDueDate, ...overrides });
  const workPath = (id) => workAt(organizationId) + '/' + id;
  const act = (actor, order, action, payload = {}) => post(actor, workPath(order.id) + '/' + action, {
    ...payload, requestId: randomUUID(), expectedVersion: order.version,
  });
  const countOrders = () => migration.workOrder.count({ where: { organizationId } });

  await context.test('activo y plan · validación, permisos propios y empresas aisladas', async () => {
    assert.deepEqual(asset, { ...assetInput, id: asset.id });
    const list = await get(operator, api + '/assets?search=prensa');
    assert.deepEqual(list, { page: 1, hasMore: false, assets: [asset] });
    assert.deepEqual((await get(operator, api + '/assets?page=2')).assets, []);
    assert.deepEqual((await get(operator, api + '/assets?search=%25')).assets, []);
    await get(operator, api + '/assets?page=0', 400);
    await get(operator, assetPath + '?page=1', 400);
    await get(anonymous, api + '/assets', 401);
    await get(foreign, assetPath, 404);
    await get(foreign, otherApi + '/assets/' + asset.id, 404);
    assert.deepEqual((await get(foreign, otherApi + '/assets')).assets, [foreignAsset]);
    assert.equal((await maintainer.client.request(api + '/assets', {
      method: 'POST', body: { ...assetInput, code: 'PRENSA-02' }, csrf: false,
    })).status, 403);
    await post(operator, api + '/assets', { ...assetInput, code: 'PRENSA-02' }, 403);
    const duplicate = await post(maintainer, api + '/assets', { ...assetInput, code: ' prensa-01 ' }, 409);
    assert.equal(duplicate.code, 'ASSET_CODE_EXISTS');
    await post(maintainer, api + '/assets', { ...assetInput, name: '  ' }, 400);
    const interrupted = new Error('Fallo de prueba antes de confirmar el activo.');
    const failing = serviceWithTransaction(appRole, async (tx, operation) => {
      await operation(tx);
      throw interrupted;
    });
    await assert.rejects(
      failing.createAsset(maintainer.id, organizationId, { ...assetInput, code: 'ACTIVO-ROLLBACK' }),
      (error) => error === interrupted,
    );
    assert.deepEqual((await get(operator, api + '/assets')).assets, [asset]);
    await post(maintainer, api + '/assets/' + foreignAsset.id + '/plans', { ...planInput, firstDueDate }, 404);
    await assert.rejects(migration.maintenancePlan.create({
      data: { ...planInput, assetId: foreignAsset.id, organizationId, nextDueDate: new Date(firstDueDate) },
    }), { code: 'P2003' }, 'la FK también impide asociar un activo de otra empresa');
    await post(operator, assetPath + '/plans', { ...planInput, firstDueDate }, 403);
    for (const invalid of [
      { intervalDays: 0 }, { intervalDays: 3651 }, { intervalDays: 7.5 }, { intervalDays: '7' },
      { priority: 'INVÁLIDA' },
      { firstDueDate: '1899-12-31' }, { firstDueDate: '2025-02-29' },
    ]) {
      await post(maintainer, assetPath + '/plans', { ...planInput, firstDueDate, ...invalid }, 400);
    }
    const upcoming = await makePlan({ firstDueDate: future, title: 'Revisión futura' });
    assert.equal(upcoming.nextDueDate, future);
    assert.equal(upcoming.active, true);
    await post(planner, cycle(upcoming.id, 'generate'), { dueDate: '2025-02-29' }, 400);
    assert.equal((await post(planner, cycle(upcoming.id, 'generate'), { dueDate: today }, 409)).code, 'STALE_DUE_DATE');
    assert.equal((await post(planner, cycle(upcoming.id, 'generate'), { dueDate: future }, 409)).code, 'NOT_DUE');
    await post(maintainer, cycle(upcoming.id, 'generate'), { dueDate: future }, 403);
    await post(foreign, otherApi + '/plans/' + upcoming.id + '/generate', { dueDate: future }, 404);
    await put(foreign, otherApi + '/plans/' + upcoming.id + '/status', { active: false }, 404);
    await put(maintainer, cycle(upcoming.id, 'status'), { active: 'false' }, 400);
    assert.equal(await countOrders(), 0);
    assert.equal(await migration.auditEvent.count({ where: { organizationId, kind: 'ASSET_CREATED' } }), 1);
    assert.equal(await migration.auditEvent.count({ where: { organizationId, kind: 'MAINTENANCE_PLAN_CREATED' } }), 1);
  });

  await context.test('vencimiento concurrente · una OT, retorno estable y avance desde la fecha programada', async () => {
    const plan = await makePlan();
    const nextDueDate = dateOffset(firstDueDate, plan.intervalDays);
    const path = cycle(plan.id, 'generate');
    const generation = { dueDate: firstDueDate };
    const interrupted = new Error('Fallo de prueba antes de confirmar el vencimiento.');
    const failing = serviceWithTransaction(appRole, async (tx, operation) => {
      await operation(tx);
      throw interrupted;
    });
    await assert.rejects(failing.generate(planner.id, organizationId, plan.id, generation), (error) => error === interrupted);
    const unchanged = await migration.maintenancePlan.findUniqueOrThrow({ where: { id: plan.id } });
    assert.equal(unchanged.nextDueDate.toISOString().slice(0, 10), firstDueDate);
    assert.equal(await countOrders(), 0);
    assert.equal(await migration.auditEvent.count({ where: { organizationId, kind: 'WORK_ORDER_CREATE' } }), 0);
    const { service, connections } = synchronizedService(appRole);
    const concurrent = [planner, owner].map((actor) => service.generate(actor.id, organizationId, plan.id, generation));
    const results = await Promise.all(concurrent);
    assert.equal(connections.size, 2);
    assert.deepEqual(results.map(({ generated }) => generated).sort(), [false, true]);
    const winner = results.find((item) => item.generated);
    assert.equal(results[0].orderId, results[1].orderId);
    assert.equal(winner.dueDate, firstDueDate);
    assert.equal(await countOrders(), 1);
    const order = await migration.workOrder.findFirstOrThrow({ where: { organizationId, id: winner.orderId } });
    assert.equal(order.status, 'SOLICITADA');
    assert.equal(order.version, 1);
    assert.equal(order.maintenancePlanId, plan.id);
    assert.equal(order.maintenanceDueDate.toISOString().slice(0, 10), firstDueDate);
    const persistedOrder = {
      title: plan.title, requester: 'Taller', priority: plan.priority,
      maintenancePlanId: plan.id, maintenanceDueDate: new Date(firstDueDate),
    };
    await assert.rejects(migration.workOrder.create({
      data: { ...persistedOrder, organizationId, createdByUserId: owner.id },
    }), { code: 'P2002' }, 'la clave única impide una segunda OT para el vencimiento');
    await assert.rejects(migration.workOrder.create({
      data: { ...persistedOrder, organizationId: otherId, createdByUserId: foreign.id },
    }), { code: 'P2003' }, 'la FK impide vincular una OT con un plan de otra empresa');
    assert.equal((await get(planner, assetPath)).plans.items.find(({ id }) => id === plan.id).nextDueDate, nextDueDate);

    const statusPath = cycle(plan.id, 'status');
    await put(operator, statusPath, { active: false }, 403);
    const paused = await put(maintainer, statusPath, { active: false });
    assert.equal(paused.active, false);
    assert.equal(paused.nextDueDate, nextDueDate);
    assert.deepEqual(await put(maintainer, statusPath, { active: false }), paused);
    assert.deepEqual(await post(planner, path, generation), { ...winner, generated: false });
    await post(maintainer, path, generation, 403);
    assert.equal((await post(planner, path, { dueDate: nextDueDate }, 409)).code, 'PLAN_PAUSED');
    assert.equal((await post(planner, path, { dueDate: dateOffset(firstDueDate, -1) }, 409)).code, 'PLAN_PAUSED');
    assert.equal(await countOrders(), 1);
    assert.equal((await put(maintainer, statusPath, { active: true })).active, true);
    const second = await post(planner, path, { dueDate: nextDueDate });
    assert.equal(second.generated, true);
    assert.notEqual(second.orderId, winner.orderId);
    assert.deepEqual(await post(planner, path, generation), { ...winner, generated: false });
    assert.equal(await countOrders(), 2);
    assert.equal(await migration.auditEvent.count({ where: { organizationId, kind: 'MAINTENANCE_PLAN_PAUSED' } }), 1);
    assert.equal(await migration.auditEvent.count({ where: { organizationId, kind: 'MAINTENANCE_PLAN_RESUMED' } }), 1);
    assert.equal((await get(planner, assetPath)).plans.items.find(({ id }) => id === plan.id).nextDueDate, today);
  });

  await context.test('OT preventiva · flujo y auditoría existentes con historial filtrado por asignación', async () => {
    const { history, plans } = await get(planner, assetPath);
    const plan = plans.items.find(({ title }) => title === planInput.title);
    assert.equal(history.items.length, 2);
    const entry = history.items.find((item) => item.dueDate === firstDueDate);
    assert.equal(entry.status, 'SOLICITADA');
    assert.equal(entry.completedAt, null);
    assert.equal(entry.conformity, null);
    assert.equal((await get(maintainer, assetPath)).history, null);
    assert.deepEqual((await get(operator, assetPath)).history.items, []);
    assert.deepEqual((await get(foreign, otherApi + '/assets/' + foreignAsset.id)).history.items, []);
    const order = await get(planner, workPath(entry.orderId));
    const evaluated = await act(planner, order, 'evaluate', {
      scope: 'Revisar rodamientos y verificar juego axial.', materialNeeds: 'Inspección sin recambio.',
    });
    const approved = await act(owner, evaluated, 'approve');
    const planned = await act(planner, approved, 'plan', { plannedStart: today, plannedEnd: today, lines: [] });
    const assigned = await act(planner, planned, 'assign', { assigneeId: operator.id });
    assert.deepEqual((await get(operator, assetPath)).history.items.map(({ orderId }) => orderId), [assigned.id]);
    const started = await act(operator, assigned, 'start');
    const inspected = await act(operator, started, 'submit', { result: 'Juego axial y estado del lubricante dentro de tolerancia.' });
    const closed = await act(owner, inspected, 'close', { conformity: 'Verificación aprobada.' });
    assert.equal(closed.status, 'CERRADA');
    assert.equal(closed.version, 8);
    const detail = await get(planner, workPath(closed.id));
    const events = detail.events;
    assert.deepEqual(events.map(({ version }) => version), [1, 2, 3, 4, 5, 6, 7, 8]);
    const latest = events.at(-1);
    assert.equal(latest.note, 'Verificación aprobada.');
    const visible = (await get(planner, assetPath + '?planPage=1&historyPage=1')).history.items;
    const followup = visible.find(({ orderId }) => orderId === closed.id);
    assert.deepEqual(followup, {
      orderId: closed.id, title: detail.title, status: 'CERRADA', dueDate: firstDueDate,
      completedAt: latest.createdAt, conformity: latest.note,
    });
    assert.deepEqual((await get(operator, assetPath)).history.items, [followup]);
    assert.deepEqual((await get(planner, assetPath + '?planPage=1&historyPage=2')).history.items, []);
    await get(foreign, workAt(otherId) + '/' + closed.id, 404);
    await get(foreign, assetPath, 404);
    assert.deepEqual(detail.maintenance, {
      planId: plan.id, planTitle: planInput.title, instructions: planInput.instructions,
      assetId: asset.id, assetCode: asset.code, assetName: asset.name, dueDate: firstDueDate,
    });
    const workEvents = await migration.workOrderEvent.findMany({ where: { organizationId, orderId: closed.id } });
    assert.equal(workEvents.length, 8);
    const audits = await migration.auditEvent.findMany({
      where: { organizationId, workOrderEventId: { in: workEvents.map(({ id }) => id) } },
    });
    assert.equal(audits.length, 8);
    const creation = audits.filter(({ kind }) => kind === 'WORK_ORDER_CREATE');
    assert.equal(creation.length, 1);
    assert.equal(creation[0].assetId, asset.id);
    assert.equal(creation[0].maintenancePlanId, plan.id);
    assert.equal(audits.filter(({ kind }) => kind === 'WORK_ORDER_CLOSE').length, 1);

    const cookie = planner.client.cookie;
    await put(owner, org + '/roles/' + roles.get(planner), { name: planner.displayName, permissions: ['WORK_ORDERS_PLAN'] });
    await post(planner, cycle(plan.id, 'generate'), { dueDate: firstDueDate }, 403);
    assert.equal(planner.client.cookie, cookie);
    assert.equal((await get(planner, workPath(closed.id))).status, 'CERRADA');

    const manual = await post(planner, workAt(organizationId), {
      title: 'Inspección a demanda', requester: 'Taller', priority: 'MEDIA', requestId: randomUUID(),
    });
    assert.equal((await get(planner, workPath(manual.id))).maintenance, null);
    assert.equal((await get(owner, assetPath)).history.items.length, 2);
  });
});
