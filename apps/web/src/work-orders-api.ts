import { createApiRequest, list, malformed, nonemptyText, record } from './api-client.ts';
import { material, warehouse } from './inventory-api.ts';

export const states = [
  'SOLICITADA', 'EVALUADA', 'APROBADA', 'PLANIFICADA', 'ASIGNADA',
  'EN_EJECUCION', 'EN_CONTROL', 'CERRADA', 'CANCELADA',
] as const;
export const actions = [
  'evaluate', 'approve', 'plan', 'assign', 'reassign', 'reserve', 'start',
  'consume', 'release', 'submit', 'close', 'return', 'cancel', 'attach-document', 'schedule', 'unschedule', 'add-dependency', 'remove-dependency',
] as const;
export const priorities = ['BAJA', 'MEDIA', 'ALTA', 'URGENTE'] as const;
export type Status = (typeof states)[number];
export type Action = (typeof actions)[number];
export type Priority = (typeof priorities)[number];
export type Filters = { status: Status | ''; page: number; search: string };
export type PlanLine = { materialId: string; warehouseId: string; quantity: string };
export type WorkInput =
  | { action: 'create'; title: string; requester: string; priority: Priority }
  | { action: 'evaluate'; scope: string; materialNeeds: string }
  | { action: 'plan'; plannedStart: string; plannedEnd: string; lines: PlanLine[] }
  | { action: 'assign' | 'reassign'; assigneeId: string }
  | { action: 'consume' | 'release'; reservationId: string; quantity: string }
  | { action: 'return' | 'cancel'; reason: string }
  | { action: 'attach-document'; revisionId: string }
  | { action: 'submit'; result: string }
  | { action: 'close'; conformity: string }
  | { action: 'schedule'; assetId: string; startsAt: string; endsAt: string }
  | { action: 'add-dependency' | 'remove-dependency'; predecessorId: string }
  | { action: 'approve' | 'reserve' | 'start' | 'unschedule' };

function choice<T extends string>(allowed: readonly T[], value: unknown): T {
  return allowed.find((candidate) => candidate === value) ?? malformed();
}
function nullable(value: unknown) {
  return value === null ? null : nonemptyText(value);
}
function quantity(value: unknown) {
  return typeof value === 'string' && /^\d{1,15}\.\d{3}$/.test(value) ? value : malformed();
}
function integer(value: unknown) {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : malformed();
}
function flag(value: unknown) {
  return typeof value === 'boolean' ? value : malformed();
}
function date(value: unknown) {
  return typeof value === 'string' && Number.isFinite(Date.parse(value)) ? value : malformed();
}

function summary(value: unknown) {
  const data = record(value);
  return {
    id: nonemptyText(data.id), title: nonemptyText(data.title), requester: nonemptyText(data.requester),
    version: integer(data.version), status: choice(states, data.status), priority: choice(priorities, data.priority),
    assigneeId: nullable(data.assigneeId), assigneeName: nullable(data.assigneeName), createdAt: date(data.createdAt),
    plannedStart: data.plannedStart === null ? null : date(data.plannedStart),
    plannedEnd: data.plannedEnd === null ? null : date(data.plannedEnd),
  };
}

function overview(value: unknown) {
  const data = record(value);
  return { page: integer(data.page), hasMore: flag(data.hasMore), orders: list(data.orders, summary) };
}

function catalog(value: unknown) {
  const data = record(value);
  return {
    materials: list(data.materials, material), warehouses: list(data.warehouses, warehouse),
    operators: list(data.operators, (item) => {
      const operator = record(item);
      return { userId: nonemptyText(operator.userId), displayName: nonemptyText(operator.displayName) };
    }),
  };
}

function line(value: unknown) {
  const data = record(value);
  return {
    material: material(data.material), warehouse: warehouse(data.warehouse), quantity: quantity(data.quantity),
    reserved: quantity(data.reserved), consumed: quantity(data.consumed),
    available: data.available === null ? null : quantity(data.available),
    shortage: data.shortage === null ? null : quantity(data.shortage),
    reservations: list(data.reservations, (item) => {
      const row = record(item);
      return { id: nonemptyText(row.id), remaining: quantity(row.remaining) };
    }),
  };
}

