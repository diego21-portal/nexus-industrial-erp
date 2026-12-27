
import { useCallback, useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { hasStatus, IdentityRequestError, identityErrorMessage } from './api-client';
import { ProductionEditor, ProductionPagination, SlotTimes, useProductionAccess } from './ProductionEditor';
import type { ProductionInput } from './ProductionEditor';
import { productionApi, utcFromInput } from './production-api';
import type { AgendaBooking, AgendaQuery, Page, PageQuery, ProductionDetail, ProductionOrder } from './production-api';
import { statusNames } from './work-order-labels';
import { workOrdersApi } from './work-orders-api';
import './production.css';

type AgendaTarget = { kind: 'agenda' } & AgendaQuery;
type OrdersTarget = { kind: 'orders' } & PageQuery;
type DetailTarget = { kind: 'detail'; id: string };
type Target = AgendaTarget | OrdersTarget | DetailTarget;
type View =
  | { kind: 'loading' }
  | { kind: 'failed'; message: string }
  | { kind: 'agenda'; query: AgendaTarget; data: Page<AgendaBooking> }
  | { kind: 'orders'; query: OrdersTarget; data: Page<ProductionOrder> }
  | { kind: 'detail'; data: ProductionDetail };
type Notice = { error: boolean; message: string };
type Attempt = { input: ProductionInput; target: { id: string; version: number }; requestId: string };

type ProductionProps = {
  organizationId: string;
  csrfToken: string;
  revision: number;
  busy: boolean;
  startAction: () => boolean;
  finishAction: () => void;
  onSessionExpired: () => void;
  onAccessChange: () => void;
  onOpenOrder: (id: string) => void;
};

const feedback = {
  schedule: 'Franja guardada.',
  unschedule: 'Franja liberada.',
  'add-dependency': 'Dependencia agregada.',
  'remove-dependency': 'Dependencia quitada.',
} as const;

function errorMessage(error: unknown) {
  if (!(error instanceof IdentityRequestError)) return identityErrorMessage(error);
  const messages: Record<string, string> = {
    SCHEDULE_OVERLAP: 'La máquina ya tiene una franja reservada en ese horario.',
    DEPENDENCY_CYCLE: 'La dependencia formaría un ciclo entre órdenes.',
    DEPENDENCY_TIME_CONFLICT: 'La predecesora debe terminar a más tardar cuando comienza la orden siguiente.',
    DEPENDENCY_ALREADY_EXISTS: 'La predecesora ya está vinculada.',
    DEPENDENCY_LIMIT: 'La orden alcanzó el máximo de dependencias.',
    DEPENDENCY_NOT_FOUND: 'La dependencia ya no existe.',
    PREDECESSOR_CANCELLED: 'Seleccioná una predecesora activa.',
    BOOKING_NOT_FOUND: 'La orden ya no tiene una franja vigente.',
    ASSET_MISMATCH: 'La máquina debe coincidir con la del plan preventivo.',
    STALE_VERSION: 'Otra persona cambió esta OT. Revisá la versión actual antes de guardar.',
    INVALID_STATE: 'Solo se pueden editar franjas y dependencias de órdenes planificadas o asignadas.',
    REQUEST_REUSED: 'La clave de la operación ya fue usada con otros datos. Consultá el estado actual.',
  };
  const message = (error.code && messages[error.code]) || identityErrorMessage(error);
  return error.correlationId ? message + ' Referencia ' + error.correlationId : message;
}

function recentAgenda(): AgendaTarget {
  const base = new Date();
  base.setUTCHours(0, 0, 0, 0);
  const from = base.toISOString();
  base.setUTCDate(base.getUTCDate() + 7);
  return { kind: 'agenda', from, to: base.toISOString(), page: 1 };
}

function Agenda({ query, data, disabled, load, open }: {
  query: AgendaTarget; data: Page<AgendaBooking>; disabled: boolean;
  load: (target: AgendaTarget) => void; open: (id: string) => void;
}) {
  const [error, setError] = useState('');

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (disabled) return;
    const form = new FormData(event.currentTarget);
    const from = utcFromInput(String(form.get('from')) + 'T00:00');
    const to = utcFromInput(String(form.get('to')) + 'T00:00');
    if (!from || !to || from >= to || Date.parse(to) - Date.parse(from) > 31 * 86_400_000) {
      setError('Elegí un intervalo de uno a 31 días. La fecha final queda fuera de la consulta.');
      return;
    }
    setError('');
    load({ kind: 'agenda', from, to, page: 1 });
  }

  return (
    <>
      <form className="production-search" onSubmit={submit}>
        <label className="field">
          <span>Desde (UTC)</span>
          <input name="from" type="date" defaultValue={query.from.slice(0, 10)} required disabled={disabled} />
        </label>
        <label className="field">
          <span>Hasta (UTC)</span>
          <input name="to" type="date" defaultValue={query.to.slice(0, 10)} required disabled={disabled} />
        </label>
        <button type="submit" className="button-secondary" disabled={disabled}>Consultar agenda</button>
      </form>
      <p className="muted">La consulta va hasta el comienzo de la fecha final. Seleccioná una franja para abrir su orden.</p>
      {error && <p role="alert" className="feedback feedback--error">{error}</p>}
      {!data.items.length ? <p className="muted">No hay franjas vigentes en estas fechas.</p> : (
        <ul className="production-list">
          {data.items.map((booking) => (
            <li key={booking.orderId}>
              <button type="button" className="production-link" disabled={disabled}
                aria-label={'Planificar ' + booking.title} onClick={() => open(booking.orderId)}>
                <strong>{booking.title}</strong>
                <span>{booking.code} · {booking.name} · {statusNames[booking.status]}</span>
                <span><SlotTimes slot={booking} /></span>
              </button>
            </li>
          ))}
        </ul>
      )}
      <ProductionPagination page={data.page} hasMore={data.hasMore} disabled={disabled}
        toPage={(page) => load({ ...query, page })} />
    </>
  );
}

