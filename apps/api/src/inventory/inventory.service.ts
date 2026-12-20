import { randomUUID } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { DatabaseService } from '../database/database.service.js';
import { Prisma, type StockMovement } from '../generated/prisma/client.js';
import { pageNumber, pageSize } from '../validation/input.js';
import { activePermissions } from '../organizations/membership-access.js';
import {
  manualMovementInput,
  materialInput,
  reserveCommand,
  settleCommand,
  warehouseInput,
  type ReserveInput,
  type SettleInput,
  type StockCommand,
} from './inventory-input.js';

type InventoryPermission = 'INVENTORY_READ' | 'INVENTORY_MANAGE';

interface StockKey {
  organizationId: string;
  materialId: string;
  warehouseId: string;
}

type WorkOrigin = { orderId: string; eventId: string };
type WorkMovement = { amount: Prisma.Decimal } & (
  | { kind: 'RESERVE' }
  | { kind: 'CONSUME' | 'RELEASE'; reservationId: string }
);

const movementEffects = {
  IN: { physical: 1, reserved: 0 },
  OUT: { physical: -1, reserved: 0 },
  RESERVE: { physical: 0, reserved: 1 },
  CONSUME: { physical: -1, reserved: -1 },
  RELEASE: { physical: 0, reserved: -1 },
} as const;

function movementResponse(movement: StockMovement) {
  return {
    id: movement.id,
    materialId: movement.materialId,
    warehouseId: movement.warehouseId,
    actorUserId: movement.actorUserId,
    kind: movement.kind,
    quantity: movement.quantity.toFixed(3),
    physicalDelta: movement.physicalDelta.toFixed(3),
    reservedDelta: movement.reservedDelta.toFixed(3),
    reason: movement.reason,
    requestId: movement.requestId,
    reservationId: movement.reservationId,
    createdAt: movement.createdAt.toISOString(),
  };
}

function isUniqueConflict(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';
}

@Injectable()
export class InventoryService {
  constructor(private readonly database: DatabaseService) {}

  listMaterials(actorUserId: string, organizationId: string) {
    return this.withAccess(actorUserId, organizationId, 'INVENTORY_READ', (transaction) =>
      transaction.material.findMany({ where: { organizationId }, orderBy: { sku: 'asc' } }),
    );
  }

  async createMaterial(actorUserId: string, organizationId: string, body: unknown) {
    try {
      return await this.withAccess(actorUserId, organizationId, 'INVENTORY_MANAGE', (transaction) =>
        transaction.material.create({ data: { ...materialInput(body), organizationId } }),
      );
    } catch (error) {
      if (isUniqueConflict(error)) throw new ConflictException('Ya existe un material con ese SKU.');
      throw error;
    }
  }

  listWarehouses(actorUserId: string, organizationId: string) {
    return this.withAccess(actorUserId, organizationId, 'INVENTORY_READ', (transaction) =>
      transaction.warehouse.findMany({ where: { organizationId }, orderBy: { code: 'asc' } }),
    );
  }

  async createWarehouse(actorUserId: string, organizationId: string, body: unknown) {
    try {
      return await this.withAccess(actorUserId, organizationId, 'INVENTORY_MANAGE', (transaction) =>
        transaction.warehouse.create({ data: { ...warehouseInput(body), organizationId } }),
      );
    } catch (error) {
      if (isUniqueConflict(error)) throw new ConflictException('Ya existe un depósito con ese código.');
      throw error;
    }
  }

  listBalances(actorUserId: string, organizationId: string, page?: unknown) {
    return this.withAccess(actorUserId, organizationId, 'INVENTORY_READ', async (transaction) => {
      const rows = await transaction.stockBalance.findMany({
        where: { organizationId },
        select: { materialId: true, warehouseId: true, physical: true, reserved: true },
        orderBy: [{ materialId: 'asc' }, { warehouseId: 'asc' }],
        // v0.5 clients use the whole snapshot. Paging is opt-in.
        ...(page === undefined ? {} : { skip: (pageNumber(page) - 1) * pageSize, take: pageSize }),
      });
      return rows.map(({ materialId, warehouseId, physical, reserved }) => ({
        materialId,
        warehouseId,
        physical: physical.toFixed(3),
        reserved: reserved.toFixed(3),
        available: physical.minus(reserved).toFixed(3),
      }));
    });
  }

  listMovements(actorUserId: string, organizationId: string) {
    return this.withAccess(actorUserId, organizationId, 'INVENTORY_READ', async (transaction) => {
      const rows = await transaction.stockMovement.findMany({
        where: { organizationId },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: 50,
      });
      return rows.map(movementResponse);
    });
  }

  recordMovement(actorUserId: string, organizationId: string, body: unknown) {
    return this.applyMovement(actorUserId, organizationId, manualMovementInput(body));
  }

  reserve(actorUserId: string, organizationId: string, input: ReserveInput) {
    return this.applyMovement(actorUserId, organizationId, reserveCommand(input));
  }

