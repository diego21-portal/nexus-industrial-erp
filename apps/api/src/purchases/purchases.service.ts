import { createHash, randomUUID } from 'node:crypto';
import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { DatabaseService } from '../database/database.service.js';
import { Prisma, type OrganizationPermission, type PurchaseOrderStatus } from '../generated/prisma/client.js';
import { InventoryService } from '../inventory/inventory.service.js';
import { effectiveOrganizationPermissions } from '../organizations/organization-permissions.js';
import { assertEmptyInput, limitInput, orderInput, reasonInput, receiptInput, supplierInput } from './purchases-input.js';
import {
  detailResponse, limitResponse, orderResponse, purchaseDetailInclude, purchaseOrderInclude,
  purchaseReceiptInclude, receiptResponse, supplierResponse, type OrderWithLines,
} from './purchases-response.js';

type Transaction = Prisma.TransactionClient;
type PurchasePermission = Extract<OrganizationPermission, 'PURCHASES_READ' | 'PURCHASES_MANAGE'
  | 'PURCHASES_APPROVE' | 'PURCHASES_RECEIVE'>;
type PurchaseAccess = PurchasePermission | 'OWNER';
type OrderInput = ReturnType<typeof orderInput>;
type ReceiptInput = ReturnType<typeof receiptInput>;

function isUniqueConflict(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';
}

function assertState(status: PurchaseOrderStatus, ...states: PurchaseOrderStatus[]) {
  if (!states.includes(status)) throw new ConflictException('El estado de la orden impide esta operación.');
}

function assertCreator(order: OrderWithLines, userId: string) {
  if (order.createdByUserId !== userId) {
    throw new ForbiddenException('Solo quien creó el borrador puede modificarlo o cancelarlo.');
  }
}

function requirePermission(permissions: readonly OrganizationPermission[], permission: PurchasePermission) {
  if (!permissions.includes(permission)) {
    throw new ForbiddenException('Tu membresía no tiene permiso para esta operación de compras.');
  }
}

@Injectable()
export class PurchasesService {
  constructor(
    private readonly database: DatabaseService,
    private readonly inventory: InventoryService,
  ) {}

  listSuppliers(actorUserId: string, organizationId: string) {
    return this.withAccess(actorUserId, organizationId, 'PURCHASES_READ', 'read', async (transaction) => {
      const suppliers = await transaction.supplier.findMany({ where: { organizationId }, orderBy: { code: 'asc' } });
      return suppliers.map(supplierResponse);
    });
  }

  async createSupplier(actorUserId: string, organizationId: string, body: unknown) {
    const input = supplierInput(body);
    try {
      return await this.withAccess(actorUserId, organizationId, 'PURCHASES_MANAGE', 'write', async (transaction) => {
        const supplier = await transaction.supplier.create({ data: { ...input, organizationId } });
        return supplierResponse(supplier);
      });
    } catch (error) {
      if (isUniqueConflict(error)) throw new ConflictException('Ya existe un proveedor con ese código.');
      throw error;
    }
  }

  catalog(actorUserId: string, organizationId: string) {
    return this.withAccess(actorUserId, organizationId, 'PURCHASES_READ', 'read', async (transaction) => {
      const materials = await transaction.material.findMany({
        where: { organizationId },
        orderBy: { sku: 'asc' },
        select: { id: true, sku: true, name: true, unit: true, isDivisible: true },
      });
      const warehouses = await transaction.warehouse.findMany({
        where: { organizationId },
        orderBy: { code: 'asc' },
        select: { id: true, code: true, name: true },
      });
      return { materials, warehouses };
    });
  }

  listOrders(actorUserId: string, organizationId: string) {
    return this.withAccess(actorUserId, organizationId, 'PURCHASES_READ', 'read', async (transaction) => {
      const orders = await transaction.purchaseOrder.findMany({
        where: { organizationId },
        include: purchaseOrderInclude,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      });
      return orders.map(orderResponse);
    });
  }

  getOrder(actorUserId: string, organizationId: string, orderId: string) {
    return this.withAccess(actorUserId, organizationId, 'PURCHASES_READ', 'read', async (transaction) => {
      const order = await transaction.purchaseOrder.findFirst({
        where: { id: orderId, organizationId },
        include: purchaseDetailInclude,
      });
      if (!order) throw new NotFoundException('Orden de compra no encontrada.');
      return detailResponse(order);
    });
  }

