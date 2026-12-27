
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createProductionApi, utcFromInput } from './production-api.ts';

const order = { id: 'ot-1', title: 'Cambiar el rodamiento', status: 'PLANIFICADA', version: 4, booking: null };
const slot = {
  assetId: 'asset-1', code: 'PRENSA-01', name: 'Prensa hidráulica',
  startsAt: '2027-01-02T08:00:00.000Z', endsAt: '2027-01-02T09:00:00.000Z',
};
const signal = new AbortController().signal;

test('producción · usa UTC para los controles de fecha y rechaza instantes imposibles', () => {
  assert.equal(utcFromInput('2027-01-02T08:00'), slot.startsAt);
  assert.equal(utcFromInput('2028-02-29T17:05:31.7'), '2028-02-29T17:05:31.700Z');
  for (const value of ['2027-02-29T08:00', '2027-01-01T24:00', '2027-01-01T10:00Z', '1899-12-31T09:30']) {
    assert.equal(utcFromInput(value), null);
  }
});

test('producción · conserva el alcance de empresa y los filtros de agenda y órdenes', async () => {
  const sent: { url: string; init: RequestInit | undefined }[] = [];
  const api = createProductionApi(async (input, init) => {
    const url = String(input);
    sent.push({ url, init });
    return Response.json(url.includes('/agenda')
      ? { page: 2, hasMore: false, bookings: [{ orderId: order.id, title: order.title, status: order.status, ...slot }] }
      : { page: 1, hasMore: true, orders: [order] });
  });
  const result = await api.agenda('empresa/1',
    { page: 2, from: slot.startsAt, to: slot.endsAt, assetId: slot.assetId }, signal);
  assert.deepEqual(result.items.map((item) => item.orderId), [order.id]);
  const agenda = new URL(sent[0].url, 'http://localhost');
  assert.equal(agenda.pathname, '/api/organizations/empresa%2F1/production/agenda');
  assert.deepEqual(Object.fromEntries(agenda.searchParams), {
    page: '2', from: slot.startsAt, to: slot.endsAt, assetId: slot.assetId,
  });
  assert.equal(sent[0].init?.cache, 'no-store');

  const orders = await api.orders('empresa/1', { page: 1, search: 'revisión A' }, signal);
  assert.deepEqual(orders.items, [order]);
  assert.equal(new URL(sent[1].url, 'http://localhost').searchParams.get('search'), 'revisión A');
});

test('producción · descarta el detalle de otra orden y una franja inválida', async () => {
  const detail = { ...order, booking: slot, requiredAssetId: null, predecessors: [], canEdit: true };
  const api = createProductionApi(async () => Response.json({ order: detail }));
  assert.deepEqual(await api.order('empresa-1', order.id, signal), detail);
  await assert.rejects(api.order('empresa-1', 'ot-2', signal), { status: 'protocol' });
  const unexpected = createProductionApi(async () => Response.json({
    order: { ...detail, booking: { ...slot, startsAt: '2027-01-02T09:00:00.000Z' } },
  }));
  await assert.rejects(unexpected.order('empresa-1', order.id, signal), { status: 'protocol' });
});