  consume(actorUserId: string, organizationId: string, input: SettleInput) {
    return this.applyMovement(actorUserId, organizationId, settleCommand('CONSUME', input));
  }

  release(actorUserId: string, organizationId: string, input: SettleInput) {
    return this.applyMovement(actorUserId, organizationId, settleCommand('RELEASE', input));
  }

  async receivePurchaseLine(
    transaction: Prisma.TransactionClient,
    key: StockKey,
    actorUserId: string,
    line: { quantity: string; reason: string; requestId: string },
  ): Promise<StockMovement> {
    const command = manualMovementInput({
      materialId: key.materialId,
      warehouseId: key.warehouseId,
      kind: 'IN',
      ...line,
    });
    const { isDivisible } = await this.stockPosition(transaction, key.organizationId, command);
    this.requireDivisibleQuantity(isDivisible, command.amount);
    await this.lockBalance(transaction, key, true);
    return this.commitMovement(transaction, key, actorUserId, command, null);
  }

  // The caller holds the OT lock and has verified the assignment, permission and version.
  // Use one movement UUID per line, all tied to the same immutable command receipt.
  async postWorkMovement(
    transaction: Prisma.TransactionClient,
    key: StockKey,
    actorUserId: string,
    origin: WorkOrigin,
    movement: WorkMovement,
  ) {
    const input = { quantity: movement.amount.toFixed(3), requestId: randomUUID() };
    const command = movement.kind === 'RESERVE'
      ? reserveCommand({ ...input, materialId: key.materialId, warehouseId: key.warehouseId })
      : settleCommand(movement.kind, { ...input, reservationId: movement.reservationId });
    const material = await transaction.material.findFirst({
      where: { organizationId: key.organizationId, id: key.materialId },
      select: { isDivisible: true },
    });
    if (!material) throw new NotFoundException('Material no encontrado.');
    this.requireDivisibleQuantity(material.isDivisible, command.amount);
    if (!await this.lockBalance(transaction, key, false)) {
      throw new ConflictException('El stock disponible es insuficiente para esta operación.');
    }
    const reservationId = movement.kind === 'RESERVE' ? null : movement.reservationId;
    return this.commitMovement(transaction, key, actorUserId, command, reservationId, origin);
  }

  private requireDivisibleQuantity(isDivisible: boolean, amount: Prisma.Decimal) {
    if (!isDivisible && !amount.isInteger()) {
      throw new BadRequestException('La unidad de este material solo admite cantidades enteras.');
    }
  }

  private async withAccess<T>(
    actorUserId: string,
    organizationId: string,
    permission: InventoryPermission,
    operation: (transaction: Prisma.TransactionClient) => Promise<T>,
  ): Promise<T> {
    const writing = permission === 'INVENTORY_MANAGE';
    return this.database.getClient().$transaction(async (transaction) => {
      const permissions = await activePermissions(transaction, organizationId, actorUserId, writing ? 'write' : 'read');
      if (!permissions) throw new NotFoundException('Organización no encontrada.');
      if (!permissions.includes(permission)) {
        throw new ForbiddenException('Tu membresía no tiene permiso para esta operación de inventario.');
      }
      return operation(transaction);
    }, { isolationLevel: writing ? 'ReadCommitted' : 'RepeatableRead' });
  }

  private async applyMovement(actorUserId: string, organizationId: string, command: StockCommand) {
    try {
      const movement = await this.withAccess(actorUserId, organizationId, 'INVENTORY_MANAGE', async (transaction) => {
        const { key, reservationId, isDivisible } = await this.stockPosition(transaction, organizationId, command);
        const balanceExists = await this.lockBalance(transaction, key, command.kind === 'IN');
        const replay = await this.findReplay(transaction, actorUserId, organizationId, command);
        if (replay) return replay;
        this.requireDivisibleQuantity(isDivisible, command.amount);
        if (!balanceExists) throw new ConflictException('El stock disponible es insuficiente para esta operación.');
        return this.commitMovement(transaction, key, actorUserId, command, reservationId);
      });
      return movementResponse(movement);
    } catch (error) {
      if (!isUniqueConflict(error)) throw error;
      // A competing request on another balance can win the scoped idempotency key.
      // By this point the failed transaction has rolled its stock changes back.
      const replay = await this.withAccess(actorUserId, organizationId, 'INVENTORY_MANAGE', (transaction) =>
        this.findReplay(transaction, actorUserId, organizationId, command),
      );
      if (!replay) throw error;
      return movementResponse(replay);
    }
  }

