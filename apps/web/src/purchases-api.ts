import { createApiRequest, list, malformed, nonemptyText, record } from './api-client.ts';
import type { Material, Warehouse } from './inventory-api.ts';

export const orderStatuses = ['BORRADOR', 'PENDIENTE', 'APROBADA', 'RECHAZADA', 'PARCIAL', 'RECIBIDA', 'CANCELADA'] as const;
export type OrderStatus = (typeof orderStatuses)[number];
export type SupplierInput = { code: string; name: string };
export type Supplier = SupplierInput & { id: string };
export type DraftInput = {
  supplierId: string;
  lines: Array<{ materialId: string; quantity: string; unitPrice: string }>;
};

type OrderLine = DraftInput['lines'][number] & { id: string; receivedQuantity: string; lineTotal: string };
export type PurchaseOrder = {
  id: string;
  supplierId: string;
  createdByUserId: string;
  status: OrderStatus;
  total: string;
  currency: 'ARS';
  createdAt: string;
  lines: OrderLine[];
};

export type ReceiptInput = {
  warehouseId: string;
  reference: string;
  requestId: string;
  lines: Array<{ orderLineId: string; quantity: string }>;
};

type Receipt = ReceiptInput & {
  id: string;
  actorUserId: string;
  orderStatus: OrderStatus;
  createdAt: string;
};

type OrderEvent = {
  id: string;
  actorUserId: string;
  fromStatus: OrderStatus | null;
  toStatus: OrderStatus;
  reason: string | null;
  createdAt: string;
};

export type PurchaseDetail = PurchaseOrder & { receipts: Receipt[]; events: OrderEvent[] };
export type PurchaseCatalog = { materials: Material[]; warehouses: Warehouse[] };
export type ApprovalLimit = { userId: string; maxAmount: string };
export type PurchaseSnapshot = PurchaseCatalog & { suppliers: Supplier[]; orders: PurchaseOrder[]; limits: ApprovalLimit[] };

function fixedDecimal(value: unknown, places: 2 | 3): string {
  const pattern = places === 2 ? /^\d{1,16}\.\d{2}$/ : /^\d{1,15}\.\d{3}$/;
  return typeof value === 'string' && pattern.test(value) ? value : malformed();
}

function dateText(value: unknown): string {
  const text = nonemptyText(value);
  return Number.isFinite(Date.parse(text)) ? text : malformed();
}

function status(value: unknown): OrderStatus {
  return orderStatuses.find((item) => item === value) ?? malformed();
}

function supplier(value: unknown): Supplier {
  const data = record(value);
  return { id: nonemptyText(data.id), code: nonemptyText(data.code), name: nonemptyText(data.name) };
}

function material(value: unknown): Material {
  const data = record(value);
  if (typeof data.isDivisible !== 'boolean') return malformed();
  return {
    id: nonemptyText(data.id),
    sku: nonemptyText(data.sku),
    name: nonemptyText(data.name),
    unit: nonemptyText(data.unit),
    isDivisible: data.isDivisible,
  };
}

function catalog(value: unknown): PurchaseCatalog {
  const data = record(value);
  return { materials: list(data.materials, material), warehouses: list(data.warehouses, supplier) };
}

function line(value: unknown): OrderLine {
  const data = record(value);
  return {
    id: nonemptyText(data.id),
    materialId: nonemptyText(data.materialId),
    quantity: fixedDecimal(data.quantity, 3),
    receivedQuantity: fixedDecimal(data.receivedQuantity, 3),
    unitPrice: fixedDecimal(data.unitPrice, 2),
    lineTotal: fixedDecimal(data.lineTotal, 2),
  };
}

function order(value: unknown): PurchaseOrder {
  const data = record(value);
  if (data.currency !== 'ARS') return malformed();
  return {
    id: nonemptyText(data.id),
    supplierId: nonemptyText(data.supplierId),
    createdByUserId: nonemptyText(data.createdByUserId),
    status: status(data.status),
    total: fixedDecimal(data.total, 2),
    currency: data.currency,
    createdAt: dateText(data.createdAt),
    lines: list(data.lines, line),
  };
}

