import { NotFoundException } from '@nestjs/common';
import type { Prisma } from '../generated/prisma/client.js';
import { pageSize } from '../validation/input.js';
import type { Access } from '../work-orders/work-order-queries.js';
import { visibleOrders } from '../work-orders/work-order-rules.js';
import { assetFilters, dayString, detailPages } from './maintenance-input.js';

type Transaction = Prisma.TransactionClient;

const assetFields = { id: true, code: true, name: true, location: true };
export const planFields = {
  id: true, title: true, instructions: true, priority: true, intervalDays: true, nextDueDate: true, active: true,
} satisfies Prisma.MaintenancePlanSelect;
type SelectedPlan = Prisma.MaintenancePlanGetPayload<{ select: typeof planFields }>;

export function planResponse({ id, title, instructions, priority, intervalDays, nextDueDate, active }: SelectedPlan) {
  return { id, title, instructions, priority, intervalDays, nextDueDate: dayString(nextDueDate), active };
}

function pagination(page: number) {
  return { skip: (page - 1) * pageSize, take: pageSize + 1 };
}

function paged<T>(page: number, rows: T[]) {
  return { page, hasMore: rows.length > pageSize, items: rows.slice(0, pageSize) };
}

export async function listAssets(tx: Transaction, organizationId: string, query: Record<string, unknown>) {
  const { search, page } = assetFilters(query);
  const filter = search ? { contains: search, mode: 'insensitive' as const } : undefined;
  const rows = await tx.asset.findMany({
    where: {
      organizationId, ...(filter ? { OR: [{ code: filter }, { name: filter }, { location: filter }] } : {}),
    },
    select: assetFields, orderBy: [{ code: 'asc' }, { id: 'asc' }], ...pagination(page),
  });
  const { items: assets, hasMore } = paged(page, rows);
  return { page, hasMore, assets };
}

export async function getAsset(tx: Transaction, organizationId: string, id: string) {
  const asset = await tx.asset.findUnique({
    where: { organizationId_id: { organizationId, id } }, select: assetFields,
  });
  if (!asset) throw new NotFoundException();
  return asset;
}

export async function lockPlan(tx: Transaction, organizationId: string, id: string) {
  const [row] = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM maintenance_plans WHERE organization_id = ${organizationId}::uuid AND id = ${id}::uuid FOR UPDATE
  `;
  if (!row) throw new NotFoundException();
  return tx.maintenancePlan.findUniqueOrThrow({ where: { organizationId_id: { organizationId, id } } });
}

async function history(tx: Transaction, { organizationId, actorUserId, permissions }: Access, assetId: string, page: number) {
  if (!permissions.includes('WORK_ORDERS_READ') && !permissions.includes('WORK_ORDERS_EXECUTE')) return null;
  const entries = await tx.workOrder.findMany({
    where: {
      organizationId, maintenancePlan: { organizationId, assetId }, ...visibleOrders(permissions, actorUserId),
    },
    select: { id: true, title: true, status: true, maintenanceDueDate: true },
    orderBy: [{ maintenanceDueDate: 'desc' }, { id: 'desc' }], ...pagination(page),
  });
  const { items, hasMore } = paged(page, entries);
  const closures = items.length ? await tx.workOrderEvent.findMany({
    where: { organizationId, orderId: { in: items.map(({ id }) => id) }, action: 'close' },
    select: { orderId: true, createdAt: true, note: true },
  }) : [];
  const byId = new Map(closures.map((event) => [event.orderId, event]));
  return {
    page, hasMore,
    items: items.map(({ id, title, status, maintenanceDueDate }) => {
      if (!maintenanceDueDate) throw new Error('A preventive order must have a due date.');
      const closure = byId.get(id);
      return {
        orderId: id, title, status, dueDate: dayString(maintenanceDueDate),
        completedAt: closure?.createdAt.toISOString() ?? null, conformity: closure?.note ?? null,
      };
    }),
  };
}

export async function assetDetail(tx: Transaction, access: Access, id: string, query: Record<string, unknown>) {
  const { organizationId } = access;
  const { planPage, historyPage } = detailPages(query);
  const asset = await getAsset(tx, organizationId, id);
  const rows = await tx.maintenancePlan.findMany({
    where: { organizationId, assetId: id }, select: planFields,
    orderBy: [{ active: 'desc' }, { nextDueDate: 'asc' }, { id: 'asc' }], ...pagination(planPage),
  });
  return {
    asset, today: dayString(new Date()), plans: paged(planPage, rows.map(planResponse)),
    history: await history(tx, access, id, historyPage),
  };
}
