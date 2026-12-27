import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { actions, command, creation, orderFilters } from '../dist/work-orders/work-order-input.js';
import { allowedActions, canAct, nextStatus, visibleOrders } from '../dist/work-orders/work-order-rules.js';
import { WorkOrderStatus } from '../dist/generated/prisma/client.js';

const requestId = randomUUID();
const base = { requestId, expectedVersion: 1 };
const line = { materialId: randomUUID(), warehouseId: randomUUID(), quantity: '1.2' };
const dates = { plannedStart: '2028-02-29', plannedEnd: '2028-02-29' };
const plan = { ...base, ...dates, lines: [line] };

test('transiciones de OT · matriz completa y estados terminales', () => {
  const expected = {
    SOLICITADA: { evaluate: 'EVALUADA', cancel: 'CANCELADA' },
    EVALUADA: { approve: 'APROBADA', cancel: 'CANCELADA' },
    APROBADA: { plan: 'PLANIFICADA', cancel: 'CANCELADA' },
    PLANIFICADA: { assign: 'ASIGNADA', cancel: 'CANCELADA' },
    ASIGNADA: { reassign: 'ASIGNADA', reserve: 'ASIGNADA', release: 'ASIGNADA', start: 'EN_EJECUCION', cancel: 'CANCELADA' },
    EN_EJECUCION: { reassign: 'EN_EJECUCION', consume: 'EN_EJECUCION', release: 'EN_EJECUCION', submit: 'EN_CONTROL' },
    EN_CONTROL: { return: 'EN_EJECUCION', close: 'CERRADA' },
    CERRADA: {}, CANCELADA: {},
  };
  for (const status of ['SOLICITADA', 'EVALUADA', 'APROBADA', 'PLANIFICADA', 'ASIGNADA']) {
    expected[status]['attach-document'] = status;
  }
  for (const status of ['PLANIFICADA', 'ASIGNADA']) {
    for (const action of ['schedule', 'unschedule', 'add-dependency', 'remove-dependency']) {
      expected[status][action] = status;
    }
  }
  for (const status of Object.values(WorkOrderStatus)) {
    for (const action of actions) {
      if (expected[status][action]) assert.equal(nextStatus(status, action), expected[status][action]);
      else assert.throws(() => nextStatus(status, action), { status: 409 });
    }
  }
});

test('OT · alcance del operario, autorizaciones de cada fase y remanentes', () => {
  const operator = ['WORK_ORDERS_EXECUTE'];
  const technical = ['WORK_ORDERS_READ', 'WORK_ORDERS_PLAN'];
  const lead = ['WORK_ORDERS_READ', 'WORK_ORDERS_SUPERVISE'];
  assert.throws(() => visibleOrders([], 'a'), { status: 403 });
  assert.deepEqual(visibleOrders(operator, 'a'), { assigneeId: 'a' });
  assert.deepEqual(visibleOrders(technical, 'a'), {});
  for (const action of [...actions, 'create']) assert(!canAct([], 'a', action, 'ASIGNADA', 'a'));
  const grants = (roles, status, flags = {}) => allowedActions(roles, 'a', { status, assigneeId: 'a' },
    { complete: true, hasOpen: true, assigneeActive: true, ...flags }).sort();
  assert.deepEqual(grants(operator, 'ASIGNADA'), ['start']);
  assert.deepEqual(grants(operator, 'ASIGNADA', { complete: false }), []);
  assert.deepEqual(grants(technical, 'ASIGNADA', { complete: false }), ['release', 'reserve']);
  assert.deepEqual(grants(lead, 'ASIGNADA', { assigneeActive: false }), ['cancel', 'reassign']);
  assert.deepEqual(grants(operator, 'EN_EJECUCION'), ['consume', 'release', 'submit']);
  assert.deepEqual(grants(operator, 'EN_EJECUCION', { hasOpen: false }), ['submit']);
  assert.deepEqual(grants(lead, 'EN_CONTROL'), ['return']);
  assert.deepEqual(grants(lead, 'EN_CONTROL', { hasOpen: false }), ['close', 'return']);
  assert.equal(canAct(operator, 'a', 'start', 'ASIGNADA', 'b'), false);
  assert.equal(canAct(technical, 'a', 'release', 'EN_EJECUCION', 'a'), false);
  assert.equal(canAct(technical, 'a', 'approve', 'EVALUADA', null), false);
  assert.equal(canAct(technical, 'a', 'attach-document', 'SOLICITADA', null), false);
  assert.equal(canAct(['DOCUMENTS_READ'], 'a', 'attach-document', 'SOLICITADA', null), false);
  assert.deepEqual(grants([...technical, 'DOCUMENTS_READ'], 'SOLICITADA'), ['attach-document', 'evaluate']);
  assert.deepEqual(grants([...technical, 'DOCUMENTS_READ'], 'CERRADA'), []);
  assert.equal(canAct(technical, 'a', 'schedule', 'PLANIFICADA', null), false);
  assert.equal(canAct([...technical, 'PRODUCTION_MANAGE'], 'a', 'schedule', 'PLANIFICADA', null), true);
});

test('OT · cantidades exactas, fechas de calendario y normalización de la intención', () => {
  const second = { ...line, warehouseId: randomUUID(), quantity: '999999999999999.999' };
  const first = command('plan', { ...plan, lines: [line, second] });
  const other = command('plan', { ...plan, lines: [second, { ...line, materialId: line.materialId.toUpperCase(), quantity: '1.200' }] });
  assert.deepEqual(first, other);
  for (const invalid of ['0', '1.0000', '-1', '1e2', '1000000000000000', '1,2', ' 1', 1, null]) {
    assert.throws(() => command('consume', { ...base, reservationId: randomUUID(), quantity: invalid }), { status: 400 });
  }
  for (const input of [
    { plannedStart: '2027-02-29' }, { plannedEnd: '2028-14-30' }, { plannedEnd: '2028-02-28' },
    { lines: null }, { lines: Array(51).fill(line) }, { lines: [line, line] }, { status: 'APROBADA' },
    { requestId: 'inválido' }, { expectedVersion: 0 },
  ]) assert.throws(() => command('plan', { ...plan, ...input }), { status: 400 });
  assert.equal(command('evaluate', { ...base, scope: ' revisar ', materialNeeds: 'ninguno' }).scope, 'revisar');
  const revisionId = randomUUID();
  assert.deepEqual(command('attach-document', { ...base, revisionId: revisionId.toUpperCase() }), {
    ...base, action: 'attach-document', revisionId,
  });
  assert.throws(() => command('attach-document', { ...base, revisionId: 'ajena' }), { status: 400 });
  assert.throws(() => command('attach-document', { ...base, revisionId, documentId: revisionId }), { status: 400 });
  assert.throws(() => command('update', base), { status: 400 });
  assert.throws(() => command('cancel', { ...base, reason: ' ' }), { status: 400 });
  assert.throws(() => creation({ title: 'X', requester: 'Y', priority: 'U', requestId }), { status: 400 });
  assert.throws(() => creation({ title: 'X', requester: 'Y', priority: 'ALTA', requestId, assigneeId: 'Z' }), { status: 400 });
  assert.throws(() => orderFilters({ status: 'UNKNOWN' }), { status: 400 });
  assert.throws(() => orderFilters({ organizationId: 'Otra' }), { status: 400 });
  assert.throws(() => orderFilters({ page: '1.5' }), { status: 400 });
  assert.equal(orderFilters({ status: 'CERRADA', page: '2' }).page, 2);
});
