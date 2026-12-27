import { BadRequestException } from '@nestjs/common';
import { WorkOrderPriority, WorkOrderStatus } from '../generated/prisma/client.js';
import { quantity } from '../inventory/inventory-input.js';
import { scheduleInput } from '../production/production-input.js';
import { fields, pageNumber, text, uuid } from '../validation/input.js';

export const productionActions = ['schedule', 'unschedule', 'add-dependency', 'remove-dependency'] as const;
type ProductionAction = (typeof productionActions)[number];

export function isProductionAction(action: string): action is ProductionAction {
  return productionActions.some((candidate) => candidate === action);
}

export const actions = [
  'evaluate', 'approve', 'plan', 'assign', 'reassign', 'reserve', 'start',
  'consume', 'release', 'submit', 'close', 'return', 'cancel', 'attach-document', ...productionActions,
] as const;
export type Action = (typeof actions)[number];

function date(value: unknown): string {
  if (typeof value !== 'string' || !/^[1-9]\d{3}-\d{2}-\d{2}$/.test(value)
    || Number.isNaN(Date.parse(value)) || new Date(value).toISOString().slice(0, 10) !== value) {
    throw new BadRequestException('Ingresá fechas válidas en formato AAAA-MM-DD.');
  }
  return value;
}

export function orderFilters(query: Record<string, unknown>) {
  if (Object.keys(query).some((key) => !['page', 'status', 'search'].includes(key))) {
    throw new BadRequestException('Filtro desconocido.');
  }
  const { page = '1', status, search } = query;
  const state = Object.values(WorkOrderStatus).find((item) => item === status);
  if (status !== undefined && !state) throw new BadRequestException('Estado inválido.');
  return { page: pageNumber(page), status: state, search: search === undefined ? undefined : text(search, 'search', 160) };
}

function plan(input: Record<string, unknown>) {
  const plannedStart = date(input.plannedStart);
  const plannedEnd = date(input.plannedEnd);
  if (plannedEnd < plannedStart) throw new BadRequestException('El fin debe ser igual o posterior al inicio.');
  if (!Array.isArray(input.lines) || input.lines.length > 50) {
    throw new BadRequestException('El plan admite de 0 a 50 líneas.');
  }
  const keys = new Set<string>();
  const lines = input.lines.map((raw) => {
    const line = fields(raw, 'materialId', 'warehouseId', 'quantity');
    const materialId = uuid(line.materialId, 'materialId');
    const warehouseId = uuid(line.warehouseId, 'warehouseId');
    const key = warehouseId + '/' + materialId;
    if (keys.has(key)) throw new BadRequestException('El material está repetido en el mismo depósito.');
    keys.add(key);
    return { materialId, warehouseId, quantity: quantity(line.quantity).toFixed(3) };
  });
  lines.sort((a, b) => a.warehouseId.localeCompare(b.warehouseId) || a.materialId.localeCompare(b.materialId));
  return { plannedStart, plannedEnd, lines };
}

export function creation(body: unknown) {
  const input = fields(body, 'requestId', 'title', 'requester', 'priority');
  const priority = Object.values(WorkOrderPriority).find((value) => value === input.priority);
  if (!priority) throw new BadRequestException('Prioridad inválida.');
  return {
    action: 'create' as const, requestId: uuid(input.requestId, 'requestId'),
    title: text(input.title, 'title', 160), requester: text(input.requester, 'requester', 120), priority,
  };
}

export function command(name: string, body: unknown) {
  const action = actions.find((candidate) => candidate === name);
  if (!action) throw new BadRequestException('Acción de trabajo inválida.');
  function input(...keys: string[]) {
    const data = fields(body, 'requestId', 'expectedVersion', ...keys);
    const expectedVersion = data.expectedVersion;
    if (typeof expectedVersion !== 'number' || !Number.isSafeInteger(expectedVersion) || expectedVersion < 1) {
      throw new BadRequestException('Indicá la versión de la orden.');
    }
    return { data, base: { expectedVersion, requestId: uuid(data.requestId, 'requestId') } };
  }
  switch (action) {
    case 'evaluate': {
      const { base, data } = input('scope', 'materialNeeds');
      return { ...base, action, scope: text(data.scope, 'scope', 1000), materialNeeds: text(data.materialNeeds, 'materialNeeds', 1000) };
    }
    case 'plan': {
      const { base, data } = input('plannedStart', 'plannedEnd', 'lines');
      return { ...base, action, ...plan(data) };
    }
    case 'assign':
    case 'reassign': {
      const { base, data } = input('assigneeId');
      return { ...base, action, assigneeId: uuid(data.assigneeId, 'assigneeId') };
    }
    case 'attach-document': {
      const { base, data } = input('revisionId');
      return { ...base, action, revisionId: uuid(data.revisionId, 'revisionId') };
    }
    case 'schedule': {
      const { base, data } = input('assetId', 'startsAt', 'endsAt');
      return { ...base, action, ...scheduleInput(data) };
    }
    case 'unschedule':
      return { ...input().base, action };
    case 'add-dependency':
    case 'remove-dependency': {
      const { base, data } = input('predecessorId');
      return { ...base, action, predecessorId: uuid(data.predecessorId, 'predecessorId') };
    }
    case 'consume':
    case 'release': {
      const { base, data } = input('reservationId', 'quantity');
      return { ...base, action, reservationId: uuid(data.reservationId, 'reservationId'), quantity: quantity(data.quantity).toFixed(3) };
    }
    case 'submit':
    case 'return':
    case 'close':
    case 'cancel': {
      const field = action === 'submit' ? 'result' : action === 'close' ? 'conformity' : 'reason';
      const { base, data } = input(field);
      return { ...base, action, note: text(data[field], field, 1000) };
    }
    default:
      return { ...input().base, action };
  }
}

export type Command = ReturnType<typeof command>;
export type Creation = ReturnType<typeof creation>;
