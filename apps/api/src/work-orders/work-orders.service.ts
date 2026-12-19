import { createHash } from 'node:crypto';
import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { DatabaseService } from '../database/database.service.js';
import type { Prisma, WorkOrderEvent } from '../generated/prisma/client.js';
import { InventoryService } from '../inventory/inventory.service.js';
import { activePermissions } from '../organizations/membership-access.js';
import { command, creation, type Command, type Creation } from './work-order-input.js';
import { catalog, getDetail, listOrders, type Access } from './work-order-queries.js';
import { canAct, conflict, visibleOrders } from './work-order-rules.js';
import { applyMaterials, changeOrder, lockOrder } from './work-order-write.js';

type Transaction = Prisma.TransactionClient;
type Intent = { orderId: null; input: Creation } | { orderId: string; input: Command };

function receipt(event: WorkOrderEvent) {
  return { id: event.orderId, version: event.version, status: event.toStatus, requestId: event.requestId };
}

@Injectable()
export class WorkOrdersService {
  constructor(
    private readonly database: DatabaseService,
    private readonly inventory: InventoryService,
  ) {}

  list(actor: string, organization: string, query: Record<string, unknown>) {
    return this.withAccess(actor, organization, 'read', (tx, access) => listOrders(tx, access, query));
  }

  catalog(actor: string, organization: string) {
    return this.withAccess(actor, organization, 'read', catalog);
  }

  detail(actor: string, organization: string, id: string) {
    return this.withAccess(actor, organization, 'read', (tx, access) => getDetail(tx, access, id));
  }

  create(actor: string, organization: string, body: unknown) {
    return this.withAccess(actor, organization, 'write', (tx, access) =>
      this.execute(tx, access, { orderId: null, input: creation(body) }));
  }

  act(actor: string, organization: string, id: string, action: string, body: unknown) {
    return this.withAccess(actor, organization, 'write', (tx, access) =>
      this.execute(tx, access, { orderId: id.toLowerCase(), input: command(action, body) }));
  }

  private withAccess<T>(
    actorUserId: string, organization: string, mode: 'read' | 'write',
    operation: (tx: Transaction, access: Access) => Promise<T>,
  ) {
    const organizationId = organization.toLowerCase();
    return this.database.getClient().$transaction(async (tx) => {
      const permissions = await activePermissions(tx, organizationId, actorUserId, mode);
      if (!permissions) throw new NotFoundException();
      visibleOrders(permissions, actorUserId);
      return operation(tx, { organizationId, actorUserId, permissions });
    }, { isolationLevel: mode === 'read' ? 'RepeatableRead' : 'ReadCommitted' });
  }

  private async execute(tx: Transaction, access: Access, intent: Intent) {
    const { organizationId, actorUserId, permissions } = access;
    const { action, requestId } = intent.input;
    const key = { organizationId, actorUserId, action, requestId };
    const payloadHash = createHash('sha256').update(JSON.stringify(intent)).digest('hex');
    // Serialize the logical key even for creation and conflicting targets. The unique
    // index is authoritative. A hash collision would only make two commands wait.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${JSON.stringify(key)}, 0))`;
    const work = intent.orderId === null
      ? { ...intent, current: null }
      : { ...intent, current: await lockOrder(tx, access, intent.orderId) };
    const { current } = work;
    const previous = await tx.workOrderEvent.findUnique({
      where: { organizationId_actorUserId_action_requestId: key },
    });
    // Check access to the *current* assignment even for a replay. For a release,
    // the original phase determines whether the planner or the operator was acting.
    const source = previous ? previous.fromStatus : current?.status ?? null;
    if (!canAct(permissions, actorUserId, action, source, current?.assigneeId ?? null)) throw new ForbiddenException();
    if (previous) {
      if (previous.payloadHash !== payloadHash) {
        conflict('REQUEST_REUSED', 'Ese identificador ya se usó para otra solicitud.');
      }
      return receipt(previous);
    }

    const updated = work.orderId === null
      ? await tx.workOrder.create({ data: {
        organizationId, createdByUserId: actorUserId,
        title: work.input.title, requester: work.input.requester, priority: work.input.priority,
      } })
      : await changeOrder(tx, work.current, work.input);
    const event = await tx.workOrderEvent.create({
      data: {
        ...key, orderId: updated.id, version: updated.version, payloadHash, fromStatus: current?.status ?? null,
        toStatus: updated.status, assigneeId: updated.assigneeId, note: 'note' in intent.input ? intent.input.note : null,
      },
    });
    if (work.orderId !== null) {
      await applyMaterials(tx, this.inventory, actorUserId, work.current, event.id, work.input);
    }
    await tx.auditEvent.createMany({
      data: { kind: 'WORK_ORDER_' + action.toUpperCase(), userId: actorUserId, organizationId, workOrderEventId: event.id },
    });
    return receipt(event);
  }
}
