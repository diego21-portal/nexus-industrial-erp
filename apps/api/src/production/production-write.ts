import { NotFoundException } from '@nestjs/common';
import type { Prisma, WorkOrderStatus } from '../generated/prisma/client.js';
import { conflict } from '../work-orders/work-order-rules.js';

type Transaction = Prisma.TransactionClient;
type Order = { organizationId: string; id: string; maintenancePlanId: string | null };
export type ProductionCommand =
  | { action: 'schedule'; assetId: string; startsAt: string; endsAt: string }
  | { action: 'unschedule' }
  | { action: 'add-dependency' | 'remove-dependency'; predecessorId: string };

const maxPredecessors = 20;

// The command engine takes this lock before the OT row lock. All booking and graph
// writers share the key, so the checks and writes see one consistent order of changes.
export async function lockProduction(tx: Transaction, organizationId: string) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${'nexus/production/' + organizationId}, 0))`;
}

export async function releaseProductionBooking(tx: Transaction, organizationId: string, orderId: string) {
  const released = await tx.productionBooking.updateMany({
    where: { organizationId, orderId, releasedAt: null }, data: { releasedAt: new Date() },
  });
  return released.count;
}

async function reserve(tx: Transaction, order: Order, input: Extract<ProductionCommand, { action: 'schedule' }>) {
  const { organizationId, id: orderId, maintenancePlanId } = order;
  const { assetId } = input;
  const startsAt = new Date(input.startsAt);
  const endsAt = new Date(input.endsAt);
  const asset = await tx.asset.findUnique({
    where: { organizationId_id: { organizationId, id: assetId } }, select: { code: true },
  });
  if (!asset) throw new NotFoundException();
  if (maintenancePlanId) {
    const plan = await tx.maintenancePlan.findUniqueOrThrow({
      where: { organizationId_id: { organizationId, id: maintenancePlanId } }, select: { assetId: true },
    });
    if (plan.assetId !== assetId) {
      conflict('ASSET_MISMATCH', 'Reservá el equipo vinculado al plan preventivo de la orden.');
    }
  }
  const overlapping = await tx.productionBooking.findFirst({
    where: {
      organizationId, assetId, orderId: { not: orderId }, releasedAt: null,
      startsAt: { lt: endsAt }, endsAt: { gt: startsAt },
    },
    select: { orderId: true },
  });
  if (overlapping) conflict('SCHEDULE_OVERLAP', 'El equipo ya tiene una reserva que coincide con esta franja.');

  const [{ incompatible }] = await tx.$queryRaw<{ incompatible: boolean }[]>`
    SELECT EXISTS (
      SELECT 1 FROM production_dependencies d
      JOIN production_bookings b
        ON b.organization_id = d.organization_id AND b.order_id = d.predecessor_id
      WHERE d.organization_id = ${organizationId}::uuid AND d.order_id = ${orderId}::uuid
        AND b.released_at IS NULL AND b.ends_at > ${startsAt}
      UNION ALL
      SELECT 1 FROM production_dependencies d
      JOIN production_bookings b ON b.organization_id = d.organization_id AND b.order_id = d.order_id
      WHERE d.organization_id = ${organizationId}::uuid AND d.predecessor_id = ${orderId}::uuid
        AND b.released_at IS NULL AND b.starts_at < ${endsAt}
    ) AS incompatible
  `;
  if (incompatible) conflict('DEPENDENCY_TIME_CONFLICT', 'La franja altera el orden temporal de las dependencias.');

  const times = { assetId, startsAt, endsAt, releasedAt: null };
  await tx.productionBooking.upsert({
    where: { organizationId_orderId: { organizationId, orderId } },
    create: { organizationId, orderId, ...times }, update: times,
  });
  return `Equipo ${asset.code} · ${input.startsAt} a ${input.endsAt}`;
}

async function addDependency(tx: Transaction, order: Order, predecessorId: string) {
  const { organizationId, id: orderId } = order;
  if (predecessorId === orderId) conflict('DEPENDENCY_CYCLE', 'La orden no puede depender de sí misma.');

  // Take a share lock on the predecessor while checking its lifecycle state.
  const [predecessor] = await tx.$queryRaw<{ title: string; status: WorkOrderStatus }[]>`
    SELECT title, status::text AS status FROM work_orders
    WHERE organization_id = ${organizationId}::uuid AND id = ${predecessorId}::uuid
    FOR SHARE
  `;
  if (!predecessor) throw new NotFoundException();
  if (predecessor.status === 'CANCELADA') conflict('PREDECESSOR_CANCELLED', 'Elegí una orden anterior que siga vigente.');

  const key = { organizationId, orderId, predecessorId };
  const existing = await tx.productionDependency.findUnique({
    where: { organizationId_orderId_predecessorId: key }, select: { predecessorId: true },
  });
  if (existing) conflict('DEPENDENCY_ALREADY_EXISTS', 'La relación entre las órdenes ya está registrada.');
  if (await tx.productionDependency.count({ where: { organizationId, orderId } }) >= maxPredecessors) {
    conflict('DEPENDENCY_LIMIT', 'La orden admite hasta 20 dependencias directas.');
  }

  const [{ cycle }] = await tx.$queryRaw<{ cycle: boolean }[]>`
    WITH RECURSIVE ancestors(id) AS (
      SELECT ${predecessorId}::uuid
      UNION
      SELECT d.predecessor_id
      FROM production_dependencies d
      JOIN ancestors a ON a.id = d.order_id
      WHERE d.organization_id = ${organizationId}::uuid
    )
    SELECT EXISTS (SELECT 1 FROM ancestors WHERE id = ${orderId}::uuid) AS cycle
  `;
  if (cycle) conflict('DEPENDENCY_CYCLE', 'La relación crearía un ciclo entre las órdenes.');

  const [{ incompatible }] = await tx.$queryRaw<{ incompatible: boolean }[]>`
    SELECT EXISTS (
      SELECT 1 FROM production_bookings predecessor
      JOIN production_bookings successor ON successor.organization_id = predecessor.organization_id
      WHERE predecessor.organization_id = ${organizationId}::uuid
        AND predecessor.order_id = ${predecessorId}::uuid AND successor.order_id = ${orderId}::uuid
        AND predecessor.released_at IS NULL AND successor.released_at IS NULL
        AND predecessor.ends_at > successor.starts_at
    ) AS incompatible
  `;
  if (incompatible) conflict('DEPENDENCY_TIME_CONFLICT', 'La orden anterior debe terminar antes del inicio de esta franja.');

  await tx.productionDependency.create({ data: key });
  return `Orden anterior · ${predecessor.title}`;
}

async function removeDependency(tx: Transaction, order: Order, predecessorId: string) {
  const { organizationId, id: orderId } = order;
  const key = { organizationId, orderId, predecessorId };
  const dependency = await tx.productionDependency.findUnique({
    where: { organizationId_orderId_predecessorId: key }, select: { predecessor: { select: { title: true } } },
  });
  if (!dependency) conflict('DEPENDENCY_NOT_FOUND', 'La relación con la orden anterior no está registrada.');
  await tx.productionDependency.delete({ where: { organizationId_orderId_predecessorId: key } });
  return `Orden anterior desvinculada · ${dependency.predecessor.title}`;
}

export async function applyProductionCommand(tx: Transaction, order: Order, input: ProductionCommand): Promise<string> {
  switch (input.action) {
    case 'schedule':
      return reserve(tx, order, input);
    case 'unschedule': {
      const released = await releaseProductionBooking(tx, order.organizationId, order.id);
      if (!released) conflict('BOOKING_NOT_FOUND', 'La orden no tiene una franja activa para liberar.');
      return 'Franja liberada.';
    }
    case 'add-dependency':
      return addDependency(tx, order, input.predecessorId);
    case 'remove-dependency':
      return removeDependency(tx, order, input.predecessorId);
  }
}
