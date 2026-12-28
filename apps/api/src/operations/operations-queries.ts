import type { Prisma } from '../generated/prisma/client.js';
import { pageSize } from '../validation/input.js';

type Transaction = Prisma.TransactionClient;
type Scope = { organizationId: string; userId: string };
type NoticeRow = {
  eventId: string; orderId: string; title: string;
  action: 'assign' | 'reassign' | 'schedule' | 'unschedule';
  occurredAt: Date; readAt: Date | null;
};

export async function inbox(tx: Transaction, { organizationId, userId }: Scope, page: number) {
  const rows = await tx.$queryRaw<NoticeRow[]>`
    SELECT e.id AS "eventId", w.id AS "orderId", w.title, e.action,
           e.created_at AS "occurredAt", r.read_at AS "readAt"
    FROM work_order_events AS e
    JOIN work_orders AS w ON (w.organization_id, w.id) = (e.organization_id, e.order_id)
    LEFT JOIN work_order_notice_reads AS r
      ON (r.organization_id, r.event_id, r.user_id) = (e.organization_id, e.id, e.assignee_id)
    WHERE e.organization_id = ${organizationId}::uuid
      AND e.assignee_id = ${userId}::uuid AND w.assignee_id = ${userId}::uuid
      AND e.action IN ('assign', 'reassign', 'schedule', 'unschedule')
    ORDER BY e.created_at DESC, e.id DESC
    OFFSET ${(page - 1) * pageSize} LIMIT ${pageSize + 1}
  `;
  return {
    page, hasMore: rows.length > pageSize,
    notices: rows.slice(0, pageSize).map(({ occurredAt, readAt, ...row }) => ({
      ...row, occurredAt: occurredAt.toISOString(), readAt: readAt?.toISOString() ?? null,
    })),
  };
}

export async function lockNoticeOrder(tx: Transaction, { organizationId, userId }: Scope, eventId: string) {
  const rows = await tx.$queryRaw<{ id: string }[]>`
    SELECT e.id
    FROM work_order_events AS e
    JOIN work_orders AS w ON (w.organization_id, w.id) = (e.organization_id, e.order_id)
    WHERE e.organization_id = ${organizationId}::uuid AND e.id = ${eventId}::uuid
      AND e.assignee_id = ${userId}::uuid AND w.assignee_id = ${userId}::uuid
      AND e.action IN ('assign', 'reassign', 'schedule', 'unschedule')
    FOR SHARE OF w
  `;
  return rows.length > 0;
}

type Period = { from: Date; to: Date };
type Asset = { assetId: string; assetCode: string; assetName: string };

export async function completion(tx: Transaction, organizationId: string, { from, to }: Period, page: number) {
  const rows = await tx.$queryRaw<(Asset & { closed: number; onTime: number })[]>`
    SELECT a.id AS "assetId", a.code AS "assetCode", a.name AS "assetName", count(*)::integer AS closed,
           (count(*) FILTER (WHERE e.created_at <= b.ends_at))::integer AS "onTime"
    FROM work_order_events AS e
    JOIN work_orders AS w ON (w.organization_id, w.id) = (e.organization_id, e.order_id)
    JOIN production_bookings AS b
      ON (b.organization_id, b.order_id) = (w.organization_id, w.id) AND b.released_at IS NULL
    LEFT JOIN maintenance_plans AS p ON (p.organization_id, p.id) = (w.organization_id, w.maintenance_plan_id)
    JOIN assets AS a ON (a.organization_id, a.id) = (w.organization_id, coalesce(p.asset_id, b.asset_id))
    WHERE e.organization_id = ${organizationId}::uuid AND e.action = 'close' AND w.status = 'CERRADA'
      AND e.created_at >= ${from} AND e.created_at < ${to}
    GROUP BY a.id, a.code, a.name
    ORDER BY a.code, a.id
    OFFSET ${(page - 1) * pageSize} LIMIT ${pageSize + 1}
  `;
  return { page, hasMore: rows.length > pageSize, assets: rows.slice(0, pageSize) };
}

export async function consumption(tx: Transaction, organizationId: string, { from, to }: Period, page: number) {
  const rows = await tx.$queryRaw<(Asset & { materialId: string; sku: string; unit: string; quantity: string })[]>`
    SELECT a.id AS "assetId", a.code AS "assetCode", a.name AS "assetName",
           m.id AS "materialId", m.sku, m.unit, sum(s.quantity)::text AS quantity
    FROM stock_movements AS s
    JOIN work_order_events AS e ON (e.organization_id, e.id) = (s.organization_id, s.work_order_event_id)
    JOIN work_orders AS w ON (w.organization_id, w.id) = (e.organization_id, e.order_id)
    LEFT JOIN maintenance_plans AS p ON (p.organization_id, p.id) = (w.organization_id, w.maintenance_plan_id)
    LEFT JOIN production_bookings AS b
      ON (b.organization_id, b.order_id) = (w.organization_id, w.id) AND b.released_at IS NULL
    JOIN assets AS a ON (a.organization_id, a.id) = (w.organization_id, coalesce(p.asset_id, b.asset_id))
    JOIN materials AS m ON (m.organization_id, m.id) = (s.organization_id, s.material_id)
    WHERE s.organization_id = ${organizationId}::uuid AND s.kind = 'CONSUME'
      AND s.created_at >= ${from} AND s.created_at < ${to}
    GROUP BY a.id, a.code, a.name, m.id, m.sku, m.unit
    ORDER BY a.code, a.id, m.sku, m.id
    OFFSET ${(page - 1) * pageSize} LIMIT ${pageSize + 1}
  `;
  return { page, hasMore: rows.length > pageSize, items: rows.slice(0, pageSize) };
}