  createOrder(actorUserId: string, organizationId: string, body: unknown) {
    const input = orderInput(body);
    return this.withAccess(actorUserId, organizationId, 'PURCHASES_MANAGE', 'write', async (transaction) => {
      await this.validateOrderReferences(transaction, organizationId, input);
      const { id } = await transaction.purchaseOrder.create({
        data: { organizationId, supplierId: input.supplierId, createdByUserId: actorUserId, total: input.total },
        select: { id: true },
      });
      await this.insertLines(transaction, organizationId, id, input.lines);
      await transaction.purchaseOrderEvent.create({
        data: { organizationId, orderId: id, actorUserId, toStatus: 'BORRADOR' },
      });
      return orderResponse(await this.findOrder(transaction, organizationId, id));
    });
  }

  updateOrder(actorUserId: string, organizationId: string, orderId: string, body: unknown) {
    const input = orderInput(body);
    return this.withAccess(actorUserId, organizationId, 'PURCHASES_MANAGE', 'write', async (transaction) => {
      const order = await this.lockOrder(transaction, organizationId, orderId);
      assertState(order.status, 'BORRADOR');
      assertCreator(order, actorUserId);
      await this.validateOrderReferences(transaction, organizationId, input);
      await transaction.purchaseOrderLine.deleteMany({ where: { organizationId, orderId: order.id } });
      await this.insertLines(transaction, organizationId, order.id, input.lines);
      const updated = await transaction.purchaseOrder.update({
        where: { id: order.id, organizationId },
        data: { supplierId: input.supplierId, total: input.total },
        include: purchaseOrderInclude,
      });
      return orderResponse(updated);
    });
  }

  submit(actorUserId: string, organizationId: string, orderId: string, body: unknown) {
    assertEmptyInput(body);
    return this.withAccess(actorUserId, organizationId, 'PURCHASES_MANAGE', 'write', async (transaction) => {
      const order = await this.lockOrder(transaction, organizationId, orderId);
      assertState(order.status, 'BORRADOR');
      if (order.lines.length === 0) throw new BadRequestException('Agregá al menos un renglón antes de enviar la orden.');
      return orderResponse(await this.setStatus(transaction, order, actorUserId, 'PENDIENTE'));
    });
  }

  approve(actorUserId: string, organizationId: string, orderId: string, body: unknown) {
    assertEmptyInput(body);
    return this.decide(actorUserId, organizationId, orderId, 'APROBADA', null);
  }

  reject(actorUserId: string, organizationId: string, orderId: string, body: unknown) {
    return this.decide(actorUserId, organizationId, orderId, 'RECHAZADA', reasonInput(body));
  }

  cancel(actorUserId: string, organizationId: string, orderId: string, body: unknown) {
    const reason = reasonInput(body);
    return this.withAccess(actorUserId, organizationId, 'PURCHASES_READ', 'write', async (transaction, permissions) => {
      const order = await this.lockOrder(transaction, organizationId, orderId);
      assertState(order.status, 'BORRADOR', 'PENDIENTE', 'APROBADA');
      if (order.status === 'BORRADOR') {
        requirePermission(permissions, 'PURCHASES_MANAGE');
        assertCreator(order, actorUserId);
      } else {
        requirePermission(permissions, 'PURCHASES_APPROVE');
      }
      return orderResponse(await this.setStatus(transaction, order, actorUserId, 'CANCELADA', reason));
    });
  }

  listLimits(actorUserId: string, organizationId: string) {
    return this.withAccess(actorUserId, organizationId, 'OWNER', 'read', async (transaction) => {
      const limits = await transaction.purchaseApprovalLimit.findMany({
        where: { organizationId }, orderBy: { userId: 'asc' },
      });
      return limits.map(limitResponse);
    });
  }

  updateLimit(actorUserId: string, organizationId: string, subjectUserId: string, body: unknown) {
    const maxAmount = limitInput(body);
    return this.withAccess(actorUserId, organizationId, 'OWNER', 'write', async (transaction) => {
      await this.lockMembership(transaction, organizationId, subjectUserId);
      await transaction.$executeRaw`
        INSERT INTO purchase_approval_limits (organization_id, user_id, max_amount, changed_by_user_id)
        VALUES (${organizationId}::uuid, ${subjectUserId}::uuid, ${maxAmount}::numeric, ${actorUserId}::uuid)
        ON CONFLICT (organization_id, user_id) DO UPDATE
        SET max_amount = EXCLUDED.max_amount, changed_by_user_id = EXCLUDED.changed_by_user_id, updated_at = clock_timestamp()
      `;
      return limitResponse({ userId: subjectUserId.toLowerCase(), maxAmount });
    });
  }

