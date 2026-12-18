import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createPurchasesApi } from './purchases-api.ts';
import { createIdentityApi, IdentityRequestError } from './identity-api.ts';

test('receiving uses the active organization, the CSRF token, and the submitted idempotency key', async () => {
  const org = 'Taller A';
  const order = 'oc-1';
  const input = {
    warehouseId: 'central',
    reference: 'REM-001',
    requestId: '5a4de20a-8a13-45f1-ac38-a18c42d439ff',
    lines: [{ orderLineId: 'line-1', quantity: '6.000' }],
  };
  const calls: { path: string; payload: unknown }[] = [];
  const api = createPurchasesApi(async (path, options) => {
    calls.push({ path: String(path), payload: JSON.parse(String(options?.body)) as unknown });
    assert.equal(options?.method, 'POST');
    assert.equal(options?.credentials, 'same-origin');
    assert.equal(new Headers(options?.headers).get('x-csrf-token'), 'csrf');
    return Response.json({
      id: 'receipt-1', actorUserId: 'worker', orderStatus: 'PARCIAL', createdAt: '2026-12-15T12:00:00Z', ...input,
    }, { status: 201 });
  });

  const first = await api.receive(org, order, input, 'csrf', new AbortController().signal);
  const replay = await api.receive(org, order, input, 'csrf', new AbortController().signal);
  assert.deepEqual(first, replay);
  const expected = { path: '/api/organizations/Taller%20A/purchases/orders/oc-1/receive', payload: input };
  assert.deepEqual(calls, [expected, expected]);
});

test('purchase actions require the corresponding read permission in the session client', async () => {
  const organization = { id: 'org', name: 'Compras', role: 'MEMBER', customRole: null };
  const allowed = ['PURCHASES_READ', 'PURCHASES_APPROVE', 'PURCHASES_RECEIVE'];
  const valid = createIdentityApi(async () => Response.json({ ...organization, permissions: allowed }));
  const invalid = createIdentityApi(async () => Response.json({ ...organization, permissions: ['PURCHASES_RECEIVE'] }));
  assert.deepEqual((await valid.getOrganization('org')).permissions, allowed);
  await assert.rejects(invalid.getOrganization('org'), { name: 'Error', status: 'protocol' } satisfies Partial<IdentityRequestError>);
});
