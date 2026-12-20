import type { Prisma, WorkOrderEvent, WorkOrderPriority } from '../generated/prisma/client.js';
import type { Access } from './work-order-queries.js';

type Source = { maintenancePlanId: string; maintenanceDueDate: Date; assetId: string };

export function workOrderReceipt(event: WorkOrderEvent) {
  return { id: event.orderId, version: event.version, status: event.toStatus, requestId: event.requestId };
}

// Callers authorize and deduplicate their own command before entering this transaction.
export async function createWorkOrder(
  tx: Prisma.TransactionClient, { organizationId, actorUserId }: Pick<Access, 'organizationId' | 'actorUserId'>,
  input: { title: string; requester: string; priority: WorkOrderPriority; requestId: string },
  payloadHash: string, source?: Source,
) {
  const order = await tx.workOrder.create({
    data: {
      organizationId, createdByUserId: actorUserId, title: input.title,
      requester: input.requester, priority: input.priority,
      maintenancePlanId: source?.maintenancePlanId, maintenanceDueDate: source?.maintenanceDueDate,
    },
  });
  const event = await tx.workOrderEvent.create({
    data: {
      organizationId, actorUserId, action: 'create', requestId: input.requestId,
      orderId: order.id, version: order.version, toStatus: order.status, payloadHash,
    },
  });
  await tx.auditEvent.createMany({
    data: {
      kind: 'WORK_ORDER_CREATE', userId: actorUserId, organizationId, workOrderEventId: event.id,
      assetId: source?.assetId, maintenancePlanId: source?.maintenancePlanId,
    },
  });
  return workOrderReceipt(event);
}
