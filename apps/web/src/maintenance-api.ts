import { createApiRequest, list, malformed, nonemptyText, record } from './api-client.ts';
import { priorities, states } from './work-orders-api.ts';
import type { Priority } from './work-orders-api.ts';

export type AssetInput = { code: string; name: string; location: string };
export type PlanInput = {
  title: string;
  instructions: string;
  priority: Priority;
  intervalDays: number;
  firstDueDate: string;
};

function positiveInteger(value: unknown): number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : malformed();
}

function boolean(value: unknown): boolean {
  return typeof value === 'boolean' ? value : malformed();
}

function choice<T extends string>(values: readonly T[], value: unknown): T {
  return values.find((option) => option === value) ?? malformed();
}

function calendarDate(value: unknown): string {
  if (typeof value !== 'string' || !/^[1-9]\d{3}-\d{2}-\d{2}$/.test(value) || value < '1900-01-01'
      || !Number.isFinite(Date.parse(value)) || new Date(value).toISOString().slice(0, 10) !== value) {
    return malformed();
  }
  return value;
}

function timestamp(value: unknown): string {
  return typeof value === 'string' && Number.isFinite(Date.parse(value)) ? value : malformed();
}

function asset(value: unknown) {
  const row = record(value);
  return {
    id: nonemptyText(row.id),
    code: nonemptyText(row.code),
    name: nonemptyText(row.name),
    location: nonemptyText(row.location),
  };
}

function plan(value: unknown) {
  const row = record(value);
  const intervalDays = positiveInteger(row.intervalDays);
  if (intervalDays > 3650) return malformed();
  return {
    id: nonemptyText(row.id),
    title: nonemptyText(row.title),
    instructions: nonemptyText(row.instructions),
    priority: choice(priorities, row.priority),
    intervalDays,
    nextDueDate: calendarDate(row.nextDueDate),
    active: boolean(row.active),
  };
}

function intervention(value: unknown) {
  const row = record(value);
  return {
    orderId: nonemptyText(row.orderId),
    title: nonemptyText(row.title),
    status: choice(states, row.status),
    dueDate: calendarDate(row.dueDate),
    completedAt: row.completedAt === null ? null : timestamp(row.completedAt),
    conformity: row.conformity === null ? null : nonemptyText(row.conformity),
  };
}

function page<T>(value: unknown, field: 'items' | 'assets', decode: (row: unknown) => T) {
  const data = record(value);
  return { page: positiveInteger(data.page), hasMore: boolean(data.hasMore), items: list(data[field], decode) };
}

function assets(value: unknown) {
  return page(value, 'assets', asset);
}

function detail(value: unknown) {
  const row = record(value);
  return {
    asset: asset(row.asset),
    today: calendarDate(row.today),
    plans: page(row.plans, 'items', plan),
    history: row.history === null ? null : page(row.history, 'items', intervention),
  };
}

export type AssetList = ReturnType<typeof assets>;
export type AssetDetail = ReturnType<typeof detail>;
export type PreventivePlan = ReturnType<typeof plan>;

const base = (organizationId: string) => '/api/organizations/' + encodeURIComponent(organizationId) + '/maintenance';
const assetsPath = (organizationId: string) => base(organizationId) + '/assets';
const assetPath = (organizationId: string, id: string) => assetsPath(organizationId) + '/' + encodeURIComponent(id);
const planPath = (organizationId: string, id: string) => base(organizationId) + '/plans/' + encodeURIComponent(id);

export function createMaintenanceApi(fetchRequest: typeof fetch = fetch) {
  const { request, change } = createApiRequest(fetchRequest);

  return {
    list(organizationId: string, filters: { page: number; search: string }, signal: AbortSignal) {
      const query = new URLSearchParams({ page: String(filters.page) });
      if (filters.search) query.set('search', filters.search);
      return request(assetsPath(organizationId) + '?' + query, assets, { signal });
    },
    detail(organizationId: string, id: string, paging: { planPage: number; historyPage: number }, signal: AbortSignal) {
      const query = new URLSearchParams({ planPage: String(paging.planPage), historyPage: String(paging.historyPage) });
      return request(assetPath(organizationId, id) + '?' + query, (value) => {
        const result = detail(value);
        if (result.asset.id !== id) return malformed();
        return result;
      }, { signal });
    },
    createAsset(organizationId: string, input: AssetInput, token: string, signal: AbortSignal) {
      return change(assetsPath(organizationId), 'POST', input, token, asset, signal);
    },
    createPlan(organizationId: string, assetId: string, input: PlanInput, token: string, signal: AbortSignal) {
      return change(assetPath(organizationId, assetId) + '/plans', 'POST', input, token, plan, signal);
    },
    setActive(organizationId: string, planId: string, active: boolean, token: string, signal: AbortSignal) {
      return change(planPath(organizationId, planId) + '/status', 'PUT', { active }, token, (value) => {
        const result = plan(value);
        if (result.id !== planId || result.active !== active) return malformed();
        return result;
      }, signal);
    },
    generate(organizationId: string, planId: string, dueDate: string, token: string, signal: AbortSignal) {
      return change(planPath(organizationId, planId) + '/generate', 'POST', { dueDate }, token, (value) => {
        const row = record(value);
        if (row.dueDate !== dueDate) return malformed();
        return { orderId: nonemptyText(row.orderId), dueDate, generated: boolean(row.generated) };
      }, signal);
    },
  };
}

export const maintenanceApi = createMaintenanceApi();
