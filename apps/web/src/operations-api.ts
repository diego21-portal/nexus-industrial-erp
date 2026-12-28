import { createApiRequest, list, malformed, nonemptyText, record } from './api-client.ts';

const noticeActions = ['assign', 'reassign', 'schedule', 'unschedule'] as const;
const utcDayPattern = /^\d{4}-\d{2}-\d{2}$/;

export type MetricsQuery = { from: string; to: string; page: number; consumptionPage: number };

function count(value: unknown, minimum = 0): number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= minimum
    ? value : malformed();
}

function flag(value: unknown) {
  return typeof value === 'boolean' ? value : malformed();
}

function instant(value: unknown): string {
  const source = nonemptyText(value);
  const parsed = new Date(source);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString() === source ? source : malformed();
}

export function utcDay(value: string): boolean {
  if (!utcDayPattern.test(value)) return false;
  const date = new Date(value + 'T00:00:00.000Z');
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function notice(value: unknown) {
  const data = record(value);
  return {
    eventId: nonemptyText(data.eventId),
    orderId: nonemptyText(data.orderId),
    title: nonemptyText(data.title),
    action: noticeActions.find((action) => action === data.action) ?? malformed(),
    occurredAt: instant(data.occurredAt),
    readAt: data.readAt === null ? null : instant(data.readAt),
  };
}

function asset(data: Record<string, unknown>) {
  return { assetId: nonemptyText(data.assetId), assetCode: nonemptyText(data.assetCode), assetName: nonemptyText(data.assetName) };
}

function completionRow(value: unknown) {
  const data = record(value);
  const closed = count(data.closed, 1);
  const onTime = count(data.onTime);
  if (onTime > closed) malformed();
  return { ...asset(data), closed, onTime };
}

function consumptionRow(value: unknown) {
  const data = record(value);
  const quantity = nonemptyText(data.quantity);
  if (!/^\d{1,30}(?:\.\d{1,3})?$/.test(quantity)) malformed();
  return {
    ...asset(data), materialId: nonemptyText(data.materialId), sku: nonemptyText(data.sku),
    unit: nonemptyText(data.unit), quantity,
  };
}

function decodeMetrics(value: unknown, query: MetricsQuery) {
  const data = record(value);
  if (data.from !== query.from || data.to !== query.to) malformed();
  const completion = record(data.completion);
  if (completion.page !== query.page) malformed();
  const consumption = data.consumption === null ? null : record(data.consumption);
  if (consumption && consumption.page !== query.consumptionPage) malformed();
  return {
    completion: { page: query.page, hasMore: flag(completion.hasMore), assets: list(completion.assets, completionRow) },
    consumption: consumption && {
      page: query.consumptionPage, hasMore: flag(consumption.hasMore), items: list(consumption.items, consumptionRow),
    },
  };
}

export type OperationNotice = ReturnType<typeof notice>;
export type OperationsMetrics = ReturnType<typeof decodeMetrics>;

export function createOperationsApi(fetchRequest: typeof fetch = fetch) {
  const { request, change } = createApiRequest(fetchRequest);
  const root = (organizationId: string) => '/api/organizations/' + encodeURIComponent(organizationId) + '/operations';

  return {
    inbox(organizationId: string, page: number, signal: AbortSignal) {
      return request(root(organizationId) + '/inbox?' + new URLSearchParams({ page: String(page) }), (value) => {
        const data = record(value);
        if (data.page !== page) malformed();
        return { page, hasMore: flag(data.hasMore), notices: list(data.notices, notice) };
      }, { signal });
    },
    markRead(organizationId: string, eventId: string, csrfToken: string, signal: AbortSignal) {
      return change(root(organizationId) + '/inbox/' + encodeURIComponent(eventId) + '/read', 'PUT', {}, csrfToken, (value) => {
        const data = record(value);
        if (data.eventId !== eventId) malformed();
        return { eventId, readAt: instant(data.readAt) };
      }, signal);
    },
    metrics(organizationId: string, query: MetricsQuery, signal: AbortSignal) {
      const params = new URLSearchParams({
        from: query.from, to: query.to, page: String(query.page), consumptionPage: String(query.consumptionPage),
      });
      return request(root(organizationId) + '/metrics?' + params, (value) => decodeMetrics(value, query), { signal });
    },
  };
}

export const operationsApi = createOperationsApi();
