import { createHash, randomUUID } from 'node:crypto';
import { ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { DatabaseService } from '../database/database.service.js';
import { Prisma, type OrganizationPermission } from '../generated/prisma/client.js';
import { activePermissions } from '../organizations/membership-access.js';
import { fields } from '../validation/input.js';
import { createWorkOrder } from '../work-orders/work-order-create.js';
import type { Access } from '../work-orders/work-order-queries.js';
import { activeInput, assetInput, calendarDay, dayString, nextOccurrence, planInput } from './maintenance-input.js';
import { assetDetail, getAsset, listAssets, lockPlan, planFields, planResponse } from './maintenance-queries.js';

type Transaction = Prisma.TransactionClient;
type MaintenancePermission = Extract<OrganizationPermission, 'MAINTENANCE_READ' | 'MAINTENANCE_MANAGE'>;
type AuditTarget = { assetId: string; maintenancePlanId?: string };

function conflict(code: string, message: string): never {
  throw new ConflictException({ code, message });
}

async function audit(tx: Transaction, access: Access, kind: string, target: AuditTarget) {
  await tx.auditEvent.createMany({
    data: { kind, organizationId: access.organizationId, userId: access.actorUserId, ...target },
  });
}

@Injectable()
export class MaintenanceService {
  constructor(private readonly database: DatabaseService) {}

  list(actor: string, organization: string, query: Record<string, unknown>) {
    return this.withAccess(actor, organization, 'MAINTENANCE_READ', (tx, { organizationId }) =>
      listAssets(tx, organizationId, query));
  }

  detail(actor: string, organization: string, assetId: string, query: Record<string, unknown>) {
    return this.withAccess(actor, organization, 'MAINTENANCE_READ', (tx, access) =>
      assetDetail(tx, access, assetId.toLowerCase(), query));
  }

  async createAsset(actor: string, organization: string, body: unknown) {
    try {
      return await this.withAccess(actor, organization, 'MAINTENANCE_MANAGE', async (tx, access) => {
        const asset = await tx.asset.create({
          data: { organizationId: access.organizationId, ...assetInput(body) },
          select: { id: true, code: true, name: true, location: true },
        });
        await audit(tx, access, 'ASSET_CREATED', { assetId: asset.id });
        return asset;
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        conflict('ASSET_CODE_EXISTS', 'Ya existe un activo con ese código.');
      }
      throw error;
    }
  }

  createPlan(actor: string, organization: string, assetId: string, body: unknown) {
    return this.withAccess(actor, organization, 'MAINTENANCE_MANAGE', async (tx, access) => {
      const asset = await getAsset(tx, access.organizationId, assetId.toLowerCase());
      const plan = await tx.maintenancePlan.create({
        data: { organizationId: access.organizationId, assetId: asset.id, ...planInput(body) },
        select: planFields,
      });
      await audit(tx, access, 'MAINTENANCE_PLAN_CREATED', { assetId: asset.id, maintenancePlanId: plan.id });
      return planResponse(plan);
    });
  }

  setActive(actor: string, organization: string, planId: string, body: unknown) {
    return this.withAccess(actor, organization, 'MAINTENANCE_MANAGE', async (tx, access) => {
      const active = activeInput(body);
      const plan = await lockPlan(tx, access.organizationId, planId.toLowerCase());
      if (plan.active === active) return planResponse(plan);
      const updated = await tx.maintenancePlan.update({
        where: { organizationId_id: { organizationId: access.organizationId, id: plan.id } },
        data: { active }, select: planFields,
      });
      await audit(tx, access, active ? 'MAINTENANCE_PLAN_RESUMED' : 'MAINTENANCE_PLAN_PAUSED', {
        assetId: plan.assetId, maintenancePlanId: plan.id,
      });
      return planResponse(updated);
    });
  }

  generate(actor: string, organization: string, planId: string, body: unknown) {
    return this.withAccess(actor, organization, 'MAINTENANCE_MANAGE', async (tx, access) => {
      if (!access.permissions.includes('WORK_ORDERS_PLAN')) throw new ForbiddenException();
      const day = calendarDay(fields(body, 'dueDate').dueDate);
      const dueDate = dayString(day);
      const { organizationId } = access;
      const plan = await lockPlan(tx, organizationId, planId.toLowerCase());
      const occurrence = { organizationId, maintenancePlanId: plan.id, maintenanceDueDate: day };
      const existing = await tx.workOrder.findUnique({
        where: { organizationId_maintenancePlanId_maintenanceDueDate: occurrence }, select: { id: true },
      });
      if (existing) return { orderId: existing.id, dueDate, generated: false };
      if (!plan.active) conflict('PLAN_PAUSED', 'Reanudá el plan para generar una nueva orden.');
      if (dueDate !== dayString(plan.nextDueDate)) conflict('STALE_DUE_DATE', 'Actualizá el plan y revisá su próximo vencimiento.');
      if (dueDate > dayString(new Date())) conflict('NOT_DUE', 'El plan todavía no vence.');

      const nextDueDate = nextOccurrence(day, plan.intervalDays);
      const payloadHash = createHash('sha256').update(JSON.stringify([plan.id, dueDate])).digest('hex');
      const receipt = await createWorkOrder(tx, access, {
        title: plan.title, requester: 'Mantenimiento preventivo', priority: plan.priority, requestId: randomUUID(),
      }, payloadHash, { maintenancePlanId: plan.id, maintenanceDueDate: day, assetId: plan.assetId });
      await tx.maintenancePlan.update({
        where: { organizationId_id: { organizationId, id: plan.id } },
        data: { nextDueDate }, select: { id: true },
      });
      return { orderId: receipt.id, dueDate, generated: true };
    });
  }

  private withAccess<T>(actorUserId: string, organization: string, permission: MaintenancePermission,
    action: (tx: Transaction, access: Access) => Promise<T>,
  ) {
    const organizationId = organization.toLowerCase();
    const writing = permission === 'MAINTENANCE_MANAGE';
    return this.database.getClient().$transaction(async (tx) => {
      const permissions = await activePermissions(tx, organizationId, actorUserId, writing ? 'write' : 'read');
      if (!permissions) throw new NotFoundException();
      if (!permissions.includes(permission)) throw new ForbiddenException();
      return action(tx, { organizationId, actorUserId, permissions });
    }, { isolationLevel: writing ? 'ReadCommitted' : 'RepeatableRead' });
  }
}
