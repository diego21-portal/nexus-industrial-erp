import { BadRequestException } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client.js';

const uuidPattern = /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i;
const quantityPattern = /^\d{1,15}(?:\.\d{1,3})?$/;
const moneyPattern = /^\d{1,16}(?:\.\d{1,2})?$/;
const maxTotalCents = 999999999999999999n;
const maxLines = 100;

function fields(value: unknown, ...keys: string[]): Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)
    || Object.keys(value).length !== keys.length || !keys.every((key) => Object.hasOwn(value, key))) {
    throw new BadRequestException('Los campos enviados no coinciden con los requeridos.');
  }
  return value as Record<string, unknown>;
}

function requiredText(value: unknown, field: string, limit: number, uppercase = false): string {
  if (typeof value !== 'string') throw new BadRequestException('El campo ' + field + ' debe ser texto.');
  const trimmed = value.trim();
  const normalized = uppercase ? trimmed.toUpperCase() : trimmed;
  if (normalized.length === 0 || normalized.length > limit || /\p{Cc}/u.test(normalized)) {
    throw new BadRequestException('El campo ' + field + ' tiene una longitud o caracteres inválidos.');
  }
  return normalized;
}

function uuid(value: unknown): string {
  if (typeof value !== 'string' || value.length !== 36 || !uuidPattern.test(value)) {
    throw new BadRequestException('Los identificadores deben ser UUID válidos.');
  }
  return value.toLowerCase();
}

function positiveQuantity(value: unknown): Prisma.Decimal {
  if (typeof value !== 'string' || value !== value.trim() || !quantityPattern.test(value)) {
    throw new BadRequestException('Ingresá la cantidad como texto decimal con hasta 15 enteros y 3 decimales.');
  }
  const amount = new Prisma.Decimal(value);
  if (amount.isZero()) throw new BadRequestException('La cantidad debe ser mayor que cero.');
  return amount;
}

function money(value: unknown): Prisma.Decimal {
  if (typeof value !== 'string' || value !== value.trim() || !moneyPattern.test(value)) {
    throw new BadRequestException('Ingresá el importe como texto decimal con hasta 16 enteros y 2 decimales.');
  }
  return new Prisma.Decimal(value);
}

function lines(value: unknown, minimum: number): unknown[] {
  if (!Array.isArray(value) || value.length < minimum || value.length > maxLines) {
    throw new BadRequestException('La cantidad de renglones está fuera del rango admitido.');
  }
  return value;
}

function assertUnique(ids: string[]) {
  if (new Set(ids).size !== ids.length) throw new BadRequestException('No se admiten renglones repetidos.');
}

function fromCents(cents: bigint): Prisma.Decimal {
  if (cents > maxTotalCents) throw new BadRequestException('El importe supera el máximo admitido.');
  return new Prisma.Decimal(cents.toString()).div(100);
}

export function supplierInput(body: unknown) {
  const input = fields(body, 'code', 'name');
  return { code: requiredText(input.code, 'code', 64, true), name: requiredText(input.name, 'name', 120) };
}

export function orderInput(body: unknown) {
  const input = fields(body, 'supplierId', 'lines');
  let totalCents = 0n;
  const normalized = lines(input.lines, 0).map((value) => {
    const line = fields(value, 'materialId', 'quantity', 'unitPrice');
    const quantity = positiveQuantity(line.quantity);
    const unitPrice = money(line.unitPrice);
    if (unitPrice.isZero()) throw new BadRequestException('El precio unitario debe ser mayor que cero.');
    const thousandths = BigInt(quantity.toFixed(3).replace('.', ''));
    const unitCents = BigInt(unitPrice.toFixed(2).replace('.', ''));
    // Round positive line amounts half up using integer thousandths of a cent.
    const lineCents = (thousandths * unitCents + 500n) / 1000n;
    totalCents += lineCents;
    return { materialId: uuid(line.materialId), quantity, unitPrice, lineTotal: fromCents(lineCents) };
  });
  assertUnique(normalized.map(({ materialId }) => materialId));
  return { supplierId: uuid(input.supplierId), total: fromCents(totalCents), lines: normalized };
}

export function reasonInput(body: unknown): string {
  return requiredText(fields(body, 'reason').reason, 'reason', 500);
}

export function assertEmptyInput(body: unknown) {
  if (body !== undefined) fields(body);
}

export function limitInput(body: unknown): Prisma.Decimal {
  return money(fields(body, 'maxAmount').maxAmount);
}

export function receiptInput(body: unknown) {
  const input = fields(body, 'warehouseId', 'reference', 'requestId', 'lines');
  const normalized = lines(input.lines, 1).map((value) => {
    const line = fields(value, 'orderLineId', 'quantity');
    return { orderLineId: uuid(line.orderLineId), quantity: positiveQuantity(line.quantity).toFixed(3) };
  }).sort((left, right) => left.orderLineId.localeCompare(right.orderLineId));
  assertUnique(normalized.map(({ orderLineId }) => orderLineId));
  return {
    warehouseId: uuid(input.warehouseId),
    reference: requiredText(input.reference, 'reference', 120),
    requestId: uuid(input.requestId),
    lines: normalized,
  };
}