  async receive(actorUserId: string, organizationId: string, orderId: string, body: unknown) {
    const input = receiptInput(body);
    const payloadHash = createHash('sha256').update(JSON.stringify({ orderId: orderId.toLowerCase(), ...input })).digest('hex');
    try {
      return await this.withAccess(actorUserId, organizationId, 'PURCHASES_RECEIVE', 'write', async (transaction) => {
        const order = await this.lockOrder(transaction, organizationId, orderId);
        const replay = await this.findReceipt(transaction, organizationId, actorUserId, input.requestId, payloadHash);
        if (replay) return receiptResponse(replay);
        assertState(order.status, 'APROBADA', 'PARCIAL');
        return this.recordReceipt(transaction, order, actorUserId, input, payloadHash);
      });
    } catch (error) {
      if (!isUniqueConflict(error)) throw error;
      // Another order can win the same scoped request key while this transaction is waiting.
      const replay = await this.withAccess(actorUserId, organizationId, 'PURCHASES_RECEIVE', 'write', (transaction) =>
        this.findReceipt(transaction, organizationId, actorUserId, input.requestId, payloadHash),
      );
      if (!replay) throw error;
      return receiptResponse(replay);
    }
  }

  private async recordReceipt(
    transaction: Transaction,
    order: OrderWithLines,
    actorUserId: string,
    input: ReceiptInput,
    payloadHash: string,
  ) {
    const { organizationId, id: orderId } = order;
    const warehouse = await transaction.warehouse.findFirst({
      where: { id: input.warehouseId, organizationId },
      select: { id: true },
    });
    if (!warehouse) throw new NotFoundException('Depósito no encontrado.');

    const orderLines = new Map(order.lines.map((line) => [line.id, line]));
    const receipts = input.lines.map(({ orderLineId, quantity }) => {
      const line = orderLines.get(orderLineId);
      if (!line) throw new NotFoundException('Renglón de compra no encontrado.');
      const resultingQuantity = line.receivedQuantity.plus(quantity);
      if (resultingQuantity.gt(line.quantity)) throw new ConflictException('La cantidad supera el pendiente del renglón.');
      return { orderLineId, materialId: line.materialId, quantity, resultingQuantity };
    });
    const resultingQuantities = new Map(receipts.map(({ orderLineId, resultingQuantity }) => [orderLineId, resultingQuantity]));
    const complete = order.lines.every((line) => (resultingQuantities.get(line.id) ?? line.receivedQuantity).eq(line.quantity));
    const orderStatus = complete ? 'RECIBIDA' : 'PARCIAL';
    const { id: receiptId } = await transaction.purchaseReceipt.create({
      data: {
        organizationId, orderId, actorUserId, warehouseId: warehouse.id,
        reference: input.reference, requestId: input.requestId, payloadHash, orderStatus,
      },
      select: { id: true },
    });

    // Receipts on different orders may touch the same stock positions. Always lock by material ID.
    receipts.sort((left, right) => left.materialId.localeCompare(right.materialId));
    for (const { orderLineId, materialId, quantity, resultingQuantity } of receipts) {
      const movement = await this.inventory.receivePurchaseLine(
        transaction, { organizationId, materialId, warehouseId: warehouse.id }, actorUserId,
        { quantity, reason: 'Recepción de compra ' + receiptId, requestId: randomUUID() },
      );
      await transaction.purchaseReceiptLine.create({
        data: { organizationId, orderId, receiptId, orderLineId, quantity, stockMovementId: movement.id },
      });
      await transaction.purchaseOrderLine.update({
        where: { id: orderLineId, organizationId, orderId },
        data: { receivedQuantity: resultingQuantity },
      });
    }

    await this.setStatus(transaction, order, actorUserId, orderStatus);
    return receiptResponse(await transaction.purchaseReceipt.findUniqueOrThrow({
      where: { id: receiptId, organizationId },
      include: purchaseReceiptInclude,
    }));
  }

  private async findReceipt(
    transaction: Transaction, organizationId: string, actorUserId: string, requestId: string, payloadHash: string,
  ) {
    const receipt = await transaction.purchaseReceipt.findUnique({
      where: { organizationId_actorUserId_requestId: { organizationId, actorUserId, requestId } },
      include: purchaseReceiptInclude,
    });
    if (receipt && receipt.payloadHash !== payloadHash) {
      throw new ConflictException('El identificador de solicitud ya corresponde a otra recepción.');
    }
    return receipt;
  }

  private decide(
    actorUserId: string, organizationId: string, orderId: string, status: 'APROBADA' | 'RECHAZADA', reason: string | null,
  ) {
    return this.withAccess(actorUserId, organizationId, 'PURCHASES_APPROVE', 'write', async (transaction) => {
      const order = await this.lockOrder(transaction, organizationId, orderId);
      assertState(order.status, 'PENDIENTE');
      if (order.createdByUserId === actorUserId) {
        throw new ForbiddenException('Quien creó la orden no puede decidir su aprobación.');
      }
      const [limit] = await transaction.$queryRaw<{ maxAmount: string }[]>`
        SELECT max_amount::text AS "maxAmount" FROM purchase_approval_limits
        WHERE organization_id = ${organizationId}::uuid AND user_id = ${actorUserId}::uuid
        FOR SHARE
      `;
      if (!limit || order.total.gt(limit.maxAmount)) {
        throw new ForbiddenException('El importe supera tu límite de aprobación vigente o no tenés un límite asignado.');
      }
      return orderResponse(await this.setStatus(transaction, order, actorUserId, status, reason));
    });
  }

