import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { hashPassword } from '../dist/auth/password.js';
import { InventoryService } from '../dist/inventory/inventory.service.js';
import { PurchasesService } from '../dist/purchases/purchases.service.js';
import { browser, identityDatabase, localOrigin, login, startApi } from './identity-fixture.mjs';

function concurrentPurchases(client, inventory) {
  const ready = Promise.withResolvers();
  const connections = new Set();
  const service = new PurchasesService({
    getClient: () => ({
      $transaction: (operation, options) => client.$transaction(async (transaction) => {
        const [{ pid }] = await transaction.$queryRaw`SELECT pg_backend_pid() AS pid`;
        connections.add(pid);
        if (connections.size === 2) ready.resolve();
        const timeout = setTimeout(() => ready.reject(new Error('Se requieren dos conexiones independientes.')), 3_000);
        try {
          await ready.promise;
        } finally {
          clearTimeout(timeout);
        }
        return operation(transaction);
      }, options),
    }),
  }, inventory);
  return { service, connections };
}

test('compras y recepción con PostgreSQL real', { timeout: 120_000 }, async (context) => {
  const { migration, appRole } = identityDatabase(context);
  const password = randomBytes(24).toString('base64url');
  const passwordHash = await hashPassword(password);
  const namespace = randomUUID();
  const users = await Promise.all(['Owner', 'Buyer', 'Approver', 'Receiver', 'External'].map((displayName) =>
    migration.user.create({
      data: { displayName, email: displayName.toLowerCase() + '-' + namespace + '@example.invalid', passwordHash },
    }),
  ));
  const [, buyerUser, approverUser, receiverUser] = users;
  process.env.AUTH_ALLOW_INSECURE_LOCAL_HTTP = 'true';
  const base = await startApi(context, localOrigin);
  const clients = users.map(() => browser(base));
  const [owner, buyer, approver, receiver, foreign] = clients;
  for (const [index, client] of clients.entries()) {
    await login(client, { email: users[index].email, password });
  }
  const request = async (client, method, path, body, expected) => {
    const response = await client.request(path, { method, body });
    assert.equal(response.status, expected, `${method} ${path} [${response.body?.message ?? ''}]`);
    return response.body;
  };
  const post = (client, path, body, expected = 201) => request(client, 'POST', path, body, expected);
  const put = (client, path, body, expected = 200) => request(client, 'PUT', path, body, expected);
  const get = (client, path, expected = 200) => request(client, 'GET', path, undefined, expected);
  const organizations = '/api/organizations';
  const org = await post(owner, organizations, { name: 'Compras Norte' });
  const otherOrg = await post(foreign, organizations, { name: 'Compras Sur' });
  const orgPath = organizations + '/' + org.id;
  const otherPath = organizations + '/' + otherOrg.id;
  const purchases = orgPath + '/purchases';
  const suppliers = purchases + '/suppliers';
  const orders = purchases + '/orders';
  const inventoryPath = orgPath + '/inventory';
  const limit = (user) => purchases + '/approval-limits/' + user.id;
  const orderAction = (client, order, action, body = {}, expected = 201) =>
    post(client, orders + '/' + order.id + '/' + action, body, expected);

  for (const [user, permissions] of [
    [buyerUser, ['PURCHASES_MANAGE', 'PURCHASES_APPROVE']],
    [approverUser, ['PURCHASES_APPROVE']],
    [receiverUser, ['PURCHASES_RECEIVE']],
  ]) {
    await post(owner, orgPath + '/members', { email: user.email });
    const role = await post(owner, orgPath + '/roles', { name: user.displayName, permissions });
    assert(role.permissions.includes('PURCHASES_READ'));
    await put(owner, orgPath + '/members/' + user.id + '/role', { roleId: role.id });
  }
  const bearingInput = { sku: 'ROD', name: 'Rodamiento', unit: 'unidad', isDivisible: false };
  const material = await post(owner, inventoryPath + '/materials', bearingInput);
  const fractional = await post(owner, inventoryPath + '/materials', {
    sku: 'POWDER', name: 'Polvo', unit: 'kg', isDivisible: true,
  });
  const outsideMaterial = await post(foreign, otherPath + '/inventory/materials', bearingInput);
  const warehouse = await post(owner, inventoryPath + '/warehouses', { code: 'CENTRAL', name: 'Central' });
  const outsideWarehouse = await post(foreign, otherPath + '/inventory/warehouses', { code: 'SUR', name: 'Sur' });
  const supplier = await post(buyer, suppliers, { code: ' nord ', name: 'Proveedor Norte' });
  const otherSupplier = await post(foreign, otherPath + '/purchases/suppliers', { code: 'NORD', name: 'Proveedor Sur' });
  const orderInput = { supplierId: supplier.id, lines: [{ materialId: material.id, quantity: '10', unitPrice: '1.25' }] };
  const order = await post(buyer, orders, orderInput);
  const orderLineId = order.lines[0].id;
  const delivery = {
    warehouseId: warehouse.id,
    reference: 'Comprobante A',
    requestId: randomUUID(),
    lines: [{ orderLineId, quantity: '6' }],
  };

  await context.test('QA-07 · alcance, estado y límite de aprobación', async () => {
    assert.equal(supplier.code, otherSupplier.code);
    assert.equal(order.status, 'BORRADOR');
    assert.equal(order.total, '12.50');
    const foreignOrders = otherPath + '/purchases/orders';
    const foreignOrder = await post(foreign, foreignOrders, {
      supplierId: otherSupplier.id,
      lines: [{ materialId: outsideMaterial.id, quantity: '2', unitPrice: '3.00' }],
    });
    await get(foreign, orders, 404);
    assert.deepEqual((await get(receiver, orders)).map(({ id }) => id), [order.id]);
    assert.deepEqual((await get(foreign, foreignOrders)).map(({ id }) => id), [foreignOrder.id]);
    await get(foreign, foreignOrders + '/' + order.id, 404);
    await post(foreign, foreignOrders + '/' + order.id + '/cancel', { reason: 'Otro pedido' }, 404);
    assert.equal((await get(buyer, orders + '/' + order.id)).status, 'BORRADOR');
    await get(receiver, inventoryPath + '/balances', 403);
    assert.deepEqual((await get(receiver, suppliers)).map(({ id }) => id), [supplier.id]);
    await post(buyer, suppliers, { code: ' NORD ', name: 'Duplicado' }, 409);
    const catalog = await get(receiver, purchases + '/catalog');
    assert.deepEqual(new Set(catalog.materials.map(({ id }) => id)), new Set([material.id, fractional.id]));
    assert.deepEqual(catalog.warehouses.map(({ id }) => id), [warehouse.id]);
    await post(buyer, orders, { ...orderInput, supplierId: otherSupplier.id }, 404);
    await post(buyer, orders, {
      ...orderInput, lines: [{ ...orderInput.lines[0], materialId: outsideMaterial.id }],
    }, 404);
    await post(buyer, orders, {
      ...orderInput, lines: [{ ...orderInput.lines[0], quantity: '0.5' }],
    }, 400);
    await get(approver, purchases + '/approval-limits', 403);
    await put(approver, limit(approverUser), { maxAmount: '100.00' }, 403);
    assert.deepEqual(await get(owner, purchases + '/approval-limits'), []);
    await put(owner, limit(users[4]), { maxAmount: '100.00' }, 404);
    const rounding = await post(buyer, orders, {
      supplierId: supplier.id, lines: [{ materialId: fractional.id, quantity: '0.5', unitPrice: '0.01' }],
    });
    assert.equal(rounding.total, '0.01');
    const edited = await put(buyer, orders + '/' + rounding.id, {
      supplierId: supplier.id, lines: [{ materialId: fractional.id, quantity: '1.5', unitPrice: '0.01' }],
    });
    assert.equal(edited.total, '0.02');
    await orderAction(buyer, edited, 'submit');
    const pending = await orderAction(buyer, order, 'submit');
    assert.equal(pending.status, 'PENDIENTE');
    await orderAction(receiver, order, 'receive', delivery, 409);
    await put(buyer, orders + '/' + order.id, orderInput, 409);
    await put(owner, limit(buyerUser), { maxAmount: '100.00' });
    await orderAction(buyer, order, 'approve', {}, 403);
    await orderAction(receiver, order, 'approve', {}, 403);
    await orderAction(approver, order, 'approve', {}, 403);
    await put(owner, limit(approverUser), { maxAmount: '12.49' });
    await orderAction(approver, order, 'approve', {}, 403);
    await put(owner, limit(approverUser), { maxAmount: '12.50' });
    await orderAction(approver, edited, 'reject', { reason: ' ' }, 400);
    const rejected = await orderAction(approver, edited, 'reject', { reason: 'Compra suspendida' });
    assert.equal(rejected.status, 'RECHAZADA');
    const approved = await orderAction(approver, order, 'approve');
    assert.equal(approved.status, 'APROBADA');
    assert.deepEqual(await get(owner, inventoryPath + '/balances'), []);
    await orderAction(receiver, order, 'receive', { ...delivery, warehouseId: outsideWarehouse.id }, 404);
    await orderAction(receiver, order, 'receive', {
      ...delivery, lines: [{ orderLineId: edited.lines[0].id, quantity: '1' }],
    }, 404);
  });

  await context.test('QA-07 · edición y cancelación reservadas a quien creó el borrador', async () => {
    const reason = { reason: 'Solicitud reemplazada' };
    const empty = await post(buyer, orders, { supplierId: supplier.id, lines: [] });
    await orderAction(buyer, empty, 'submit', {}, 400);
    await put(owner, orders + '/' + empty.id, orderInput, 403);
    await orderAction(receiver, empty, 'cancel', reason, 403);
    await orderAction(owner, empty, 'cancel', reason, 403);
    assert.equal((await orderAction(buyer, empty, 'cancel', reason)).status, 'CANCELADA');
    const cancelled = await get(buyer, orders + '/' + empty.id);
    assert.equal(cancelled.lines.length, 0);
    assert.deepEqual(cancelled.events.map(({ toStatus }) => toStatus).sort(), ['BORRADOR', 'CANCELADA']);
    assert.equal(cancelled.events.find(({ toStatus }) => toStatus === 'CANCELADA').reason, reason.reason);

    const draft = await post(buyer, orders, orderInput);
    await orderAction(approver, draft, 'submit', {}, 403);
    assert.equal((await orderAction(owner, draft, 'submit')).status, 'PENDIENTE');
    await orderAction(receiver, draft, 'cancel', reason, 403);
    assert.equal((await orderAction(approver, draft, 'cancel', reason)).status, 'CANCELADA');
    assert.deepEqual(await get(owner, inventoryPath + '/balances'), []);
  });

  await context.test('QA-08 · reintentos, concurrencia y rollback de recepción', async () => {
    const key = { organizationId: org.id, orderId: order.id };
    const stock = { organizationId: org.id, materialId: material.id, warehouseId: warehouse.id };
    const inventory = new InventoryService({ getClient: () => appRole });
    const failure = new Error('Fallo inducido antes de confirmar la recepción');
    const failing = new PurchasesService({
      getClient: () => ({
        $transaction: (operation, options) => appRole.$transaction(async (transaction) => {
          await operation(transaction);
          throw failure;
        }, options),
      }),
    }, inventory);
    const eventsBefore = await migration.purchaseOrderEvent.count({ where: key });
    await assert.rejects(failing.receive(receiverUser.id, org.id, order.id, delivery), (error) => error === failure);
    assert.equal(await migration.purchaseReceipt.count({ where: key }), 0);
    assert.equal(await migration.purchaseReceiptLine.count({ where: key }), 0);
    assert.equal(await migration.stockMovement.count({ where: stock }), 0);
    assert.equal(await migration.stockBalance.count({ where: stock }), 0);
    assert.equal(await migration.purchaseOrderEvent.count({ where: key }), eventsBefore);
    const rolledBackLine = await migration.purchaseOrderLine.findFirstOrThrow({ where: { ...key, id: orderLineId } });
    assert.equal(rolledBackLine.receivedQuantity.toFixed(3), '0.000');
    assert.equal((await get(receiver, orders + '/' + order.id)).status, 'APROBADA');

    const receive = (service, body) => service.receive(receiverUser.id, org.id, order.id, body);
    const retried = concurrentPurchases(appRole, inventory);
    const [first, duplicate] = await Promise.all([receive(retried.service, delivery), receive(retried.service, delivery)]);
    assert.equal(retried.connections.size, 2);
    assert.deepEqual(first, duplicate);
    assert.equal(first.orderStatus, 'PARCIAL');
    assert.equal(first.lines.length, 1);
    await orderAction(approver, order, 'cancel', { reason: 'Cancelar remanente' }, 409);
    assert.equal(await migration.purchaseReceipt.count({ where: key }), 1);
    assert.equal((await migration.stockBalance.findFirstOrThrow({ where: stock })).physical.toFixed(3), '6.000');
    await orderAction(receiver, order, 'receive', {
      ...delivery, lines: [{ orderLineId, quantity: '5' }],
    }, 409);
    await orderAction(receiver, order, 'receive', {
      ...delivery, requestId: randomUUID(), lines: [{ orderLineId, quantity: '5' }],
    }, 409);

    const competing = concurrentPurchases(appRole, inventory);
    const results = await Promise.allSettled(['Comprobante B', 'Comprobante C'].map((reference) =>
      receive(competing.service, { ...delivery, reference, requestId: randomUUID(), lines: [{ orderLineId, quantity: '4' }] }),
    ));
    assert.equal(competing.connections.size, 2);
    const wins = results.filter(({ status }) => status === 'fulfilled');
    const losses = results.filter(({ status }) => status === 'rejected');
    assert.equal(wins.length, 1);
    assert.equal(losses.length, 1);
    assert.equal(losses[0].reason.getStatus?.(), 409);
    assert.equal(wins[0].value.orderStatus, 'RECIBIDA');
    assert.deepEqual(await orderAction(receiver, order, 'receive', delivery), first);
    const current = await get(receiver, orders + '/' + order.id);
    assert.equal(current.status, 'RECIBIDA');
    assert.equal(await migration.purchaseReceipt.count({ where: key }), 2);
    assert.equal(await migration.purchaseReceiptLine.count({ where: key }), 2);
    assert.equal(await migration.purchaseOrderEvent.count({ where: key }), eventsBefore + 2);
    const ledger = await get(owner, inventoryPath + '/movements');
    assert.deepEqual(
      new Set(ledger.map(({ id }) => id)),
      new Set([first.lines[0].stockMovementId, wins[0].value.lines[0].stockMovementId]),
    );
    assert(ledger.every(({ kind }) => kind === 'IN'));
    const [balance] = await get(owner, inventoryPath + '/balances');
    assert.equal(balance.physical, '10.000');
    assert.equal(balance.reserved, '0.000');
    assert.equal(balance.available, '10.000');

    const competingWarehouse = await post(owner, inventoryPath + '/warehouses', { code: 'AUXILIAR', name: 'Auxiliar' });
    const requestId = randomUUID();
    const competingOrders = [];
    for (const reference of ['Remito norte', 'Remito sur']) {
      const draft = await post(buyer, orders, orderInput);
      await orderAction(buyer, draft, 'submit');
      await orderAction(approver, draft, 'approve');
      competingOrders.push({
        draft, body: { warehouseId: competingWarehouse.id, requestId, reference,
          lines: [{ orderLineId: draft.lines[0].id, quantity: '10' }] },
      });
    }
    const crossOrder = concurrentPurchases(appRole, inventory);
    const raced = await Promise.allSettled(competingOrders.map(({ draft, body }) =>
      crossOrder.service.receive(receiverUser.id, org.id, draft.id, body)));
    assert.equal(crossOrder.connections.size, 2);
    const winner = raced.find((result) => result.status === 'fulfilled');
    const loser = raced.find((result) => result.status === 'rejected');
    assert.ok(winner);
    assert.equal(loser?.reason.getStatus?.(), 409);
    for (const { draft, body } of competingOrders) {
      const detail = await get(owner, orders + '/' + draft.id);
      if (draft.id === winner.value.orderId) {
        assert.equal(detail.status, 'RECIBIDA');
        assert.deepEqual(await orderAction(receiver, draft, 'receive', body), winner.value);
        assert.equal(detail.receipts.length, 1);
      } else {
        assert.equal(detail.status, 'APROBADA');
        assert.equal(detail.lines[0].receivedQuantity, '0.000');
        assert.equal(detail.receipts.length, 0);
        await orderAction(receiver, draft, 'receive', body, 409);
      }
    }
    const position = { ...stock, warehouseId: competingWarehouse.id };
    assert.equal(await migration.stockMovement.count({ where: position }), 1);
    assert.equal((await migration.stockBalance.findFirstOrThrow({ where: position })).physical.toFixed(3), '10.000');

    await put(owner, orgPath + '/members/' + receiverUser.id + '/role', { roleId: null });
    await orderAction(receiver, order, 'receive', delivery, 403);
    await request(owner, 'DELETE', orgPath + '/members/' + approverUser.id, undefined, 204);
    await post(owner, orgPath + '/members', { email: approverUser.email });
    assert.equal(await migration.purchaseApprovalLimit.count({
      where: { organizationId: org.id, userId: approverUser.id },
    }), 0);
  });
});
