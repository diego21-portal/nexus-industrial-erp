import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { DatabaseService } from '../database/database.service.js';
import type { OrganizationPermission, Prisma } from '../generated/prisma/client.js';
import { activePermissions } from '../organizations/membership-access.js';
import { pageSize } from '../validation/input.js';
import { agendaPage, searchPage } from './production-input.js';

type Transaction = Prisma.TransactionClient;
type Access = { organizationId: string; permissions: readonly OrganizationPermission[] };

const assetFields = { id: true, code: true, name: true, location: true } satisfies Prisma.AssetSelect;
const bookingFields = {
  asset: { select: assetFields }, startsAt: true, endsAt: true, releasedAt: true,
} satisfies Prisma.ProductionBookingSelect;
const orderFields = {
  id: true, title: true, version: true, status: true, productionBooking: { select: bookingFields },
} satisfies Prisma.WorkOrderSelect;

type Booking = Prisma.ProductionBookingGetPayload<{ select: typeof bookingFields }>;
type Order = Prisma.WorkOrderGetPayload<{ select: typeof orderFields }>;

function bookingResponse(booking: Booking) {
  return {
    assetId: booking.asset.id, code: booking.asset.code, name: booking.asset.name,
    startsAt: booking.startsAt.toISOString(), endsAt: booking.endsAt.toISOString(),
  };
}

function orderResponse({ id, title, version, status, productionBooking }: Order) {
  return {
    id, title, version, status,
    booking: productionBooking && !productionBooking.releasedAt ? bookingResponse(productionBooking) : null,
  };
}

function pageWindow(page: number) {
  return { skip: (page - 1) * pageSize, take: pageSize + 1 };
}

@Injectable()
export class ProductionService {
  constructor(private readonly database: DatabaseService) {}

  orders(actor: string, organization: string, query: Record<string, unknown>) {
    return this.read(actor, organization, async (tx, { organizationId }) => {
      const { page, contains } = searchPage(query);
      const rows = await tx.workOrder.findMany({
        where: { organizationId, title: contains },
        select: orderFields, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], ...pageWindow(page),
      });
      return { page, hasMore: rows.length > pageSize, orders: rows.slice(0, pageSize).map(orderResponse) };
    });
  }

  order(actor: string, organization: string, orderId: string) {
    return this.read(actor, organization, async (tx, { organizationId, permissions }) => {
      const row = await tx.workOrder.findUnique({
        where: { organizationId_id: { organizationId, id: orderId.toLowerCase() } },
        select: {
          ...orderFields,
          maintenancePlan: { select: { assetId: true } },
          productionDependencies: {
            select: { predecessor: { select: { id: true, title: true, status: true } } },
            orderBy: [{ predecessor: { title: 'asc' } }, { predecessorId: 'asc' }],
          },
        },
      });
      if (!row) throw new NotFoundException();
      return {
        order: {
          ...orderResponse(row), requiredAssetId: row.maintenancePlan?.assetId ?? null,
          predecessors: row.productionDependencies.map(({ predecessor }) => predecessor),
          canEdit: permissions.includes('PRODUCTION_MANAGE') && permissions.includes('WORK_ORDERS_PLAN')
            && (row.status === 'PLANIFICADA' || row.status === 'ASIGNADA'),
        },
      };
    });
  }

  assets(actor: string, organization: string, query: Record<string, unknown>) {
    return this.read(actor, organization, async (tx, { organizationId }) => {
      const { page, contains } = searchPage(query);
      const rows = await tx.asset.findMany({
        where: { organizationId, OR: contains ? [{ code: contains }, { name: contains }, { location: contains }] : undefined },
        select: assetFields, orderBy: [{ code: 'asc' }, { id: 'asc' }], ...pageWindow(page),
      });
      return { page, hasMore: rows.length > pageSize, assets: rows.slice(0, pageSize) };
    });
  }

  agenda(actor: string, organization: string, query: Record<string, unknown>) {
    return this.read(actor, organization, async (tx, { organizationId }) => {
      const { page, from, to, assetId } = agendaPage(query);
      const rows = await tx.productionBooking.findMany({
        where: {
          organizationId, assetId, releasedAt: null, startsAt: { lt: to }, endsAt: { gt: from },
        },
        select: {
          ...bookingFields, orderId: true, order: { select: { title: true, status: true } },
        },
        orderBy: [{ startsAt: 'asc' }, { orderId: 'asc' }], ...pageWindow(page),
      });
      return {
        page, hasMore: rows.length > pageSize,
        bookings: rows.slice(0, pageSize).map((row) => ({
          ...bookingResponse(row), orderId: row.orderId, title: row.order.title, status: row.order.status,
        })),
      };
    });
  }

  private read<T>(actor: string, organization: string, action: (tx: Transaction, access: Access) => Promise<T>) {
    const organizationId = organization.toLowerCase();
    return this.database.getClient().$transaction(async (tx) => {
      const permissions = await activePermissions(tx, organizationId, actor, 'read');
      if (!permissions) throw new NotFoundException();
      if (!permissions.includes('PRODUCTION_READ') || !permissions.includes('WORK_ORDERS_READ')) {
        throw new ForbiddenException();
      }
      return action(tx, { organizationId, permissions });
    }, { isolationLevel: 'RepeatableRead' });
  }
}
