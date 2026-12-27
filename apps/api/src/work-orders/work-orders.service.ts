import { createHash } from 'node:crypto';
import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { DatabaseService } from '../database/database.service.js';
import type { Prisma } from '../generated/prisma/client.js';
import { InventoryService } from '../inventory/inventory.service.js';
import { applyProductionCommand, lockProduction, releaseProductionBooking } from '../production/production-write.js';
import { activePermissions } from '../organizations/membership-access.js';
import { createWorkOrder, workOrderReceipt } from './work-order-create.js';
import { attachedFile, documentOptions, prepareAttachment } from './work-order-documents.js';
import { command, creation, isProductionAction, type Command, type Creation } from './work-order-input.js';
import { catalog, getDetail, listOrders, type Access } from './work-order-queries.js';
import { canAct, conflict, visibleOrders } from './work-order-rules.js';
import { applyMaterials, changeOrder, lockOrder } from './work-order-write.js';

type Transaction = Prisma.TransactionClient;
type Intent = { orderId: null; input: Creation } | { orderId: string; input: Command };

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

  documentOptions(actor: string, organization: string, id: string, query: Record<string, unknown>) {
    return this.withAccess(actor, organization, 'read', (tx, access) => documentOptions(tx, access, id, query));
  }

  documentFile(actor: string, organization: string, id: string, revisionId: string) {
    return this.withAccess(actor, organization, 'read', (tx, access) => attachedFile(tx, access, id, revisionId));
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
    // Calendar edits (including cancellation) always take the organization lock
    // before any order row. Other work order commands use only the order lock.
    if (isProductionAction(action) || action === 'cancel') await lockProduction(tx, organizationId);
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
      return workOrderReceipt(previous);
    }

    if (work.orderId === null) return createWorkOrder(tx, access, work.input, payloadHash);

    const updated = await changeOrder(tx, work.current, work.input);
    const attachment = work.input.action === 'attach-document'
      ? await prepareAttachment(tx, organizationId, updated.id, work.input.revisionId)
      : null;
    const input = work.input;
    let productionNote: string | undefined;
    switch (input.action) {
      case 'schedule':
      case 'unschedule':
      case 'add-dependency':
      case 'remove-dependency':
        productionNote = await applyProductionCommand(tx, work.current, input);
        break;
      case 'cancel':
        await releaseProductionBooking(tx, organizationId, updated.id);
        break;
    }
    const event = await tx.workOrderEvent.create({
      data: {
        ...key, orderId: updated.id, version: updated.version, payloadHash, fromStatus: work.current.status,
        toStatus: updated.status, assigneeId: updated.assigneeId,
        note: productionNote ?? attachment?.note ?? ('note' in work.input ? work.input.note : null),
      },
    });
    await applyMaterials(tx, this.inventory, actorUserId, work.current, event.id, work.input);
    if (attachment) await tx.workOrderDocument.create({
      data: {
        organizationId, orderId: updated.id, documentId: attachment.documentId,
        revisionId: attachment.revisionId, workOrderEventId: event.id,
      },
    });
    await tx.auditEvent.createMany({
      data: {
        kind: 'WORK_ORDER_' + action.replaceAll('-', '_').toUpperCase(), userId: actorUserId, organizationId,
        workOrderEventId: event.id, documentId: attachment?.documentId, documentRevisionId: attachment?.revisionId,
      },
    });
    return workOrderReceipt(event);
  }
}