function receipt(value: unknown): Receipt {
  const data = record(value);
  return {
    id: nonemptyText(data.id),
    actorUserId: nonemptyText(data.actorUserId),
    warehouseId: nonemptyText(data.warehouseId),
    reference: nonemptyText(data.reference),
    requestId: nonemptyText(data.requestId),
    orderStatus: status(data.orderStatus),
    createdAt: dateText(data.createdAt),
    lines: list(data.lines, (item) => {
      const entry = record(item);
      return { orderLineId: nonemptyText(entry.orderLineId), quantity: fixedDecimal(entry.quantity, 3) };
    }),
  };
}

function orderEvent(value: unknown): OrderEvent {
  const data = record(value);
  return {
    id: nonemptyText(data.id),
    actorUserId: nonemptyText(data.actorUserId),
    fromStatus: data.fromStatus === null ? null : status(data.fromStatus),
    toStatus: status(data.toStatus),
    reason: data.reason === null ? null : nonemptyText(data.reason),
    createdAt: dateText(data.createdAt),
  };
}

function detail(value: unknown): PurchaseDetail {
  const data = record(value);
  return { ...order(data), receipts: list(data.receipts, receipt), events: list(data.events, orderEvent) };
}

function approvalLimit(value: unknown): ApprovalLimit {
  const data = record(value);
  return { userId: nonemptyText(data.userId), maxAmount: fixedDecimal(data.maxAmount, 2) };
}

const basePath = (id: string) => `/api/organizations/${encodeURIComponent(id)}/purchases`;
const orderPath = (id: string, orderId: string) => `${basePath(id)}/orders/${encodeURIComponent(orderId)}`;

export function createPurchasesApi(fetchRequest: typeof fetch = fetch) {
  const { request, change } = createApiRequest(fetchRequest);
  return {
    async getSnapshot(id: string, owner: boolean, signal: AbortSignal): Promise<PurchaseSnapshot> {
      const path = basePath(id);
      const controller = new AbortController();
      const options = { signal: AbortSignal.any([signal, controller.signal]) };
      try {
        const orders = await request(`${path}/orders`, (value) => list(value, order), options);
        const [suppliers, choices, limits] = await Promise.all([
          request(`${path}/suppliers`, (value) => list(value, supplier), options),
          request(`${path}/catalog`, catalog, options),
          owner ? request(`${path}/approval-limits`, (value) => list(value, approvalLimit), options) : [],
        ]);
        return { ...choices, suppliers, orders, limits };
      } finally {
        controller.abort();
      }
    },
    getOrder: (id: string, orderId: string, signal: AbortSignal) =>
      request(orderPath(id, orderId), detail, { signal }),
    createSupplier: (id: string, input: SupplierInput, token: string, signal: AbortSignal) =>
      change(`${basePath(id)}/suppliers`, 'POST', input, token, supplier, signal),
    saveDraft: (id: string, orderId: string | undefined, input: DraftInput, token: string, signal: AbortSignal) =>
      change(orderId ? orderPath(id, orderId) : `${basePath(id)}/orders`, orderId ? 'PUT' : 'POST', input, token, order, signal),
    transition: (
      id: string,
      orderId: string,
      action: 'submit' | 'approve' | 'reject' | 'cancel',
      reason: string | undefined,
      token: string,
      signal: AbortSignal,
    ) => change(`${orderPath(id, orderId)}/${action}`, 'POST', reason === undefined ? {} : { reason }, token, order, signal),
    receive: (id: string, orderId: string, input: ReceiptInput, token: string, signal: AbortSignal) =>
      change(`${orderPath(id, orderId)}/receive`, 'POST', input, token, receipt, signal),
    setApprovalLimit: (id: string, userId: string, maxAmount: string, token: string, signal: AbortSignal) =>
      change(`${basePath(id)}/approval-limits/${encodeURIComponent(userId)}`, 'PUT', { maxAmount }, token, approvalLimit, signal),
  };
}

export const purchasesApi = createPurchasesApi();