  private async withAccess<T>(
    actorUserId: string,
    organizationId: string,
    permission: PurchaseAccess,
    mode: 'read' | 'write',
    operation: (transaction: Transaction, permissions: readonly OrganizationPermission[]) => Promise<T>,
  ): Promise<T> {
    return this.database.getClient().$transaction(async (transaction) => {
      if (mode === 'write') {
        const membership = await this.lockMembership(transaction, organizationId, actorUserId);
        if (membership.customRoleId !== null) {
          await transaction.$queryRaw`
            SELECT id FROM organization_roles
            WHERE organization_id = ${organizationId}::uuid AND id = ${membership.customRoleId}::uuid
            FOR SHARE
          `;
        }
      }
      const membership = await transaction.membership.findFirst({
        where: { userId: actorUserId, organizationId, revokedAt: null },
        select: { role: true, customRole: { select: { permissions: true } } },
      });
      if (!membership) throw new NotFoundException('Organización no encontrada.');
      const permissions = effectiveOrganizationPermissions(membership);
      if (permission === 'OWNER') {
        if (membership.role !== 'OWNER') throw new ForbiddenException('Solo el propietario administra los límites de aprobación.');
      } else {
        requirePermission(permissions, permission);
      }
      return operation(transaction, permissions);
    }, { isolationLevel: mode === 'write' ? 'ReadCommitted' : 'RepeatableRead' });
  }

  private async lockMembership(transaction: Transaction, organizationId: string, userId: string) {
    const [membership] = await transaction.$queryRaw<{ customRoleId: string | null }[]>`
      SELECT custom_role_id AS "customRoleId" FROM memberships
      WHERE organization_id = ${organizationId}::uuid AND user_id = ${userId}::uuid AND revoked_at IS NULL
      FOR SHARE
    `;
    if (!membership) throw new NotFoundException('Membresía vigente no encontrada.');
    return membership;
  }

  private async lockOrder(transaction: Transaction, organizationId: string, orderId: string) {
    const [row] = await transaction.$queryRaw<{ id: string }[]>`
      SELECT id FROM purchase_orders WHERE organization_id = ${organizationId}::uuid AND id = ${orderId}::uuid
      FOR UPDATE
    `;
    if (!row) throw new NotFoundException('Orden de compra no encontrada.');
    return this.findOrder(transaction, organizationId, row.id);
  }

  private async findOrder(transaction: Transaction, organizationId: string, orderId: string) {
    const order = await transaction.purchaseOrder.findFirst({
      where: { id: orderId, organizationId },
      include: purchaseOrderInclude,
    });
    if (!order) throw new NotFoundException('Orden de compra no encontrada.');
    return order;
  }

  private async validateOrderReferences(transaction: Transaction, organizationId: string, input: OrderInput) {
    const supplier = await transaction.supplier.findFirst({
      where: { id: input.supplierId, organizationId },
      select: { id: true },
    });
    if (!supplier) throw new NotFoundException('Proveedor no encontrado.');

    const materials = await transaction.material.findMany({
      where: { organizationId, id: { in: input.lines.map(({ materialId }) => materialId) } },
      select: { id: true, isDivisible: true },
    });
    const byId = new Map(materials.map((material) => [material.id, material]));
    for (const { materialId, quantity } of input.lines) {
      const material = byId.get(materialId);
      if (!material) throw new NotFoundException('Material no encontrado.');
      if (!material.isDivisible && !quantity.isInteger()) {
        throw new BadRequestException('La unidad de este material solo admite cantidades enteras.');
      }
    }
  }

  private async insertLines(transaction: Transaction, organizationId: string, orderId: string, lines: OrderInput['lines']) {
    if (lines.length > 0) {
      await transaction.purchaseOrderLine.createMany({
        data: lines.map((line) => ({ ...line, organizationId, orderId })),
      });
    }
  }

  private async setStatus(
    transaction: Transaction, order: OrderWithLines, actorUserId: string, toStatus: PurchaseOrderStatus, reason: string | null = null,
  ) {
    const { id, organizationId, status: fromStatus } = order;
    const updated = await transaction.purchaseOrder.update({
      where: { id, organizationId },
      data: { status: toStatus },
      include: purchaseOrderInclude,
    });
    await transaction.purchaseOrderEvent.create({
      data: { orderId: id, organizationId, actorUserId, fromStatus, toStatus, reason },
    });
    return updated;
  }
}