  private async commitMovement(
    transaction: Prisma.TransactionClient,
    key: StockKey,
    actorUserId: string,
    command: StockCommand,
    reservationId: string | null,
    origin?: WorkOrigin,
  ) {
    if (reservationId !== null) {
      const changed = await transaction.stockReservation.updateMany({
        where: { ...key, id: reservationId, workOrderId: origin?.orderId ?? null, remaining: { gte: command.amount } },
        data: { remaining: { decrement: command.amount } },
      });
      if (changed.count !== 1) throw new ConflictException('La cantidad supera el remanente de la reserva.');
    }

    const { physical, reserved } = movementEffects[command.kind];
    const physicalDelta = command.amount.mul(physical);
    const reservedDelta = command.amount.mul(reserved);
    await this.applyBalance(transaction, key, physicalDelta, reservedDelta);

    const reservation = command.kind === 'RESERVE'
      ? await transaction.stockReservation.create({
        data: { ...key, quantity: command.amount, remaining: command.amount, workOrderId: origin?.orderId },
        select: { id: true },
      })
      : null;
    return transaction.stockMovement.create({
      data: {
        ...key,
        actorUserId,
        kind: command.kind,
        quantity: command.amount,
        physicalDelta,
        reservedDelta,
        reason: origin ? 'OT ' + origin.orderId : command.reason,
        workOrderEventId: origin?.eventId,
        requestId: command.requestId,
        reservationId: reservation?.id ?? reservationId,
      },
    });
  }

  private async stockPosition(transaction: Prisma.TransactionClient, organizationId: string, command: StockCommand) {
    let materialId: string;
    let warehouseId: string;
    let reservationId: string | null = null;
    if ('reservationId' in command) {
      const reservation = await transaction.stockReservation.findFirst({
        where: { organizationId, id: command.reservationId, workOrderId: null },
        select: { id: true, materialId: true, warehouseId: true },
      });
      if (!reservation) throw new NotFoundException('Reserva no encontrada.');
      ({ materialId, warehouseId, id: reservationId } = reservation);
    } else {
      ({ materialId, warehouseId } = command);
      const warehouse = await transaction.warehouse.findFirst({
        where: { organizationId, id: warehouseId },
        select: { id: true },
      });
      if (!warehouse) throw new NotFoundException('Depósito no encontrado.');
    }

    const material = await transaction.material.findFirst({
      where: { organizationId, id: materialId },
      select: { isDivisible: true },
    });
    if (!material) throw new NotFoundException('Material no encontrado.');
    return { key: { organizationId, materialId, warehouseId }, reservationId, isDivisible: material.isDivisible };
  }

  private async lockBalance(transaction: Prisma.TransactionClient, key: StockKey, create: boolean) {
    const { organizationId, materialId, warehouseId } = key;
    if (create) {
      await transaction.$executeRaw`
        INSERT INTO stock_balances (organization_id, material_id, warehouse_id)
        VALUES (${organizationId}::uuid, ${materialId}::uuid, ${warehouseId}::uuid)
        ON CONFLICT (organization_id, material_id, warehouse_id) DO NOTHING
      `;
    }
    // All changes to a position serialize on this row, including replays and settlements.
    const [balance] = await transaction.$queryRaw<{ material_id: string }[]>`
      SELECT material_id FROM stock_balances
      WHERE organization_id = ${organizationId}::uuid
        AND material_id = ${materialId}::uuid
        AND warehouse_id = ${warehouseId}::uuid
      FOR UPDATE
    `;
    return balance !== undefined;
  }

  private async applyBalance(
    transaction: Prisma.TransactionClient,
    key: StockKey,
    physicalDelta: Prisma.Decimal,
    reservedDelta: Prisma.Decimal,
  ) {
    const { organizationId, materialId, warehouseId } = key;
    const changed = await transaction.$executeRaw`
      UPDATE stock_balances
      SET physical = physical + ${physicalDelta}::numeric, reserved = reserved + ${reservedDelta}::numeric
      WHERE organization_id = ${organizationId}::uuid
        AND material_id = ${materialId}::uuid
        AND warehouse_id = ${warehouseId}::uuid
        AND reserved + ${reservedDelta}::numeric >= 0
        AND physical + ${physicalDelta}::numeric >= reserved + ${reservedDelta}::numeric
        AND physical + ${physicalDelta}::numeric <= 999999999999999.999
    `;
    if (changed !== 1) {
      if (physicalDelta.gt(0)) throw new ConflictException('La entrada supera el máximo de stock admitido.');
      throw new ConflictException('El stock disponible es insuficiente para esta operación.');
    }
  }

  private async findReplay(
    transaction: Prisma.TransactionClient,
    actorUserId: string,
    organizationId: string,
    command: StockCommand,
  ) {
    const previous = await transaction.stockMovement.findUnique({
      where: { organizationId_actorUserId_requestId: { organizationId, actorUserId, requestId: command.requestId } },
    });
    if (!previous) return null;
    const samePosition = 'reservationId' in command
      ? previous.reservationId === command.reservationId
      : previous.materialId === command.materialId && previous.warehouseId === command.warehouseId;
    if (!samePosition || previous.kind !== command.kind || !previous.quantity.eq(command.amount)
      || previous.reason !== command.reason) {
      throw new ConflictException('El identificador de solicitud ya corresponde a otro movimiento.');
    }
    return previous;
  }
}
