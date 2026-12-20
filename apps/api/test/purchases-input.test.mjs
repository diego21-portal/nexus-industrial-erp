import assert from 'node:assert/strict';
import { test } from 'node:test';
import { assertEmptyInput, limitInput, orderInput, reasonInput, receiptInput, supplierInput } from '../dist/purchases/purchases-input.js';

const warehouseId = '00000000-0000-4000-8000-000000000001';
const supplierId = '00000000-0000-4000-8000-000000000002';
const materialId = '00000000-0000-4000-8000-00000000000a';
const orderLineId = '00000000-0000-4000-8000-00000000000b';
const nextLineId = '00000000-0000-4000-8000-00000000000c';
const requestId = '00000000-0000-4000-8000-00000000000d';
const invalid = (call) => assert.throws(call, { status: 400 });

test('compras · redondeo por línea, precisión de importes y límites de persistencia', () => {
  const line = { materialId, quantity: '0.5', unitPrice: '0.01' };
  const parse = (...lines) => orderInput({ supplierId, lines });
  const order = parse(line, { ...line, materialId: nextLineId });
  assert.equal(order.total.toFixed(2), '0.02', 'el total suma dos líneas redondeadas de un centavo');
  const maxPrice = '9999999999999999.99';
  assert.equal(parse({ ...line, quantity: '1', unitPrice: maxPrice }).total.toFixed(2), maxPrice);
  invalid(() => parse({ ...line, quantity: '2', unitPrice: maxPrice }));
  invalid(() => parse({ ...line, quantity: '1', unitPrice: maxPrice }, { ...line, materialId: nextLineId }));
  invalid(() => parse(line, { ...line, materialId: materialId.toUpperCase() }));
  invalid(() => parse(...Array(101).fill(line)));
  for (const quantity of [0.5, '0', '1e1', '1.0001', '1.1\n']) invalid(() => parse({ ...line, quantity }));
  for (const unitPrice of [1, '0', '-1', '1,01', '1.000']) invalid(() => parse({ ...line, unitPrice }));
  assert.equal(parse().total.toFixed(2), '0.00', 'un borrador admite cero renglones');
  assert.equal(limitInput({ maxAmount: '0' }).toFixed(2), '0.00');
});

test('compras · recepción canónica para reintentos y validación de cuerpos', () => {
  const base = { warehouseId, reference: ' Remito A ', requestId };
  const left = { orderLineId, quantity: '6' };
  const right = { orderLineId: nextLineId, quantity: '1.200' };
  const receipt = receiptInput({ ...base, lines: [right, { ...left, orderLineId: orderLineId.toUpperCase() }] });
  assert.deepEqual(receipt, { ...base, reference: 'Remito A', lines: [{ ...left, quantity: '6.000' }, right] });
  assert.deepEqual(receipt, receiptInput({ ...base, requestId: requestId.toUpperCase(),
    lines: [left, { ...right, quantity: '1.2' }] }));
  for (const lines of [null, [], [left, { ...left, orderLineId: orderLineId.toUpperCase() }]]) {
    invalid(() => receiptInput({ ...base, lines }));
  }
  invalid(() => receiptInput({ ...base, lines: [left], requestId: 'sin-uuid' }));
  invalid(() => receiptInput({ ...base, lines: [{ ...left, warehouseId }] }));
  invalid(() => supplierInput(null));
  invalid(() => supplierInput({ code: 1, name: 'Proveedor' }));
  invalid(() => supplierInput({ code: 'NORTE', name: 'Nombre\u0000inválido' }));
  assert.deepEqual(supplierInput({ code: ' norte ', name: ' Proveedor ' }), { code: 'NORTE', name: 'Proveedor' });
  assert.equal(reasonInput({ reason: ' Nuevo pedido ' }), 'Nuevo pedido');
  assert.doesNotThrow(() => assertEmptyInput(undefined));
  assert.doesNotThrow(() => assertEmptyInput({}));
  invalid(() => assertEmptyInput({ status: 'APROBADA' }));
});
