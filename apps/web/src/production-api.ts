
import { createApiRequest, list, malformed, nonemptyText, record } from './api-client.ts';
import { states } from './work-orders-api.ts';

export type PageQuery = { page: number; search: string };
export type AgendaQuery = { page: number; from: string; to: string; assetId?: string };

function integer(value: unknown) {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : malformed();
}

function flag(value: unknown) {
  return typeof value === 'boolean' ? value : malformed();
}

function status(value: unknown) {
  return states.find((candidate) => candidate === value) ?? malformed();
}

function instant(value: unknown) {
  if (typeof value !== 'string' || !/^[1-9]\d{3}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value)
    || value < '1900-01-01' || !Number.isFinite(Date.parse(value)) || new Date(value).toISOString() !== value) return malformed();
  return value;
}

/** A datetime-local control represents a wall-clock value. In this workspace that value is always UTC. */
export function utcFromInput(value: string) {
  const match = /^([1-9]\d{3}-\d\d-\d\dT\d\d:\d\d)(?::(\d\d)(?:\.(\d{1,3}))?)?$/.exec(value);
  if (!match) return null;
  const timestamp = match[1] + ':' + (match[2] ?? '00') + '.' + (match[3] ?? '').padEnd(3, '0') + 'Z';
  if (timestamp < '1900-01-01' || !Number.isFinite(Date.parse(timestamp)) || new Date(timestamp).toISOString() !== timestamp) return null;
  return timestamp;
}

function asset(value: unknown) {
  const row = record(value);
  return { id: nonemptyText(row.id), code: nonemptyText(row.code), name: nonemptyText(row.name), location: nonemptyText(row.location) };
}

function slot(record: Record<string, unknown>) {
  const startsAt = instant(record.startsAt);
  const endsAt = instant(record.endsAt);
  if (startsAt >= endsAt) return malformed();
  return { assetId: nonemptyText(record.assetId), code: nonemptyText(record.code), name: nonemptyText(record.name), startsAt, endsAt };
}

function order(value: unknown) {
  const row = record(value);
  return {
    id: nonemptyText(row.id), title: nonemptyText(row.title), status: status(row.status),
    version: integer(row.version), booking: row.booking === null ? null : slot(record(row.booking)),
  };
}

function detail(value: unknown) {
  const row = record(record(value).order);
  return {
    ...order(row),
    requiredAssetId: row.requiredAssetId === null ? null : nonemptyText(row.requiredAssetId),
    predecessors: list(row.predecessors, (value) => {
      const item = record(value);
      return { id: nonemptyText(item.id), title: nonemptyText(item.title), status: status(item.status) };
    }),
    canEdit: flag(row.canEdit),
  };
}

function agenda(value: unknown) {
  const row = record(value);
  return { ...slot(row), orderId: nonemptyText(row.orderId), title: nonemptyText(row.title), status: status(row.status) };
}

export type Page<T> = { page: number; hasMore: boolean; items: T[] };
export type ProductionAsset = ReturnType<typeof asset>;
export type ProductionOrder = ReturnType<typeof order>;
export type ProductionDetail = ReturnType<typeof detail>;
export type ProductionSlot = ReturnType<typeof slot>;
export type AgendaBooking = ReturnType<typeof agenda>;

function decodePage<T>(raw: unknown, key: string, decode: (item: unknown) => T, expectedPage: number): Page<T> {
  const row = record(raw);
  if (integer(row.page) !== expectedPage) return malformed();
  return { page: expectedPage, hasMore: flag(row.hasMore), items: list(row[key], decode) };
}

const base = (organizationId: string) => '/api/organizations/' + encodeURIComponent(organizationId) + '/production';

function pageParams(query: PageQuery) {
  const params = new URLSearchParams({ page: String(query.page) });
  if (query.search) params.set('search', query.search);
  return params;
}

export function createProductionApi(fetchRequest: typeof fetch = fetch) {
  const { request } = createApiRequest(fetchRequest);
  return {
    orders(organizationId: string, query: PageQuery, signal: AbortSignal) {
      return request(base(organizationId) + '/orders?' + pageParams(query),
        (value) => decodePage(value, 'orders', order, query.page), { signal });
    },
    order(organizationId: string, orderId: string, signal: AbortSignal) {
      return request(base(organizationId) + '/orders/' + encodeURIComponent(orderId), (value) => {
        const parsed = detail(value);
        if (parsed.id !== orderId) return malformed();
        return parsed;
      }, { signal });
    },
    assets(organizationId: string, query: PageQuery, signal: AbortSignal) {
      return request(base(organizationId) + '/assets?' + pageParams(query),
        (value) => decodePage(value, 'assets', asset, query.page), { signal });
    },
    agenda(organizationId: string, query: AgendaQuery, signal: AbortSignal) {
      const params = new URLSearchParams({ page: String(query.page), from: query.from, to: query.to });
      if (query.assetId) params.set('assetId', query.assetId);
      return request(base(organizationId) + '/agenda?' + params,
        (value) => decodePage(value, 'bookings', agenda, query.page), { signal });
    },
  };
}

export const productionApi = createProductionApi();
