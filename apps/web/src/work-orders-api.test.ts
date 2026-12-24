import assert from 'node:assert/strict';
import { test } from 'node:test';
import { IdentityRequestError } from './api-client.ts';
import { createIdentityApi } from './identity-api.ts';
import { attachedPdf, createWorkOrdersApi, type Intent } from './work-orders-api.ts';
import { decimalInput } from './decimal.ts';
import { amount, workError } from './work-order-labels.ts';

test('el cliente de OT acota ruta y filtros, conserva versión, cuerpo y clave tras perder la respuesta', async () => {
  const calls: RequestInit[] = [];
  const intent: Intent = {
    requestId: crypto.randomUUID(), target: { id: 'ot-1', version: 7 },
    input: { action: 'consume', quantity: '6.000', reservationId: 'r1' },
  };
  const api = createWorkOrdersApi(async (url, options) => {
    assert.equal(url, '/api/organizations/Taller%20A/work-orders/ot-1/consume');
    assert.equal(options?.method, 'POST');
    assert.equal(new Headers(options?.headers).get('x-csrf-token'), 'prueba');
    calls.push(options);
    if (calls.length === 1) throw new TypeError('Sin conexión');
    return Response.json({ id: 'ot-1', version: 8, status: 'EN_EJECUCION', requestId: intent.requestId });
  });
  const signal = new AbortController().signal;
  const send = () => api.send('Taller A', intent, 'prueba', signal);
  await assert.rejects(send(), { status: 'network' });
  assert.equal((await send()).version, 8);
  assert.equal(calls[0].body, calls[1].body);
  assert.deepEqual(JSON.parse(String(calls[0].body)), {
    expectedVersion: 7, requestId: intent.requestId, quantity: '6.000', reservationId: 'r1',
  });
  const read = createWorkOrdersApi(async (url) => {
    assert.equal(url, '/api/organizations/A/work-orders?page=2&status=ASIGNADA&search=Prensa+%26+eje');
    return Response.json({ page: 2, hasMore: false, orders: [] });
  });
  assert.deepEqual((await read.list('A', { status: 'ASIGNADA', page: 2, search: 'Prensa & eje' }, signal)).orders, []);
});

test('rechaza detalle ajeno, estados desconocidos y respuestas de otra intención', async () => {
  const signal = new AbortController().signal;
  const detail = {
    id: 'OT-02', title: 'Trabajo', requester: 'Línea', version: 1, status: 'SOLICITADA', priority: 'ALTA',
    assigneeId: null, assigneeName: null, createdAt: new Date().toISOString(), plannedStart: null,
    plannedEnd: null, scope: null, materialNeeds: null, assigneeActive: false, lines: [], allowedActions: [],
    events: [{ version: 1, action: 'create', actorUserId: 'actor', actorName: 'Oficina',
      assigneeName: null, createdAt: new Date().toISOString(), note: null, fromStatus: null,
      toStatus: 'SOLICITADA', movements: [] }],
  };
  const api = createWorkOrdersApi(async () => Response.json(detail));
  await assert.rejects(api.getOrder('org', 'OT-01', signal), { status: 'protocol' });
  assert.equal((await api.getOrder('org', 'OT-02', signal)).title, 'Trabajo');
  detail.status = 'INVENTADA';
  await assert.rejects(api.getOrder('org', 'OT-02', signal), { status: 'protocol' });
  await assert.rejects(api.send('org', {
    requestId: crypto.randomUUID(), input: { action: 'create', title: 'A', requester: 'B', priority: 'MEDIA' },
  }, 'csrf', signal), { status: 'protocol' });
});

test('devuelve un conflicto traducido y una referencia segura, sin exponer mensajes del servidor', async () => {
  const correlationId = crypto.randomUUID();
  const api = createWorkOrdersApi(async () => Response.json({
    message: 'Detalles internos', code: 'INSUFFICIENT_STOCK', correlationId,
  }, { status: 409 }));
  await assert.rejects(api.getOrder('A', '1', new AbortController().signal), (error) => {
    assert(error instanceof IdentityRequestError);
    assert.equal(error.status, 409);
    assert.match(workError(error), /faltantes/);
    assert(workError(error).includes(correlationId));
    assert(!workError(error).includes('internos'));
    return true;
  });
});

test('ejecutar una OT no exige lectura de toda la empresa, planificar y supervisar sí', async () => {
  const read = (permissions: string[]) => createIdentityApi(async () => Response.json({
    id: 'A', name: 'Taller', role: 'MEMBER', customRole: null, permissions,
  })).getOrganization('A', new AbortController().signal);
  assert.deepEqual((await read(['WORK_ORDERS_EXECUTE'])).permissions, ['WORK_ORDERS_EXECUTE']);
  await assert.rejects(read(['WORK_ORDERS_PLAN']), { status: 'protocol' });
  await assert.rejects(read(['WORK_ORDERS_SUPERVISE']), { status: 'protocol' });
});

test('las unidades usan precisión decimal de extremo a extremo', () => {
  assert.equal(decimalInput('1,25', 3), '1.250');
  assert.equal(decimalInput('1.0001', 3), undefined);
  assert.equal(decimalInput('0', 3), undefined);
  assert.equal(amount('0.000'), '0');
  assert.equal(amount('10.000'), '10');
  assert.equal(amount('999999999999999.999'), '999999999999999,999');
});

test('el selector de planos y el PDF conservan el alcance exacto de la OT', async () => {
  const entry = { documentId: 'plano-1', revisionId: 'rev-2', code: 'MOT-001', name: 'Soporte', number: 2 };
  const api = createWorkOrdersApi(async (url, options) => {
    assert.equal(url, '/api/organizations/Empresa%20A/work-orders/ot%201/documents/options?page=2&search=MOT+%26+eje');
    assert.equal(options?.credentials, 'same-origin');
    assert.equal(options?.cache, 'no-store');
    return Response.json({ page: 2, hasMore: false, documents: [entry] });
  });
  const signal = new AbortController().signal;
  const page = await api.documentOptions('Empresa A', 'ot 1', { page: 2, search: 'MOT & eje' }, signal);
  assert.deepEqual(page.documents, [entry]);
  assert.equal(attachedPdf('A/bravo', 'ot#1', 'rev?2'), '/api/organizations/A%2Fbravo/work-orders/ot%231/documents/rev%3F2/file');

  const malformed = createWorkOrdersApi(async () => Response.json({
    page: 1, hasMore: false, documents: [{ ...entry, number: '2' }],
  }));
  await assert.rejects(malformed.documentOptions('org', 'ot-1', { page: 1, search: '' }, signal), { status: 'protocol' });
});
