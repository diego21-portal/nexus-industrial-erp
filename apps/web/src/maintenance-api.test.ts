import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createMaintenanceApi } from './maintenance-api.ts';

const signal = new AbortController().signal;

test('reintenta el mismo vencimiento con CSRF y rechaza un recibo con otra fecha', async () => {
  const dueDate = '2026-12-20';
  const bodies: unknown[] = [];
  const api = createMaintenanceApi(async (url, options) => {
    assert.equal(url, '/api/organizations/Taller%20Norte/maintenance/plans/plan%2F1/generate');
    assert.equal(options?.method, 'POST');
    assert.equal(new Headers(options?.headers).get('x-csrf-token'), 'csrf-prueba');
    bodies.push(JSON.parse(String(options?.body)));
    if (bodies.length === 1) throw new TypeError('Respuesta perdida');
    return Response.json({
      orderId: 'ot-1', dueDate: bodies.length === 2 ? dueDate : '2026-12-21', generated: false,
    }, { status: 201 });
  });
  const generate = () => api.generate('Taller Norte', 'plan/1', dueDate, 'csrf-prueba', signal);
  await assert.rejects(generate(), { status: 'network' });
  assert.deepEqual(await generate(), { orderId: 'ot-1', dueDate, generated: false });
  assert.deepEqual(bodies, [{ dueDate }, { dueDate }]);
  await assert.rejects(generate(), { status: 'protocol' });
});

test('distingue historial restringido y valida activo, fecha e intervalo de cada plan', async () => {
  const detail = {
    asset: { id: 'a1', code: 'PRENSA', name: 'Prensa', location: 'Planta Norte' },
    today: '2026-12-20',
    plans: {
      page: 1, hasMore: false,
      items: [{
        id: 'p1', title: 'Cambio de rodamiento', instructions: 'Revisar las holguras.', priority: 'MEDIA',
        intervalDays: 30, nextDueDate: '2027-01-14', active: true,
      }],
    },
    history: null,
  };
  const paging = { planPage: 1, historyPage: 2 };
  const api = createMaintenanceApi(async (url) => {
    assert.equal(url, '/api/organizations/org/maintenance/assets/a1?planPage=1&historyPage=2');
    return Response.json(detail);
  });
  const load = () => api.detail('org', 'a1', paging, signal);
  assert.deepEqual(await load(), detail);
  detail.plans.items[0].intervalDays = 3651;
  await assert.rejects(load(), { status: 'protocol' });
  detail.plans.items[0].intervalDays = 30;
  detail.plans.items[0].nextDueDate = '2027-02-29';
  await assert.rejects(load(), { status: 'protocol' });
  detail.plans.items[0].nextDueDate = '2027-01-14';
  detail.asset.id = 'otra';
  await assert.rejects(load(), { status: 'protocol' });
});
