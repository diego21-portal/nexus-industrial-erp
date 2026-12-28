import { useCallback, useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { hasStatus, identityErrorMessage, IdentityRequestError } from './api-client';
import { operationsApi, utcDay } from './operations-api';
import type { MetricsQuery, OperationNotice, OperationsMetrics } from './operations-api';

type AsyncView<T> = { phase: 'loading' } | { phase: 'ready'; page: T } | { phase: 'failed'; message: string };
type NoticePage = { page: number; hasMore: boolean; notices: OperationNotice[] };
type SharedProps = { organizationId: string; onSessionExpired: () => void; onAccessChange: () => void };

const messages: Record<OperationNotice['action'], string> = {
  assign: 'Orden asignada',
  reassign: 'Orden reasignada',
  schedule: 'Franja de trabajo programada',
  unschedule: 'Franja de trabajo liberada',
};

const utcTime = new Intl.DateTimeFormat('es-AR', {
  year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'UTC',
});
const percentage = new Intl.NumberFormat('es-AR', { style: 'percent', maximumFractionDigits: 1 });

function describe(error: unknown) {
  const message = identityErrorMessage(error);
  return error instanceof IdentityRequestError && error.correlationId
    ? message + ' Referencia ' + error.correlationId : message;
}

function Pager({ page, hasMore, disabled, label, onPage }: {
  page: number;
  hasMore: boolean;
  disabled?: boolean;
  label: string;
  onPage: (page: number) => void;
}) {
  if (page <= 1 && !hasMore) return null;
  return (
    <nav className="ops-pagination" aria-label={label}>
      <button type="button" className="button-secondary" disabled={disabled || page <= 1} onClick={() => onPage(page - 1)}>Anterior</button>
      <span>Página {page}</span>
      <button type="button" className="button-secondary" disabled={disabled || !hasMore} onClick={() => onPage(page + 1)}>Siguiente</button>
    </nav>
  );
}

export function OperationsInbox({
  organizationId, csrfToken, onSessionExpired, onAccessChange, busy, startAction, finishAction, onOpenOrder, revision,
}: SharedProps & {
  csrfToken: string;
  busy: boolean;
  startAction: () => boolean;
  finishAction: () => void;
  onOpenOrder: (orderId: string) => void;
  revision: number;
}) {
  const [query, setQuery] = useState({ page: 1, attempt: 0 });
  const [view, setView] = useState<AsyncView<NoticePage>>({ phase: 'loading' });
  const [notice, setNotice] = useState<{ text: string; error?: boolean }>();
  const mutation = useRef<AbortController | null>(null);
  const [marking, setMarking] = useState<string | null>(null);

  const reportRead = useCallback((error: unknown) => {
    if (hasStatus(error, 401)) return onSessionExpired();
    setView({ phase: 'failed', message: describe(error) });
    if (hasStatus(error, 403) || hasStatus(error, 404)) onAccessChange();
  }, [onAccessChange, onSessionExpired]);

  useEffect(() => {
    const controller = new AbortController();
    void operationsApi.inbox(organizationId, query.page, controller.signal).then(
      (page) => { if (!controller.signal.aborted) setView({ phase: 'ready', page }); },
      (error: unknown) => { if (!controller.signal.aborted) reportRead(error); },
    );
    return () => controller.abort();
  }, [organizationId, query, reportRead, revision]);

  useEffect(() => () => mutation.current?.abort(), []);

  function load(page: number) {
    setView({ phase: 'loading' });
    setNotice(undefined);
    setQuery((current) => ({ page, attempt: current.attempt + 1 }));
  }

  async function markRead(eventId: string) {
    if (busy || !startAction()) return;
    setNotice(undefined);
    setMarking(eventId);
    const controller = new AbortController();
    mutation.current = controller;
    try {
      const result = await operationsApi.markRead(organizationId, eventId, csrfToken, controller.signal);
      if (controller.signal.aborted) return;
      setView((current) => current.phase === 'ready' ? {
        phase: 'ready',
        page: {
          ...current.page,
          notices: current.page.notices.map((item) => item.eventId === result.eventId
            ? { ...item, readAt: result.readAt } : item),
        },
      } : current);
      setNotice({ text: 'Aviso marcado como leído.' });
    } catch (error) {
      if (controller.signal.aborted) return;
      if (hasStatus(error, 404)) {
        load(query.page);
        setNotice({ text: 'El aviso ya no está disponible.', error: true });
      } else if (hasStatus(error, 403) || hasStatus(error, 401)) reportRead(error);
      else setNotice({ text: describe(error), error: true });
    } finally {
      if (!controller.signal.aborted) setMarking(null);
      mutation.current = null;
      finishAction();
    }
  }

  const items = view.phase === 'ready' ? view.page.notices : [];
  return (
    <section className="access-panel ops-panel" aria-labelledby="ops-inbox-title">
      <header className="ops-toolbar">
        <div>
          <h3 id="ops-inbox-title" tabIndex={-1}>Avisos</h3>
          <p className="muted">Asignaciones y cambios de horario de tus órdenes.</p>
        </div>
        <button type="button" className="button-secondary" disabled={busy || view.phase === 'loading'}
          onClick={() => load(query.page)}>Actualizar avisos</button>
      </header>
      {notice && <p className={'feedback ' + (notice.error ? 'feedback--error' : 'feedback--notice')} role={notice.error ? 'alert' : 'status'}>{notice.text}</p>}
      {view.phase === 'loading' && <p className="muted" role="status">Cargando avisos…</p>}
      {view.phase === 'failed' && <p className="feedback feedback--error" role="alert">{view.message}</p>}
      {view.phase === 'ready' && (
        <>
          {items.length === 0 ? <p className="ops-empty">No hay avisos en esta página.</p> : (
            <ul className="ops-notices">
              {items.map((item) => (
                <li className="ops-notice" key={item.eventId}>
                  <div>
                    <span className="ops-notice__status" data-unread={item.readAt === null}>
                      {item.readAt ? 'Leído' : 'Pendiente'}
                    </span>
                    <p className="ops-notice__title" id={'notice-' + item.eventId}><strong>{item.title}</strong></p>
                    <p className="ops-notice__meta">
                      {messages[item.action]} · <time dateTime={item.occurredAt}>{utcTime.format(new Date(item.occurredAt))} UTC</time>
                    </p>
                  </div>
                  <div className="action-row">
                    <button type="button" className="button-secondary" disabled={busy} aria-describedby={'notice-' + item.eventId} onClick={() => onOpenOrder(item.orderId)}>Ver orden</button>
                    {!item.readAt && (
                      <button type="button" className="button-secondary" disabled={busy} aria-describedby={'notice-' + item.eventId} onClick={() => void markRead(item.eventId)}>
                        {marking === item.eventId ? 'Guardando…' : 'Marcar como leído'}
                      </button>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}
          <Pager page={view.page.page} hasMore={view.page.hasMore} label="Páginas de avisos" disabled={busy} onPage={load} />
        </>
      )}
    </section>
  );
}

function dayRelativeTo(date: Date, days: number) {
  const shifted = new Date(date);
  shifted.setUTCDate(shifted.getUTCDate() + days);
  return shifted.toISOString().slice(0, 10);
}

function initialMetricsQuery(): MetricsQuery {
  const today = new Date();
  return { from: dayRelativeTo(today, -29), to: dayRelativeTo(today, 1), page: 1, consumptionPage: 1 };
}

export function OperationsOverview({ organizationId, onSessionExpired, onAccessChange, busy }: SharedProps & { busy: boolean }) {
  const [query, setQuery] = useState(initialMetricsQuery);
  const [feedback, setFeedback] = useState<string>();
  const [view, setView] = useState<AsyncView<OperationsMetrics>>({ phase: 'loading' });

  useEffect(() => {
    const controller = new AbortController();
    void operationsApi.metrics(organizationId, query, controller.signal).then(
      (page) => { if (!controller.signal.aborted) setView({ phase: 'ready', page }); },
      (error: unknown) => {
        if (controller.signal.aborted) return;
        if (hasStatus(error, 401)) return onSessionExpired();
        setView({ phase: 'failed', message: describe(error) });
        if (hasStatus(error, 403) || hasStatus(error, 404)) onAccessChange();
      },
    );
    return () => controller.abort();
  }, [organizationId, query, onAccessChange, onSessionExpired]);

  function load(next: MetricsQuery) {
    setFeedback(undefined);
    setView({ phase: 'loading' });
    setQuery(next);
  }

  function applyPeriod(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const from = String(form.get('from') ?? '');
    const to = String(form.get('to') ?? '');
    if (!utcDay(from) || !utcDay(to) || from >= to || Date.parse(to) - Date.parse(from) > 90 * 86_400_000) {
      setFeedback('Elegí un período de hasta 90 días con la fecha final posterior a la inicial.');
      return;
    }
    load({ from, to, page: 1, consumptionPage: 1 });
  }

  return (
    <section className="access-panel ops-panel" aria-labelledby="ops-metrics-title">
      <header className="ops-toolbar">
        <div>
          <h3 id="ops-metrics-title" tabIndex={-1}>Indicadores</h3>
          <p className="muted">Cierres programados y consumo de materiales por activo.</p>
        </div>
      </header>
      <form className="form-inline ops-filter" onSubmit={applyPeriod}>
        <label className="field"><span>Desde UTC</span><input name="from" type="date" required defaultValue={query.from} /></label>
        <label className="field"><span>Hasta UTC</span><input name="to" type="date" required defaultValue={query.to} /></label>
        <button type="submit" disabled={busy || view.phase === 'loading'}>Aplicar período</button>
      </form>
      <p className="muted ops-note">La fecha final queda excluida del período.</p>
      {feedback && <p className="feedback feedback--error" role="alert">{feedback}</p>}
      {view.phase === 'loading' && <p className="muted" role="status">Cargando indicadores…</p>}
      {view.phase === 'failed' && <p className="feedback feedback--error" role="alert">{view.message}</p>}
      {view.phase === 'ready' && (
        <>
          <section aria-labelledby="ops-completion-title">
            <h4 id="ops-completion-title">Puntualidad de cierres</h4>
            <p className="muted ops-note">Cierres hasta el final programado sobre el total de órdenes con franja vigente que cerraron en el período.</p>
            {view.page.completion.assets.length === 0 ? <p className="ops-empty">No hubo cierres programados en el período.</p> : (
              <ul className="ops-scorecards">
                {view.page.completion.assets.map((item) => (
                  <li className="ops-scorecard" key={item.assetId}>
                    <span className="ops-asset-code">{item.assetCode}</span>
                    <strong>{item.assetName}</strong>
                    <span className="ops-scorecard__value">{percentage.format(item.onTime / item.closed)}</span>
                    <meter aria-label={'Puntualidad de ' + item.assetName} min={0} max={item.closed} value={item.onTime} />
                    <span>{item.onTime} de {item.closed} en horario</span>
                  </li>
                ))}
              </ul>
            )}
            <Pager page={query.page} hasMore={view.page.completion.hasMore} label="Páginas de puntualidad" disabled={busy}
              onPage={(page) => load({ ...query, page })} />
          </section>
          {view.page.consumption && (
            <section aria-labelledby="ops-consumption-title">
              <h4 id="ops-consumption-title">Consumo por activo</h4>
              <p className="muted ops-note">Movimientos de consumo de las órdenes vinculadas a un activo, agrupados por material y unidad.</p>
              {view.page.consumption.items.length === 0 ? <p className="ops-empty">No hubo consumo vinculado a un activo en el período.</p> : (
                <ul className="ops-consumptions">
                  {view.page.consumption.items.map((item) => (
                    <li key={item.assetId + '/' + item.materialId}>
                      <div><strong>{item.assetName}</strong><span>{item.assetCode} · {item.sku}</span></div>
                      <div className="ops-quantity"><strong>{item.quantity.replace('.', ',')}</strong> {item.unit}</div>
                    </li>
                  ))}
                </ul>
              )}
              <Pager page={query.consumptionPage} hasMore={view.page.consumption.hasMore} label="Páginas de consumo" disabled={busy}
                onPage={(consumptionPage) => load({ ...query, consumptionPage })} />
            </section>
          )}
        </>
      )}
    </section>
  );
}
