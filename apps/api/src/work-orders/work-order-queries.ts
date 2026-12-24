import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { Prisma, type OrganizationPermission } from '../generated/prisma/client.js';
import { effectiveOrganizationPermissions } from '../organizations/organization-permissions.js';
import { pageSize } from '../validation/input.js';
import { documentSummary } from './work-order-documents.js';
import { orderFilters } from './work-order-input.js';
import { allowedActions, visibleOrders } from './work-order-rules.js';

type Transaction = Prisma.TransactionClient;
export interface Access {
  organizationId: string;
  actorUserId: string;
  permissions: readonly OrganizationPermission[];
}

const displayName = { select: { user: { select: { displayName: true } } } };
const summarySelect = {
  id: true, title: true, priority: true, requester: true, status: true, version: true,
  plannedStart: true, plannedEnd: true, createdAt: true, assigneeId: true, assignee: displayName,
} satisfies Prisma.WorkOrderSelect;
type Summary = Prisma.WorkOrderGetPayload<{ select: typeof summarySelect }>;

function summary(order: Summary) {
  return {
    id: order.id, title: order.title, status: order.status, priority: order.priority,
    requester: order.requester, version: order.version, createdAt: order.createdAt.toISOString(),
    plannedStart: order.plannedStart?.toISOString().slice(0, 10) ?? null,
    plannedEnd: order.plannedEnd?.toISOString().slice(0, 10) ?? null,
    assigneeId: order.assigneeId, assigneeName: order.assignee?.user.displayName ?? null,
  };
}

export async function listOrders(tx: Transaction, access: Access, query: Record<string, unknown>) {
  const { organizationId, permissions, actorUserId } = access;
  const { page, status, search } = orderFilters(query);
  const where: Prisma.WorkOrderWhereInput = { organizationId, status, ...visibleOrders(permissions, actorUserId) };
  if (search) {
    const contains = search.replace(/[\\%_]/g, '\\$&');
    where.OR = [{ title: { contains, mode: 'insensitive' } }, { requester: { contains, mode: 'insensitive' } }];
  }
  const rows = await tx.workOrder.findMany({
    where, select: summarySelect, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    skip: (page - 1) * pageSize, take: pageSize + 1,
  });
  return { page, hasMore: rows.length > pageSize, orders: rows.slice(0, pageSize).map(summary) };
}

const materialFields = { id: true, sku: true, name: true, unit: true, isDivisible: true };
const warehouseFields = { id: true, code: true, name: true };

export async function catalog(tx: Transaction, { organizationId, permissions }: Access) {
  const planner = permissions.includes('WORK_ORDERS_PLAN');
  if (!planner && !permissions.includes('WORK_ORDERS_SUPERVISE')) throw new ForbiddenException();
  const operators = await tx.membership.findMany({
    where: { organizationId, revokedAt: null, OR: [
      { role: 'OWNER' }, { customRole: { permissions: { has: 'WORK_ORDERS_EXECUTE' } } },
    ] },
    select: { userId: true, ...displayName.select }, orderBy: [{ user: { displayName: 'asc' } }, { userId: 'asc' }],
  });
  return {
    operators: operators.map(({ userId, user }) => ({ userId, displayName: user.displayName })),
    materials: planner ? await tx.material.findMany({
      where: { organizationId }, select: materialFields, orderBy: { sku: 'asc' },
    }) : [],
    warehouses: planner ? await tx.warehouse.findMany({
      where: { organizationId }, select: warehouseFields, orderBy: { code: 'asc' },
    }) : [],
  };
}

// The same stable position order is used for reservation and cancellation.
export const lineSelection = {
  orderBy: [{ warehouseId: 'asc' }, { materialId: 'asc' }],
  include: {
    material: { select: materialFields }, warehouse: { select: warehouseFields },
    reservations: {
      where: { remaining: { gt: 0 } }, select: { id: true, remaining: true },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    },
  },
} satisfies Prisma.WorkOrder$linesArgs;

type Line = Prisma.WorkOrderLineGetPayload<typeof lineSelection>;
export function reserved(line: Line) {
  return line.reservations.reduce((sum, row) => sum.plus(row.remaining), new Prisma.Decimal(0));
}

