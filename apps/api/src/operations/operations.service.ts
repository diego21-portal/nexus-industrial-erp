import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { DatabaseService } from '../database/database.service.js';
import type { OrganizationPermission, Prisma } from '../generated/prisma/client.js';
import { activePermissions } from '../organizations/membership-access.js';
import { fields } from '../validation/input.js';
import { inboxPage, metricsPeriod } from './operations-input.js';
import { completion, consumption, inbox, lockNoticeOrder } from './operations-queries.js';

type Transaction = Prisma.TransactionClient;
type Access = { organizationId: string; userId: string; permissions: readonly OrganizationPermission[] };

@Injectable()
export class OperationsService {
  constructor(private readonly database: DatabaseService) {}

  inbox(userId: string, organization: string, query: Record<string, unknown>) {
    return this.access(userId, organization, 'read', ['WORK_ORDERS_EXECUTE'], (tx, scope) =>
      inbox(tx, scope, inboxPage(query)));
  }

  markRead(userId: string, organization: string, id: string, body: unknown) {
    const eventId = id.toLowerCase();
    return this.access(userId, organization, 'write', ['WORK_ORDERS_EXECUTE'], async (tx, scope) => {
      fields(body);
      if (!await lockNoticeOrder(tx, scope, eventId)) throw new NotFoundException();
      const key = { organizationId: scope.organizationId, eventId, userId };
      await tx.workOrderNoticeRead.createMany({ data: key, skipDuplicates: true });
      const { readAt } = await tx.workOrderNoticeRead.findUniqueOrThrow({
        where: { organizationId_eventId_userId: key }, select: { readAt: true },
      });
      return { eventId, readAt: readAt.toISOString() };
    });
  }

  metrics(userId: string, organization: string, query: Record<string, unknown>) {
    return this.access(userId, organization, 'read', ['WORK_ORDERS_READ', 'PRODUCTION_READ'],
      async (tx, { organizationId, permissions }) => {
        const { from, to, page, consumptionPage } = metricsPeriod(query);
        const period = { from, to };
        const completed = await completion(tx, organizationId, period, page);
        const consumed = permissions.includes('INVENTORY_READ')
          ? await consumption(tx, organizationId, period, consumptionPage)
          : null;
        return {
          from: from.toISOString().slice(0, 10), to: to.toISOString().slice(0, 10),
          completion: completed, consumption: consumed,
        };
      });
  }

  private access<T>(
    userId: string, organization: string, mode: 'read' | 'write',
    required: readonly OrganizationPermission[], action: (tx: Transaction, access: Access) => Promise<T>,
  ) {
    const organizationId = organization.toLowerCase();
    return this.database.getClient().$transaction(async (tx) => {
      const permissions = await activePermissions(tx, organizationId, userId, mode);
      if (!permissions) throw new NotFoundException();
      if (!required.every((permission) => permissions.includes(permission))) throw new ForbiddenException();
      return action(tx, { organizationId, userId, permissions });
    }, { isolationLevel: mode === 'write' ? 'ReadCommitted' : 'RepeatableRead' });
  }
}
