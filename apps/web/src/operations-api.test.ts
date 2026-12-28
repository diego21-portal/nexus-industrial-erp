import assert from 'node:assert/strict';
import test from 'node:test';
import { createOperationsApi, utcDay } from './operations-api.ts';

const now = '2028-02-10T22:57:06.000Z';
const signal = new AbortController().signal;
const notice = { eventId: 'event', orderId: 'order', title: 'Revisión de prensa', action: 'schedule', occurredAt: now, readAt: null };
const query = { from: '2028-02-01', to: '2028-03-01', page: 2, consumptionPage: 1 };
const asset = { assetId: 'prensa', assetCode: 'P01', assetName: 'Prensa' };
const completion = { page: 2, hasMore: false, assets: [{ ...asset, closed: 2, onTime: 1 }] };
const consumption = {
  page: 1, hasMore: false,
  items: [{ ...asset, materialId: 'rod', sku: 'ROD', unit: 'unidad', quantity: '12345678901234567890.125' }],
};

test('inbox reads never cross organizations, and mark-read uses CSRF and decodes the requested event', async () => {
  const requests: { url: string; init?: RequestInit }[] = [];
  const api = createOperationsApi(async (input, init) => {
    requests.push({ url: String(input), init });
    return Response.json(init?.method === 'PUT'
      ? { eventId: 'event', readAt: now }
      : { page: 1, hasMore: false, notices: [notice] });
  });
  assert.deepEqual((await api.inbox('taller/a', 1, signal)).notices, [notice]);
  assert.deepEqual(await api.markRead('taller/a', 'event', 'token', signal), { eventId: 'event', readAt: now });
  assert.equal(requests[0].url, '/api/organizations/taller%2Fa/operations/inbox?page=1');
  assert.equal(requests[0].init?.cache, 'no-store');
  assert.equal(requests[1].url, '/api/organizations/taller%2Fa/operations/inbox/event/read');
  assert.equal(new Headers(requests[1].init?.headers).get('X-CSRF-Token'), 'token');
  assert.equal(requests[1].init?.body, '{}');
  const wrongEvent = createOperationsApi(async () => Response.json({ eventId: 'different', readAt: now }));
  await assert.rejects(wrongEvent.markRead('taller/a', 'event', 'token', signal), { status: 'protocol' });
});

test('metrics decode keeps exact quantities and separate pages', async () => {
  const api = createOperationsApi(async (input) => {
    const url = new URL(String(input), 'https://example.invalid');
    assert.equal(url.pathname, '/api/organizations/org/operations/metrics');
    assert.deepEqual(Object.fromEntries(url.searchParams), {
      from: query.from, to: query.to, page: '2', consumptionPage: '1',
    });
    return Response.json({ from: query.from, to: query.to, completion, consumption });
  });
  assert.deepEqual(await api.metrics('org', query, signal), { completion, consumption });
  const scoped = createOperationsApi(async () => Response.json({ from: query.from, to: query.to, completion, consumption: null }));
  assert.equal((await scoped.metrics('org', query, signal)).consumption, null);
});

test('metrics reject wrong intervals, counts or quantities and UTC days validate the calendar', async () => {
  for (const invalid of [
    { from: query.to },
    { completion: { ...completion, assets: [{ ...asset, closed: 2, onTime: 3 }] } },
    { consumption: { ...consumption, items: [{ ...consumption.items[0], quantity: 1.125 }] } },
    { consumption: { ...consumption, page: 2 } },
  ]) {
    const api = createOperationsApi(async () => Response.json({ from: query.from, to: query.to, completion, consumption, ...invalid }));
    await assert.rejects(api.metrics('org', query, signal), { status: 'protocol' });
  }
  assert.equal(utcDay('2028-02-29'), true);
  assert.equal(utcDay('2027-02-29'), false);
  assert.equal(utcDay('2028-2-29'), false);
});