function Orders({ query, data, disabled, load, open }: {
  query: OrdersTarget; data: Page<ProductionOrder>; disabled: boolean;
  load: (target: OrdersTarget) => void; open: (id: string) => void;
}) {
  return (
    <>
      <form className="production-search" onSubmit={(event) => {
        event.preventDefault();
        if (!disabled) load({ kind: 'orders', page: 1, search: String(new FormData(event.currentTarget).get('search')).trim() });
      }}>
        <label className="field">
          <span>Título de la orden</span>
          <input type="search" name="search" maxLength={120} defaultValue={query.search} disabled={disabled} />
        </label>
        <button className="button-secondary" type="submit" disabled={disabled}>Buscar OT</button>
      </form>
      {!data.items.length ? <p className="muted">No hay órdenes que coincidan con la búsqueda.</p> : (
        <ul className="production-list">
          {data.items.map((order) => (
            <li key={order.id}>
              <button type="button" className="production-link" disabled={disabled}
                aria-label={'Planificar ' + order.title} onClick={() => open(order.id)}>
                <strong>{order.title}</strong>
                <span>{statusNames[order.status]} · {order.booking ? order.booking.code : 'Sin franja reservada'}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      <ProductionPagination page={data.page} hasMore={data.hasMore} disabled={disabled}
        toPage={(page) => load({ ...query, page })} />
    </>
  );
}

export function OrganizationProduction({
  organizationId, csrfToken, revision, busy, startAction, finishAction, onSessionExpired, onAccessChange, onOpenOrder,
}: ProductionProps) {
  const [view, setView] = useState<View>({ kind: 'loading' });
  const [notice, setNotice] = useState<Notice>();
  const [attempt, setAttempt] = useState<Attempt>();
  const heading = useRef<HTMLHeadingElement>(null);
  const request = useRef<AbortController | null>(null);
  const agenda = useRef<AgendaTarget>(recentAgenda());
  const orders = useRef<OrdersTarget>({ kind: 'orders', page: 1, search: '' });
  const selected = useRef<Target>(agenda.current);
  const revisionLoaded = useRef(revision);
  const reportAccessError = useProductionAccess(onSessionExpired, onAccessChange);
  const disabled = busy || Boolean(attempt) || view.kind === 'loading';

  const load = useCallback(async (target: Target, focus = true) => {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    const { signal } = controller;
    selected.current = target;
    if (target.kind === 'agenda') agenda.current = target;
    if (target.kind === 'orders') orders.current = target;
    setView({ kind: 'loading' });
    if (focus) heading.current?.focus();
    try {
      let response: View;
      switch (target.kind) {
        case 'agenda':
          response = { kind: 'agenda', query: target, data: await productionApi.agenda(organizationId, target, signal) };
          break;
        case 'orders':
          response = { kind: 'orders', query: target, data: await productionApi.orders(organizationId, target, signal) };
          break;
        case 'detail':
          response = { kind: 'detail', data: await productionApi.order(organizationId, target.id, signal) };
          break;
      }
      if (!signal.aborted) setView(response);
    } catch (error) {
      if (signal.aborted) return;
      setView({ kind: 'failed', message: errorMessage(error) });
      reportAccessError(error);
    }
  }, [organizationId, reportAccessError]);

  useEffect(() => {
    void load(agenda.current, false);
    return () => request.current?.abort();
  }, [load]);

  useEffect(() => {
    if (revision === revisionLoaded.current || disabled) return;
    revisionLoaded.current = revision;
    void load(selected.current, false);
  }, [revision, disabled, load]);

  function navigate(target: Target) {
    setNotice(undefined);
    void load(target);
  }

  async function submit(command: Attempt) {
    const signal = request.current?.signal;
    if (!signal || signal.aborted || !startAction()) return;
    const target: DetailTarget = { kind: 'detail', id: command.target.id };
    setNotice(undefined);
    try {
      await workOrdersApi.send(organizationId, command, csrfToken, signal);
      if (signal.aborted) return;
      setAttempt(undefined);
      setNotice({ error: false, message: feedback[command.input.action] });
      await load(target);
    } catch (error) {
      if (signal.aborted) return;
      if (error instanceof IdentityRequestError && (typeof error.status !== 'number' || error.status >= 500
        || error.status === 408 || error.status === 429)) {
        setAttempt(command);
        setNotice({ error: true, message: 'No se pudo confirmar la operación. Podés reintentar el mismo cambio. ' + errorMessage(error) });
        heading.current?.focus();
        return;
      }
      setAttempt(undefined);
      if (reportAccessError(error)) {
        setView({ kind: 'failed', message: errorMessage(error) });
      } else {
        setNotice({ error: true, message: errorMessage(error) });
        if (hasStatus(error, 404) || (error instanceof IdentityRequestError &&
          ['STALE_VERSION', 'INVALID_STATE', 'DEPENDENCY_NOT_FOUND', 'BOOKING_NOT_FOUND'].includes(error.code ?? ''))) {
          await load(target);
        } else {
          heading.current?.focus();
        }
      }
    } finally {
      finishAction();
    }
  }

  function change(input: ProductionInput) {
    if (disabled || view.kind !== 'detail' || !view.data.canEdit) return;
    const { id, version } = view.data;
    void submit({ input, target: { id, version }, requestId: crypto.randomUUID() });
  }

  const open = (id: string) => navigate({ kind: 'detail', id });
  return (
    <section className="access-panel production-panel" aria-labelledby="production-title" aria-busy={busy || view.kind === 'loading'}>
      <header className="production-toolbar">
        <h3 id="production-title" ref={heading} tabIndex={-1}>Agenda de producción</h3>
        <div className="action-row">
          <button type="button" className="button-secondary" disabled={disabled}
            onClick={() => navigate(agenda.current)}>Ver agenda</button>
          <button type="button" className="button-secondary" disabled={disabled}
            onClick={() => navigate(orders.current)}>Órdenes para planificar</button>
          <button type="button" className="button-secondary" disabled={disabled}
            onClick={() => navigate(selected.current)}>Actualizar producción</button>
        </div>
      </header>
      {notice && <p role={notice.error ? 'alert' : 'status'}
        className={notice.error ? 'feedback feedback--error' : 'feedback feedback--notice'}>{notice.message}</p>}
      {attempt && (
        <div className="action-row">
          <button type="button" disabled={busy} onClick={() => void submit(attempt)}>Reintentar cambio</button>
          <button type="button" className="button-secondary" disabled={busy} onClick={() => {
            setAttempt(undefined);
            navigate(selected.current);
          }}>Consultar estado</button>
        </div>
      )}
      {view.kind === 'loading' && <p role="status" className="muted">Consultando producción…</p>}
      {view.kind === 'failed' && <p role="alert" className="feedback feedback--error">{view.message}</p>}
      {view.kind === 'agenda' && <Agenda key={view.query.from + view.query.to} query={view.query}
        data={view.data} load={navigate} open={open} disabled={disabled} />}
      {view.kind === 'orders' && <Orders key={view.query.search} query={view.query}
        data={view.data} load={navigate} open={open} disabled={disabled} />}
      {view.kind === 'detail' && <ProductionEditor key={view.data.id + ':' + view.data.version}
        organizationId={organizationId} detail={view.data} disabled={disabled} onChange={change}
        reportAccessError={reportAccessError} viewWorkOrder={onOpenOrder} />}
    </section>
  );
}
