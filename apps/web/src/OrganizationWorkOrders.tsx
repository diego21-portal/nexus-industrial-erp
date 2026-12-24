import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { hasStatus, IdentityRequestError } from './api-client';
import type { OrganizationPermission } from './identity-api';
import { NewWorkOrder } from './WorkOrderForms';
import { StatusLabel, WorkOrderDetail } from './WorkOrderDetail';
import { day, outcomes, priorityNames, reference, statusNames, workError } from './work-order-labels';
import { states, workOrdersApi } from './work-orders-api';
import type { Filters, Intent, WorkCatalog, WorkDetail, WorkInput, WorkList } from './work-orders-api';
import './work-orders.css';

type WorkProps = {
  organizationId: string;
  organizationName: string;
  permissions: OrganizationPermission[];
  csrfToken: string;
  busy: boolean;
  startAction: () => boolean;
  finishAction: () => void;
  onSessionExpired: () => void;
  onAccessChange: () => void;
  onStockChange: () => void;
  openRequest?: { id: string; sequence: number };
  onOrderChange?: () => void;
};

type View = { kind: 'list'; data: WorkList } | { kind: 'detail'; order: WorkDetail; catalog: WorkCatalog }
  | { kind: 'new' } | { kind: 'loading' } | { kind: 'failed'; message: string };
type Notice = { message: string; error?: boolean };
const initial: Filters = { status: '', page: 1, search: '' };

