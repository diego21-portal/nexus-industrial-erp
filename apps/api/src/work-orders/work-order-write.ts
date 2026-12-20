import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client.js';
import type { InventoryService } from '../inventory/inventory.service.js';
import { activePermissions } from '../organizations/membership-access.js';
import type { Command } from './work-order-input.js';
import { lineSelection, materialState, reserved, type Access } from './work-order-queries.js';
import { conflict, nextStatus } from './work-order-rules.js';

type Transaction = Prisma.TransactionClient;
type Plan = Extract<Command, { action: 'plan' }>;

export async function lockOrder(tx: Transaction, access: Access, id: string) {
  const { organizationId, actorUserId, permissions } = access;
  const scope = permissions.includes('WORK_ORDERS_READ')
    ? Prisma.empty : Prisma.sql`AND assignee_id = ${actorUserId}::uuid`;
  const [row] = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM work_orders
    WHERE organization_id = ${organizationId}::uuid AND id = ${id}::uuid ${scope}
    FOR UPDATE
  `;
  if (!row) throw new NotFoundException();
  const order = await tx.workOrder.findFirst({
    where: { organizationId, id }, include: { lines: lineSelection },
  });
  if (!order) throw new NotFoundException();
  return order;
}
type LockedOrder = Awaited<ReturnType<typeof lockOrder>>;

async function saveLines(tx: Transaction, order: LockedOrder, lines: Plan['lines']) {
  if (!lines.length) return;
  const { organizationId, id: orderId } = order;
  const materials = await tx.material.findMany({
    where: { organizationId, id: { in: lines.map((line) => line.materialId) } },
    select: { id: true, isDivisible: true },
  });
  const warehouses = await tx.warehouse.findMany({
    where: { organizationId, id: { in: lines.map((line) => line.warehouseId) } },
    select: { id: true },
  });
  for (const line of lines) {
    const material = materials.find(({ id }) => id === line.materialId);
    if (!material || !warehouses.some(({ id }) => id === line.warehouseId)) throw new NotFoundException();
    if (!material.isDivisible && !new Prisma.Decimal(line.quantity).isInteger()) {
      throw new BadRequestException('La unidad de este material solo admite cantidades enteras.');
    }
  }
  await tx.workOrderLine.createMany({ data: lines.map((line) => ({ organizationId, orderId, ...line })) });
}

async function requireOperator(tx: Transaction, order: LockedOrder, assigneeId: string, replacing: boolean) {
  if (replacing && order.assigneeId) {
    const current = await activePermissions(tx, order.organizationId, order.assigneeId, 'write');
    if (current?.includes('WORK_ORDERS_EXECUTE')) {
      conflict('ACTIVE_OPERATOR', 'El operario actual todavía puede ejecutar la orden.');
    }
  }
  const permissions = await activePermissions(tx, order.organizationId, assigneeId, 'write');
  if (!permissions) throw new NotFoundException();
  if (!permissions.includes('WORK_ORDERS_EXECUTE')) {
    conflict('OPERATOR_UNAVAILABLE', 'La persona elegida no puede ejecutar órdenes de trabajo.');
  }
}

export async function changeOrder(tx: Transaction, order: LockedOrder, input: Command) {
  if (order.version !== input.expectedVersion) {
    conflict('STALE_VERSION', 'La orden cambió. Revisá la versión actual antes de decidir.');
  }
  const status = nextStatus(order.status, input.action);
  const { hasOpen, complete } = materialState(order.lines);
  const data: Prisma.WorkOrderUncheckedUpdateInput = { status, version: { increment: 1 } };
  switch (input.action) {
    case 'evaluate':
      data.scope = input.scope;
      data.materialNeeds = input.materialNeeds;
      break;
    case 'plan':
      await saveLines(tx, order, input.lines);
      data.plannedStart = new Date(input.plannedStart);
      data.plannedEnd = new Date(input.plannedEnd);
      break;
    case 'assign':
    case 'reassign':
      await requireOperator(tx, order, input.assigneeId, input.action === 'reassign');
      data.assigneeId = input.assigneeId;
      break;
    case 'reserve':
      if (complete) conflict('NOTHING_TO_RESERVE', 'No quedan materiales pendientes de reserva.');
      break;
    case 'start':
      if (!complete) conflict('MISSING_RESERVATIONS', 'Reservá todos los materiales antes de iniciar.');
      break;
    case 'close':
      if (hasOpen) conflict('OPEN_RESERVATIONS', 'Devolvé la orden a ejecución para resolver los remanentes.');
      break;
  }
  return tx.workOrder.update({ where: { id: order.id, organizationId: order.organizationId }, data });
}

export async function applyMaterials(
  tx: Transaction, inventory: InventoryService, actorUserId: string,
  order: LockedOrder, eventId: string, input: Command,
) {
  const { organizationId, id: orderId, lines } = order;
  const origin = { orderId, eventId };
  if (input.action === 'consume' || input.action === 'release') {
    const { reservationId } = input;
    const position = lines.flatMap((line) => line.reservations.map((row) => ({ line, row })))
      .find(({ row }) => row.id === reservationId);
    if (!position) throw new NotFoundException();
    const { line, row } = position;
    const amount = new Prisma.Decimal(input.quantity);
    if (amount.gt(row.remaining)) {
      conflict('EXCESS_QUANTITY', 'La cantidad supera el remanente de la reserva.');
    }
    const key = { organizationId, warehouseId: line.warehouseId, materialId: line.materialId };
    await inventory.postWorkMovement(tx, key, actorUserId, origin, {
      kind: input.action === 'consume' ? 'CONSUME' : 'RELEASE', amount, reservationId,
    });
    return;
  }

  if (input.action !== 'reserve' && input.action !== 'cancel') return;
  // Never parallelize these writes. The order of balance locks must agree across OTs and purchases.
  for (const line of lines) {
    const key = { organizationId, warehouseId: line.warehouseId, materialId: line.materialId };
    if (input.action === 'reserve') {
      const amount = line.quantity.minus(reserved(line));
      if (amount.isZero()) continue;
      try {
        await inventory.postWorkMovement(tx, key, actorUserId, origin, { kind: 'RESERVE', amount });
      } catch (error) {
        if (!(error instanceof ConflictException)) throw error;
        conflict('INSUFFICIENT_STOCK', 'Stock insuficiente. Revisá los faltantes por depósito.');
      }
    } else {
      for (const row of line.reservations) {
        await inventory.postWorkMovement(tx, key, actorUserId, origin, {
          kind: 'RELEASE', reservationId: row.id, amount: row.remaining,
        });
      }
    }
  }
}