function history(value: unknown) {
  const data = record(value);
  return {
    version: integer(data.version), action: choice(['create', ...actions], data.action),
    actorUserId: nonemptyText(data.actorUserId), actorName: nonemptyText(data.actorName),
    assigneeName: nullable(data.assigneeName), createdAt: date(data.createdAt), note: nullable(data.note),
    fromStatus: data.fromStatus === null ? null : choice(states, data.fromStatus), toStatus: choice(states, data.toStatus),
    movements: list(data.movements, (item) => {
      const movement = record(item);
      return {
        id: nonemptyText(movement.id), materialId: nonemptyText(movement.materialId),
        warehouseId: nonemptyText(movement.warehouseId), kind: choice(['RESERVE', 'RELEASE', 'CONSUME'], movement.kind),
        quantity: quantity(movement.quantity), reservationId: nonemptyText(movement.reservationId),
      };
    }),
  };
}

function maintenanceOrigin(value: unknown) {
  if (value === undefined || value === null) return null;
  const data = record(value);
  return {
    planId: nonemptyText(data.planId), planTitle: nonemptyText(data.planTitle), instructions: nonemptyText(data.instructions),
    assetId: nonemptyText(data.assetId), assetCode: nonemptyText(data.assetCode), assetName: nonemptyText(data.assetName),
    dueDate: date(data.dueDate),
  };
}

function drawing(value: unknown) {
  const data = record(value);
  return {
    documentId: nonemptyText(data.documentId), revisionId: nonemptyText(data.revisionId),
    code: nonemptyText(data.code), name: nonemptyText(data.name), number: integer(data.number),
  };
}

function drawingOptions(value: unknown) {
  const data = record(value);
  return { page: integer(data.page), hasMore: flag(data.hasMore), documents: list(data.documents, drawing) };
}

function detail(value: unknown) {
  const data = record(value);
  return {
    documents: data.documents === undefined ? [] : list(data.documents, drawing),
    ...summary(data), maintenance: maintenanceOrigin(data.maintenance), scope: nullable(data.scope), materialNeeds: nullable(data.materialNeeds),
    assigneeActive: flag(data.assigneeActive), lines: list(data.lines, line), events: list(data.events, history),
    allowedActions: list(data.allowedActions, (item) => choice(actions, item)),
  };
}

export type WorkList = ReturnType<typeof overview>;
export type WorkDetail = ReturnType<typeof detail>;
export type WorkCatalog = ReturnType<typeof catalog>;
export type DrawingOptions = ReturnType<typeof drawingOptions>;

export type Intent = {
  input: WorkInput;
  target?: { id: string; version: number };
  requestId: string;
};

const root = (organizationId: string) => '/api/organizations/' + encodeURIComponent(organizationId) + '/work-orders';

export function attachedPdf(organizationId: string, orderId: string, revisionId: string) {
  return root(organizationId) + '/' + encodeURIComponent(orderId) + '/documents/' + encodeURIComponent(revisionId) + '/file';
}

export function createWorkOrdersApi(fetchRequest: typeof fetch = fetch) {
  const { request, change } = createApiRequest(fetchRequest);
  return {
    list(organizationId: string, filters: Filters, signal: AbortSignal) {
      const params = new URLSearchParams({ page: String(filters.page) });
      if (filters.status) params.set('status', filters.status);
      if (filters.search) params.set('search', filters.search);
      return request(root(organizationId) + '?' + params, overview, { signal });
    },
    getCatalog(organizationId: string, signal: AbortSignal) {
      return request(root(organizationId) + '/catalog', catalog, { signal });
    },
    getOrder(organizationId: string, orderId: string, signal: AbortSignal) {
      return request(root(organizationId) + '/' + encodeURIComponent(orderId), (value) => {
        const order = detail(value);
        if (order.id !== orderId || order.events.at(-1)?.version !== order.version) malformed();
        return order;
      }, { signal });
    },
    documentOptions(organizationId: string, orderId: string, filters: { page: number; search: string }, signal: AbortSignal) {
      const params = new URLSearchParams({ page: String(filters.page) });
      if (filters.search) params.set('search', filters.search);
      return request(root(organizationId) + '/' + encodeURIComponent(orderId) + '/documents/options?' + params,
        drawingOptions, { signal });
    },
    send(organizationId: string, intent: Intent, csrfToken: string, signal: AbortSignal) {
      const { requestId, input, target } = intent;
      const { action, ...fields } = input;
      if ((action === 'create') !== !target) return malformed();
      const path = root(organizationId) + (target ? '/' + encodeURIComponent(target.id) + '/' + action : '');
      const body = { requestId, ...fields, ...(target ? { expectedVersion: target.version } : {}) };
      return change(path, 'POST', body, csrfToken, (value) => {
        const data = record(value);
        if (data.requestId !== requestId || (target && data.id !== target.id)) malformed();
        return { id: nonemptyText(data.id), status: choice(states, data.status), version: integer(data.version) };
      }, signal);
    },
  };
}

export const workOrdersApi = createWorkOrdersApi();