function OrderList({ data, filters, disabled, filter, open }: {
  data: WorkList;
  filters: Filters;
  disabled: boolean;
  filter: (next: Filters) => void;
  open: (id: string) => void;
}) {
  function search(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const values = new FormData(event.currentTarget);
    const status = states.find((state) => state === values.get('status')) ?? '';
    filter({ status, page: 1, search: String(values.get('search') ?? '').trim() });
  }

  return (
    <>
      <form className="wo-filters" onSubmit={search}>
        <label className="field">Trabajo o solicitante
          <input name="search" type="search" maxLength={160} defaultValue={filters.search} disabled={disabled} />
        </label>
        <label className="field">Estado
          <select name="status" defaultValue={filters.status} disabled={disabled}>
            <option value="">Todos los estados</option>
            {states.map((state) => <option key={state} value={state}>{statusNames[state]}</option>)}
          </select>
        </label>
        <button type="submit" className="button-secondary" disabled={disabled}>Buscar</button>
        {(filters.status || filters.search) && (
          <button type="button" className="button-secondary" disabled={disabled} onClick={() => filter(initial)}>Limpiar filtros</button>
        )}
      </form>
      {!data.orders.length
        ? <p className="wo-hint">{filters.status || filters.search ? 'No hay coincidencias. Probá con otros filtros.' : 'Todavía no hay órdenes visibles para tu perfil.'}</p>
        : (
          <ul className="wo-list">
            {data.orders.map((order) => (
              <li key={order.id}>
                <button type="button" onClick={() => open(order.id)} disabled={disabled} className="wo-order">
                  <span className="wo-row">
                    <span className="wo-code">OT {reference(order.id)} · Prioridad {priorityNames[order.priority].toLowerCase()}</span>
                    <StatusLabel status={order.status} />
                  </span>
                  <strong>{order.title}</strong>
                  <span className="wo-meta">{order.requester} · {order.assigneeName ?? 'Sin asignar'}
                    {order.plannedEnd && ' · Fin ' + day(order.plannedEnd)}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      {(data.page > 1 || data.hasMore) && (
        <div className="wo-row">
          <button type="button" className="button-secondary" disabled={disabled || data.page === 1}
            onClick={() => filter({ ...filters, page: data.page - 1 })}>Anterior</button>
          <span>Página {data.page}</span>
          <button type="button" className="button-secondary" disabled={disabled || !data.hasMore}
            onClick={() => filter({ ...filters, page: data.page + 1 })}>Siguiente</button>
        </div>
      )}
    </>
  );
}

export function OrganizationWorkOrders({
  organizationId, organizationName, permissions, csrfToken, busy, startAction, finishAction,
  onSessionExpired, onAccessChange, onStockChange, openRequest, onOrderChange,
}: WorkProps) {
  const [filters, setFilters] = useState(initial);
  const [view, setView] = useState<View>({ kind: 'loading' });
  const [notice, setNotice] = useState<Notice>();
  const [uncertain, setUncertain] = useState<Intent>();
  const heading = useRef<HTMLHeadingElement>(null);
  const pending = useRef<AbortController | null>(null);
  const selected = useRef<string | undefined>(undefined);
  const opened = useRef<number | undefined>(undefined);
  const planner = permissions.includes('WORK_ORDERS_PLAN');
  const disabled = busy || view.kind === 'loading' || Boolean(uncertain);

  const load = useCallback(async (id?: string, query = initial, feedback?: Notice, focus = true) => {
    pending.current?.abort();
    const controller = new AbortController();
    pending.current = controller;
    const { signal } = controller;
    selected.current = id;
    setNotice(feedback);
    setView({ kind: 'loading' });
    setFilters(query);
    if (focus) heading.current?.focus();
    try {
      if (id) {
        const order = await workOrdersApi.getOrder(organizationId, id, signal);
        const needsCatalog = order.allowedActions.some((action) => ['plan', 'assign', 'reassign'].includes(action));
        const catalog = needsCatalog ? await workOrdersApi.getCatalog(organizationId, signal)
          : { materials: [], warehouses: [], operators: [] };
        if (!signal.aborted) setView({ kind: 'detail', order, catalog });
      } else {
        const data = await workOrdersApi.list(organizationId, query, signal);
        if (!signal.aborted) setView({ kind: 'list', data });
      }
    } catch (error) {
      if (signal.aborted) return;
      if (hasStatus(error, 401)) return onSessionExpired();
      setView({ kind: 'failed', message: workError(error) });
      if (hasStatus(error, 403) || hasStatus(error, 404)) onAccessChange();
    }
  }, [organizationId, onSessionExpired, onAccessChange]);

  useEffect(() => {
    void load(undefined, initial, undefined, false);
    return () => pending.current?.abort();
  }, [load]);

  useEffect(() => {
    if (!openRequest || disabled || opened.current === openRequest.sequence) return;
    opened.current = openRequest.sequence;
    void load(openRequest.id, filters);
  }, [openRequest, disabled, filters, load]);

  async function submit(intent: Intent) {
    const signal = pending.current?.signal;
    if (!signal || signal.aborted || !startAction()) return;
    setNotice(undefined);
    try {
      const result = await workOrdersApi.send(organizationId, intent, csrfToken, signal);
      if (signal.aborted) return;
      setUncertain(undefined);
      onOrderChange?.();
      if (['reserve', 'release', 'consume', 'cancel'].includes(intent.input.action)) onStockChange();
      await load(result.id, filters, { message: outcomes[intent.input.action] + ' · Versión ' + result.version });
    } catch (error) {
      if (signal.aborted) return;
      if (hasStatus(error, 401)) return onSessionExpired();
      if (error instanceof IdentityRequestError && (typeof error.status !== 'number' || error.status >= 500 || error.status === 429)) {
        setUncertain(intent);
        setNotice({ error: true, message: 'No se pudo confirmar el resultado. Reintentá la misma solicitud. ' + workError(error) });
        return;
      }
      setUncertain(undefined);
      const feedback = { error: true, message: workError(error) };
      if (hasStatus(error, 409)) {
        if (intent.input.action === 'reserve') onStockChange();
        await load(intent.target?.id, filters, feedback);
      } else if (hasStatus(error, 403) || hasStatus(error, 404)) {
        setView({ kind: 'failed', message: feedback.message });
        onAccessChange();
      } else {
        setNotice(feedback);
        heading.current?.focus();
      }
    } finally {
      finishAction();
    }
  }

  function send(input: WorkInput) {
    if (disabled) return;
    const target = view.kind === 'detail' ? { id: view.order.id, version: view.order.version } : undefined;
    void submit({ input, target, requestId: crypto.randomUUID() });
  }

  return (
    <section className="access-panel wo-panel" aria-labelledby="wo-title" aria-busy={busy || view.kind === 'loading'}>
      <div className="wo-row">
        <div>
          <h3 id="wo-title" ref={heading} tabIndex={-1}>Órdenes de trabajo</h3>
          <span className="wo-meta">{organizationName} · {permissions.includes('WORK_ORDERS_READ') ? 'Todas las órdenes' : 'Mis asignaciones'}</span>
        </div>
        <div className="action-row">
          {(view.kind === 'new' || view.kind === 'detail' || view.kind === 'failed') && (
            <button type="button" className="button-secondary" disabled={disabled}
              onClick={() => void load(undefined, filters)}>Volver a órdenes</button>
          )}
          {view.kind !== 'new' && (
            <button type="button" className="button-secondary" disabled={disabled}
              onClick={() => void load(selected.current, filters)}>Actualizar órdenes</button>
          )}
          {planner && view.kind === 'list' && (
            <button type="button" disabled={disabled} onClick={() => {
              setView({ kind: 'new' });
              setNotice(undefined);
              heading.current?.focus();
            }}>Nueva orden de trabajo</button>
          )}
        </div>
      </div>
      {notice && <p role={notice.error ? 'alert' : 'status'} className={notice.error ? 'feedback feedback--error' : 'feedback feedback--notice'}>{notice.message}</p>}
      {uncertain && (
        <div className="action-row">
          <button type="button" disabled={busy} onClick={() => void submit(uncertain)}>Reintentar confirmación</button>
          <button type="button" className="button-secondary" disabled={busy} onClick={() => {
            setUncertain(undefined);
            onStockChange();
            void load(uncertain.target?.id, filters, { message: 'Revisá el historial antes de enviar una nueva solicitud.' });
          }}>Consultar estado</button>
        </div>
      )}
      {view.kind === 'loading' && <p className="muted" role="status">Consultando órdenes…</p>}
      {view.kind === 'failed' && <p className="feedback feedback--error" role="alert">{view.message}</p>}
      {view.kind === 'new' && <NewWorkOrder disabled={disabled} send={send} />}
      {view.kind === 'list' && <OrderList data={view.data} filters={filters} disabled={disabled}
        filter={(query) => void load(undefined, query)} open={(id) => void load(id, filters)} />}
      {view.kind === 'detail' && <WorkOrderDetail key={view.order.id + '/' + view.order.version}
        organizationId={organizationId} order={view.order} catalog={view.catalog} disabled={disabled} send={send} />}
    </section>
  );
}
