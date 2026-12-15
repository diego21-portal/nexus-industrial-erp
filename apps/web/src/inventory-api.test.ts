import assert from 'node:assert/strict';
import { test } from 'node:test';
import { IdentityRequestError } from './identity-api.ts';
import { createInventoryApi } from './inventory-api.ts';

test('consulta inventario únicamente en la organización seleccionada y exige decimales como cadenas', async () => {
  const balance = { materialId: 'material', warehouseId: 'warehouse', physical: '999999999999999.999', reserved: '0.000', available: '999999999999999.999' };
  const calls: string[] = [];
  let value: unknown = balance.physical;
  const client = createInventoryApi(async (input, init) => {
    const path = String(input);
    calls.push(path);
    assert.equal(init?.cache, 'no-store');
    return Response.json(path.endsWith('/balances') ? [{ ...balance, physical: value }] : []);
  });
  const { signal } = new AbortController();

  assert.deepEqual(await client.getSnapshot('org/a', signal), { materials: [], warehouses: [], balances: [balance], movements: [] });
  assert.deepEqual(calls.sort(), ['balances', 'materials', 'movements', 'warehouses'].map((part) => `/api/organizations/org%2Fa/inventory/${part}`));

  value = 1.25;
  await assert.rejects(client.getSnapshot('org/a', signal), (error) => error instanceof IdentityRequestError && error.status === 'protocol');
});

test('conserva el decimal y la clave de reintento al registrar un movimiento con CSRF', async () => {
  const input = {
    materialId: 'material', warehouseId: 'warehouse', kind: 'OUT', quantity: '0.015',
    requestId: 'b462d4ea-7dea-4fba-97d6-13d9fc729033', reason: 'Ajuste de prueba',
  } as const;
  const response = {
    id: 'movement', materialId: input.materialId, warehouseId: input.warehouseId, kind: input.kind,
    quantity: input.quantity, physicalDelta: '-0.015', reservedDelta: '0.000', reason: input.reason,
    createdAt: '2026-12-14T13:22:50.000Z',
  };
  const client = createInventoryApi(async (path, init) => {
    assert.equal(path, '/api/organizations/company/inventory/movements');
    assert.equal(init?.method, 'POST');
    assert.equal(new Headers(init?.headers).get('x-csrf-token'), 'current-csrf');
    assert.deepEqual(JSON.parse(String(init?.body)), input);
    return Response.json(response);
  });
  assert.deepEqual(await client.createMovement('company', input, 'current-csrf', new AbortController().signal), response);
});