export function materialState(lines: Line[]) {
  return {
    complete: lines.every((line) => reserved(line).eq(line.quantity)),
    hasOpen: lines.some((line) => line.reservations.length > 0),
  };
}

export async function getDetail(tx: Transaction, access: Access, id: string) {
  const { organizationId, actorUserId, permissions } = access;
  const order = await tx.workOrder.findFirst({
    where: { organizationId, id, ...visibleOrders(permissions, actorUserId) },
    include: {
      assignee: { select: {
        ...displayName.select, revokedAt: true, role: true, customRole: { select: { permissions: true } },
      } },
      lines: lineSelection,
      maintenancePlan: { select: {
        id: true, title: true, instructions: true, asset: { select: { id: true, code: true, name: true } },
      } },
      documents: {
        orderBy: { documentId: 'asc' },
        select: { revision: { select: { id: true, documentId: true, number: true,
          document: { select: { code: true, name: true } },
        } } },
      },
      events: {
        orderBy: { version: 'asc' },
        include: {
          actor: displayName, assignee: displayName,
          movements: {
            select: { id: true, materialId: true, warehouseId: true, kind: true, quantity: true, reservationId: true },
            orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
          },
        },
      },
    },
  });
  if (!order) throw new NotFoundException();
  const canViewStock = permissions.includes('WORK_ORDERS_PLAN') || permissions.includes('INVENTORY_READ');
  const balances = canViewStock && order.lines.length ? await tx.stockBalance.findMany({
    where: { organizationId, OR: order.lines.map(({ materialId, warehouseId }) => ({ materialId, warehouseId })) },
  }) : [];
  const assigneeActive = order.assignee?.revokedAt === null &&
    effectiveOrganizationPermissions(order.assignee).includes('WORK_ORDERS_EXECUTE');
  const readiness = { ...materialState(order.lines), assigneeActive };
  const consumed = new Map<string, Prisma.Decimal>();
  for (const event of order.events) {
    for (const movement of event.movements) {
      if (movement.kind !== 'CONSUME') continue;
      const key = movement.materialId + '/' + movement.warehouseId;
      consumed.set(key, (consumed.get(key) ?? new Prisma.Decimal(0)).plus(movement.quantity));
    }
  }
  const origin = order.maintenancePlan;
  return {
    maintenance: origin && order.maintenanceDueDate ? {
      planId: origin.id, planTitle: origin.title, instructions: origin.instructions,
      assetId: origin.asset.id, assetCode: origin.asset.code, assetName: origin.asset.name,
      dueDate: order.maintenanceDueDate.toISOString().slice(0, 10),
    } : null,
    documents: order.documents.map(({ revision }) => documentSummary(revision)),
    ...summary(order), scope: order.scope, materialNeeds: order.materialNeeds, assigneeActive,
    allowedActions: allowedActions(permissions, actorUserId, order, readiness),
    lines: order.lines.map((line) => {
      const { material, warehouse, quantity, reservations } = line;
      const balance = balances.find((row) => row.materialId === material.id && row.warehouseId === warehouse.id);
      const available = balance ? balance.physical.minus(balance.reserved) : new Prisma.Decimal(0);
      const held = reserved(line);
      return {
        material, warehouse, quantity: quantity.toFixed(3), reserved: held.toFixed(3),
        consumed: consumed.get(material.id + '/' + warehouse.id)?.toFixed(3) ?? '0.000',
        available: canViewStock ? available.toFixed(3) : null,
        shortage: canViewStock && order.status === 'ASIGNADA'
          ? Prisma.Decimal.max(0, quantity.minus(held).minus(available)).toFixed(3) : null,
        reservations: reservations.map((row) => ({ id: row.id, remaining: row.remaining.toFixed(3) })),
      };
    }),
    events: order.events.map((event) => ({
      version: event.version, action: event.action, actorUserId: event.actorUserId,
      actorName: event.actor.user.displayName, createdAt: event.createdAt.toISOString(),
      assigneeName: event.assignee?.user.displayName ?? null, note: event.note,
      fromStatus: event.fromStatus, toStatus: event.toStatus,
      movements: event.movements.map((row) => ({ ...row, quantity: row.quantity.toFixed(3) })),
    })),
  };
}
