import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { hashPassword } from '../dist/auth/password.js';
import { Prisma } from '../dist/generated/prisma/client.js';
import { InventoryService } from '../dist/inventory/inventory.service.js';
import { browser, identityDatabase, localOrigin, login, startApi, status } from './identity-fixture.mjs';

function synchronizedTransactions(client) {
  const barrier = Promise.withResolvers();
  const connections = new Set();
  const paired = new InventoryService({
    getClient: () => ({
      $transaction: (operation, options) => client.$transaction(async (transaction) => {
        const [{ pid }] = await transaction.$queryRaw`SELECT pg_backend_pid() AS pid`;
        connections.add(pid);
        if (connections.size === 2) barrier.resolve();
        const timeout = setTimeout(() => barrier.reject(new Error('No se abrieron dos transacciones de inventario.')), 3_000);
        try {
          await barrier.promise;
        } finally {
          clearTimeout(timeout);
        }
        return operation(transaction);
      }, options),
    }),
  });
  return { paired, connections };
}

function assertQuantity(value, expected) {
  assert.equal(typeof value, 'string', 'los decimales se reciben como cadenas');
  assert(new Prisma.Decimal(value).equals(expected), `se esperaba ${expected}, se recibió ${value}`);
}

test('inventario multiempresa con PostgreSQL real', { timeout: 120_000 }, async (context) => {
  const { migration, appRole } = identityDatabase(context);
  const password = randomBytes(24).toString('base64url');
  const passwordHash = await hashPassword(password);
  const namespace = randomUUID();
  const [ownerA, ownerB, operator] = await Promise.all(['stock-a', 'stock-b', 'operator'].map((displayName) =>
    migration.user.create({
      data: { displayName, email: displayName + '-' + namespace + '@example.invalid', passwordHash },
    }),
  ));
  process.env.AUTH_ALLOW_INSECURE_LOCAL_HTTP = 'true';
  const base = await startApi(context, localOrigin);
  const a = browser(base);
  const b = browser(base);
  const member = browser(base);
  for (const [client, { email }] of [[a, ownerA], [b, ownerB], [member, operator]]) {
    await login(client, { email, password });
  }

  const post = async (client, path, body, expected) =>
    status(await client.request(path, { method: 'POST', body }), expected, 'POST ' + path);
  const put = async (client, path, body, expected) =>
    status(await client.request(path, { method: 'PUT', body }), expected, 'PUT ' + path);
  const get = async (client, path, expected = 200) =>
    status(await client.request(path), expected, 'GET ' + path);
  const root = '/api/organizations';
  const north = await post(a, root, { name: 'Depósito Norte' }, 201);
  const south = await post(b, root, { name: 'Depósito Sur' }, 201);
  const orgA = root + '/' + north.id;
  const orgB = root + '/' + south.id;
  const invA = orgA + '/inventory';
  const invB = orgB + '/inventory';
  const materialInput = { sku: ' rod-001 ', name: 'Rodamiento', unit: 'unidad', isDivisible: false };
  const warehouseInput = { code: ' central ', name: 'Central' };
  const materialA = await post(a, invA + '/materials', materialInput, 201);
  const materialB = await post(b, invB + '/materials', materialInput, 201);
  const warehouseA = await post(a, invA + '/warehouses', warehouseInput, 201);
  const warehouseB = await post(b, invB + '/warehouses', warehouseInput, 201);
  const target = { materialId: materialA.id, warehouseId: warehouseA.id };
  const entry = {
    ...target, kind: 'IN', quantity: '10', reason: 'Carga de prueba', requestId: randomUUID(),
  };
  const service = new InventoryService({ getClient: () => appRole });

  await context.test('QA-04 · catálogo, permisos y claves de organización', async () => {
    assert.equal(materialA.sku, 'ROD-001');
    assert.equal(materialB.sku, materialA.sku);
    assert.equal(warehouseA.code, 'CENTRAL');
    assert.equal(warehouseB.code, warehouseA.code);
    await post(a, invA + '/materials', { ...materialInput, sku: 'FALSO', isDivisible: 'false' }, 400);
    await post(a, invA + '/materials', { ...materialInput, sku: 'Rod-001' }, 409);
    await post(a, invA + '/warehouses', { ...warehouseInput, code: 'Central' }, 409);
    await get(browser(base), invA + '/materials', 401);
    await get(a, invB + '/materials', 404);
    assert.deepEqual((await get(b, invB + '/materials')).map(({ id }) => id), [materialB.id]);
    assert.deepEqual((await get(a, invA + '/warehouses')).map(({ id }) => id), [warehouseA.id]);
    await post(a, invA + '/movements', { ...entry, warehouseId: warehouseB.id }, 404);
    await assert.rejects(migration.stockBalance.create({
      data: { ...target, organizationId: north.id, warehouseId: warehouseB.id },
    }), { code: 'P2003' }, 'PostgreSQL debe rechazar la referencia cruzada');

    await post(a, orgA + '/members', { email: operator.email }, 201);
    await get(member, invA + '/balances', 403);
    const role = await post(a, orgA + '/roles', { name: 'Depósito', permissions: ['INVENTORY_READ'] }, 201);
    await put(a, orgA + '/members/' + operator.id + '/role', { roleId: role.id }, 200);
    assert.deepEqual(await get(member, invA + '/balances'), []);
    await post(member, invA + '/movements', entry, 403);
    const updated = await put(a, orgA + '/roles/' + role.id, {
      name: role.name, permissions: ['INVENTORY_MANAGE'],
    }, 200);
    assert.deepEqual(updated.permissions, ['INVENTORY_READ', 'INVENTORY_MANAGE']);
    await get(member, orgA + '/members', 403);
    status(await member.request(invA + '/movements', { method: 'POST', body: entry, csrf: false }), 403, 'CSRF requerido');
  });

  await context.test('QA-05 · entradas, salidas, decimales y reintentos', async () => {
    for (const quantity of [1, '0', '-1', '1.001', '1.0001', '1000000000000000']) {
      await post(member, invA + '/movements', { ...entry, quantity }, 400);
    }
    await post(member, invA + '/movements', { ...entry, reason: '  ' }, 400);
    await post(member, invA + '/movements', { ...entry, kind: 'RESERVE' }, 400);
    const recorded = await post(member, invA + '/movements', entry, 201);
    const replay = await post(member, invA + '/movements', entry, 201);
    assert.deepEqual(replay, recorded);
    assert.equal(recorded.actorUserId, operator.id);
    await post(member, invA + '/movements', { ...entry, quantity: '11' }, 409);
    const exit = { ...entry, kind: 'OUT', requestId: randomUUID() };
    await post(member, invA + '/movements', { ...exit, quantity: '11' }, 409);
    const removed = await post(member, invA + '/movements', { ...exit, quantity: '2' }, 201);
    assertQuantity(removed.physicalDelta, -2);
    await post(member, invA + '/movements', { ...entry, quantity: '2', requestId: randomUUID() }, 201);

    const powder = await post(a, invA + '/materials', {
      sku: 'powder', name: 'Polvo', unit: 'kg', isDivisible: true,
    }, 201);
    const fractional = await post(member, invA + '/movements', {
      ...entry, materialId: powder.id, quantity: '0.125', requestId: randomUUID(),
    }, 201);
    assertQuantity(fractional.physicalDelta, '0.125');
    await post(member, invA + '/movements', {
      ...entry, materialId: powder.id, quantity: '999999999999999.874', requestId: randomUUID(),
    }, 201);
    await post(member, invA + '/movements', {
      ...entry, materialId: powder.id, quantity: '0.001', requestId: randomUUID(),
    }, 409);
    const full = (await get(member, invA + '/balances')).find(({ materialId }) => materialId === powder.id);
    assertQuantity(full.physical, '999999999999999.999');
    assert.deepEqual(await get(b, invB + '/movements'), []);
    const [{ update, remove, insertPhysical, insertReserved }] = await appRole.$queryRaw`
      SELECT has_any_column_privilege(current_user, 'public.stock_movements', 'UPDATE') AS "update",
             has_table_privilege(current_user, 'public.stock_movements', 'DELETE') AS "remove",
             has_column_privilege(current_user, 'public.stock_balances', 'physical', 'INSERT') AS "insertPhysical",
             has_column_privilege(current_user, 'public.stock_balances', 'reserved', 'INSERT') AS "insertReserved"
    `;
    assert.equal(update, false);
    assert.equal(remove, false);
    assert.equal(insertPhysical, false, 'el saldo físico inicial se asigna por default');
    assert.equal(insertReserved, false, 'el saldo reservado inicial se asigna por default');
  });

  await context.test('QA-06 · una reserva ganadora; consumo y liberación conciliables', async () => {
    const verifyRace = async (stockTarget) => {
      const { paired, connections } = synchronizedTransactions(appRole);
      const requests = [randomUUID(), randomUUID()].map((requestId) => ({ ...stockTarget, quantity: '7', requestId }));
      const results = await Promise.allSettled(requests.map((input) => paired.reserve(operator.id, north.id, input)));
      assert.equal(connections.size, 2, 'transacciones ejecutadas en conexiones independientes');
      const winner = results.findIndex(({ status }) => status === 'fulfilled');
      assert.notEqual(winner, -1, JSON.stringify(results));
      assert.equal(results[1 - winner].status, 'rejected');
      assert.equal(results[1 - winner].reason.getStatus?.(), 409, String(results[1 - winner].reason));
      const reserved = results[winner].value;
      assert(reserved.reservationId);
      const replay = await service.reserve(operator.id, north.id, requests[winner]);
      assert.deepEqual(replay, reserved);
      return { reserved, reserveInput: requests[winner] };
    };
    const { reserved, reserveInput } = await verifyRace(target);
    const settlement = { reservationId: reserved.reservationId, quantity: '8', requestId: randomUUID() };
    const conflict = (error) => error.getStatus?.() === 409;
    await assert.rejects(service.consume(operator.id, north.id, settlement), conflict);
    await assert.rejects(service.release(operator.id, north.id, settlement), conflict);
    await post(a, invA + '/movements', { ...entry, kind: 'OUT', quantity: '4', requestId: randomUUID() }, 409);
    const consume = { ...settlement, quantity: '6' };
    const consumed = await service.consume(operator.id, north.id, consume);
    assert.deepEqual(await service.consume(operator.id, north.id, consume), consumed);
    const release = { ...settlement, quantity: '1', requestId: randomUUID() };
    const released = await service.release(operator.id, north.id, release);
    assert.deepEqual(await service.release(operator.id, north.id, release), released);
    assert.deepEqual(await service.reserve(operator.id, north.id, reserveInput), reserved);
    await assert.rejects(service.release(operator.id, north.id, { ...release, requestId: randomUUID() }), conflict);

    const balance = (await get(member, invA + '/balances')).find(({ materialId }) => materialId === materialA.id);
    assertQuantity(balance.physical, 4);
    assertQuantity(balance.reserved, 0);
    assertQuantity(balance.available, 4);
    const kardex = (await get(member, invA + '/movements')).filter(({ materialId }) => materialId === materialA.id);
    assert.equal(kardex.length, 6);
    for (const [delta, account] of [['physicalDelta', 'physical'], ['reservedDelta', 'reserved']]) {
      const sum = kardex.reduce((total, movement) => total.plus(movement[delta]), new Prisma.Decimal(0));
      assertQuantity(balance[account], sum);
    }
    assert.equal(kardex.filter(({ kind }) => kind === 'RESERVE').length, 1);

    const secondWarehouse = await post(a, invA + '/warehouses', { code: 'NORTE', name: 'Auxiliar' }, 201);
    const secondTarget = { ...target, warehouseId: secondWarehouse.id };
    await post(a, invA + '/movements', { ...entry, ...secondTarget, requestId: randomUUID() }, 201);
    await verifyRace(secondTarget);

    const { paired } = synchronizedTransactions(appRole);
    const sameKey = { ...entry, quantity: '1', requestId: randomUUID() };
    const duplicates = await Promise.allSettled([target, secondTarget].map((position) =>
      paired.recordMovement(operator.id, north.id, { ...sameKey, ...position }),
    ));
    const applied = duplicates.find(({ status }) => status === 'fulfilled');
    const denied = duplicates.find(({ status }) => status === 'rejected');
    assert(applied, 'una sola posición puede usar la clave de reintento');
    assert.equal(denied?.reason.getStatus?.(), 409);
    const afterCollision = (await get(member, invA + '/balances')).filter(({ materialId }) => materialId === materialA.id);
    const physicalTotal = afterCollision.reduce((total, position) => total.plus(position.physical), new Prisma.Decimal(0));
    assert(physicalTotal.equals(15), 'la transacción que pierde la clave debe revertir el saldo');

    status(await a.request(invA + '/reservations', { method: 'POST', body: reserveInput }), 404, 'reservas internas');
    await put(a, orgA + '/members/' + operator.id + '/role', { roleId: null }, 200);
    await assert.rejects(service.reserve(operator.id, north.id, reserveInput), (error) => error.getStatus?.() === 403);
  });

  await context.test('QA-05 · paginar saldos conserva el listado original y su alcance', async () => {
    const materials = await migration.material.createManyAndReturn({
      data: Array.from({ length: 26 }, (_, index) => ({
        organizationId: north.id, sku: 'PAG-' + index, name: 'Repuesto', unit: 'unidad', isDivisible: false,
      })),
    });
    for (const { id } of materials) {
      await service.recordMovement(ownerA.id, north.id, { ...entry, materialId: id, requestId: randomUUID() });
    }
    const all = await get(a, invA + '/balances');
    const first = await get(a, invA + '/balances?page=1');
    const second = await get(a, invA + '/balances?page=2');
    assert.equal(first.length, 25);
    assert(second.length > 0);
    assert.deepEqual([...first, ...second], all);
    assert.deepEqual(await get(a, invA + '/balances?page=3'), []);
    for (const invalid of ['0', '1.5', '1&page=2', '1000000']) await get(a, invA + '/balances?page=' + invalid, 400);
    await get(a, invB + '/balances?page=1', 404);
  });
});
