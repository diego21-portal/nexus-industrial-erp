import type { Prisma, PurchaseApprovalLimit, Supplier } from '../generated/prisma/client.js';

export const purchaseReceiptInclude = {
  lines: { orderBy: { orderLineId: 'asc' } },
} as const satisfies Prisma.PurchaseReceiptInclude;

export const purchaseOrderInclude = {
  lines: { orderBy: { materialId: 'asc' } },
} as const satisfies Prisma.PurchaseOrderInclude;

export const purchaseDetailInclude = {
  ...purchaseOrderInclude,
  receipts: { include: purchaseReceiptInclude, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }] },
  events: { orderBy: [{ createdAt: 'desc' }, { id: 'desc' }] },
} as const satisfies Prisma.PurchaseOrderInclude;

export type OrderWithLines = Prisma.PurchaseOrderGetPayload<{ include: typeof purchaseOrderInclude }>;
export type ReceiptWithLines = Prisma.PurchaseReceiptGetPayload<{ include: typeof purchaseReceiptInclude }>;
type OrderDetail = Prisma.PurchaseOrderGetPayload<{ include: typeof purchaseDetailInclude }>;

export function supplierResponse({ id, code, name, createdAt }: Supplier) {
  return { id, code, name, createdAt: createdAt.toISOString() };
}

export function limitResponse({ userId, maxAmount }: Pick<PurchaseApprovalLimit, 'userId' | 'maxAmount'>) {
  return { userId, maxAmount: maxAmount.toFixed(2) };
}

export function orderResponse(order: OrderWithLines) {
  const { id, supplierId, createdByUserId, status, total, createdAt } = order;
  return {
    id,
    supplierId,
    createdByUserId,
    status,
    total: total.toFixed(2),
    currency: 'ARS',
    createdAt: createdAt.toISOString(),
    lines: order.lines.map(({ id, materialId, quantity, receivedQuantity, unitPrice, lineTotal }) => ({
      id,
      materialId,
      quantity: quantity.toFixed(3),
      receivedQuantity: receivedQuantity.toFixed(3),
      unitPrice: unitPrice.toFixed(2),
      lineTotal: lineTotal.toFixed(2),
    })),
  };
}

export function receiptResponse(receipt: ReceiptWithLines) {
  const { id, orderId, actorUserId, warehouseId, reference, requestId, orderStatus, createdAt } = receipt;
  return {
    id,
    orderId,
    actorUserId,
    warehouseId,
    reference,
    requestId,
    orderStatus,
    createdAt: createdAt.toISOString(),
    lines: receipt.lines.map(({ id, orderLineId, quantity, stockMovementId }) => ({
      id, orderLineId, quantity: quantity.toFixed(3), stockMovementId,
    })),
  };
}

export function detailResponse(order: OrderDetail) {
  return {
    ...orderResponse(order),
    receipts: order.receipts.map(receiptResponse),
    events: order.events.map(({ id, actorUserId, fromStatus, toStatus, reason, createdAt }) => ({
      id, actorUserId, fromStatus, toStatus, reason, createdAt: createdAt.toISOString(),
    })),
  };
}
