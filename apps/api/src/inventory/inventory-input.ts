import { BadRequestException } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client.js';

const uuidPattern = /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i;
const quantityPattern = /^\d{1,15}(?:\.\d{1,3})?$/;

function fields(body: unknown, ...keys: string[]): Record<string, unknown> {
  if (body === null || typeof body !== 'object' || Array.isArray(body)
    || Object.keys(body).length !== keys.length || !keys.every((key) => Object.hasOwn(body, key))) {
    throw new BadRequestException(`Enviá únicamente los campos requeridos (${keys.join(', ')}).`);
  }
  return body as Record<string, unknown>;
}

function text(value: unknown, field: string, maximum: number, uppercase = false): string {
  if (typeof value !== 'string') throw new BadRequestException(`El campo ${field} debe ser texto.`);
  const normalized = uppercase ? value.trim().toUpperCase() : value.trim();
  if (!normalized || normalized.length > maximum || /\p{Cc}/u.test(normalized)) {
    throw new BadRequestException(`El campo ${field} debe tener entre 1 y ${maximum} caracteres, sin controles.`);
  }
  return normalized;
}

function uuid(value: unknown, field: string): string {
  if (typeof value !== 'string' || value.length !== 36 || !uuidPattern.test(value)) {
    throw new BadRequestException(`El campo ${field} debe ser un UUID.`);
  }
  return value.toLowerCase();
}

function quantity(value: unknown): Prisma.Decimal {
  if (typeof value !== 'string' || value !== value.trim() || !quantityPattern.test(value)) {
    throw new BadRequestException('Ingresá la cantidad como texto decimal con hasta 15 enteros y 3 decimales.');
  }
  const decimal = new Prisma.Decimal(value);
  if (decimal.isZero()) throw new BadRequestException('La cantidad debe ser mayor que cero.');
  return decimal;
}

export function materialInput(body: unknown) {
  const input = fields(body, 'sku', 'name', 'unit', 'isDivisible');
  if (typeof input.isDivisible !== 'boolean') {
    throw new BadRequestException('El campo isDivisible debe ser booleano.');
  }
  return {
    sku: text(input.sku, 'sku', 64, true),
    name: text(input.name, 'name', 120),
    unit: text(input.unit, 'unit', 32),
    isDivisible: input.isDivisible,
  };
}

export function warehouseInput(body: unknown) {
  const input = fields(body, 'code', 'name');
  return {
    code: text(input.code, 'code', 64, true),
    name: text(input.name, 'name', 120),
  };
}

interface StockQuantityInput {
  quantity: string;
  requestId: string;
}

export interface ReserveInput extends StockQuantityInput {
  materialId: string;
  warehouseId: string;
}

export interface SettleInput extends StockQuantityInput {
  reservationId: string;
}

type ManualKind = 'IN' | 'OUT';
type SettlementKind = 'CONSUME' | 'RELEASE';

export type StockCommand =
  | { kind: ManualKind | 'RESERVE'; materialId: string; warehouseId: string; amount: Prisma.Decimal; requestId: string; reason: string | null }
  | { kind: SettlementKind; reservationId: string; amount: Prisma.Decimal; requestId: string; reason: null };

export function manualMovementInput(body: unknown): StockCommand {
  const input = fields(body, 'materialId', 'warehouseId', 'kind', 'quantity', 'reason', 'requestId');
  if (input.kind !== 'IN' && input.kind !== 'OUT') {
    throw new BadRequestException('El movimiento manual debe ser una entrada o una salida.');
  }
  return {
    kind: input.kind,
    materialId: uuid(input.materialId, 'materialId'),
    warehouseId: uuid(input.warehouseId, 'warehouseId'),
    amount: quantity(input.quantity),
    requestId: uuid(input.requestId, 'requestId'),
    reason: text(input.reason, 'reason', 500),
  };
}

export function reserveCommand(input: ReserveInput): StockCommand {
  return {
    kind: 'RESERVE',
    materialId: uuid(input.materialId, 'materialId'),
    warehouseId: uuid(input.warehouseId, 'warehouseId'),
    amount: quantity(input.quantity),
    requestId: uuid(input.requestId, 'requestId'),
    reason: null,
  };
}

export function settleCommand(kind: SettlementKind, input: SettleInput): StockCommand {
  return {
    kind,
    reservationId: uuid(input.reservationId, 'reservationId'),
    amount: quantity(input.quantity),
    requestId: uuid(input.requestId, 'requestId'),
    reason: null,
  };
}
