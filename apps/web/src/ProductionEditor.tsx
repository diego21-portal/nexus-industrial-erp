
import { useCallback, useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { hasStatus, identityErrorMessage } from './api-client';
import { productionApi, utcFromInput } from './production-api';
import type { Page, PageQuery, ProductionDetail, ProductionSlot } from './production-api';
import { statusNames } from './work-order-labels';

export type ProductionInput =
  | { action: 'schedule'; assetId: string; startsAt: string; endsAt: string }
  | { action: 'unschedule' }
  | { action: 'add-dependency' | 'remove-dependency'; predecessorId: string };

const dateTime = new Intl.DateTimeFormat('es-AR', {
  dateStyle: 'short', timeStyle: 'medium', timeZone: 'UTC',
});

export function SlotTimes({ slot }: { slot: ProductionSlot }) {
  return (
    <>
      <time dateTime={slot.startsAt}>{dateTime.format(new Date(slot.startsAt))}</time>
      {' – '}
      <time dateTime={slot.endsAt}>{dateTime.format(new Date(slot.endsAt))}</time>
      {' UTC'}
    </>
  );
}

export function ProductionPagination({ page, hasMore, disabled, toPage }: {
  page: number; hasMore: boolean; disabled: boolean; toPage: (page: number) => void;
}) {
  if (!hasMore && page === 1) return null;
  return (
    <div className="production-pagination">
      <button type="button" className="button-secondary" disabled={disabled || page === 1}
        onClick={() => toPage(page - 1)}>Anterior</button>
      <span>Página {page}</span>
      <button type="button" className="button-secondary" disabled={disabled || !hasMore}
        onClick={() => toPage(page + 1)}>Siguiente</button>
    </div>
  );
}

type Option = { id: string; label: string };
type PickerProps = {
  label: string;
  searchLabel: string;
  searchButton: string;
  disabled: boolean;
  read: (query: PageQuery, signal: AbortSignal) => Promise<Page<Option>>;
  selection: Option | null;
  select: (next: Option | null) => void;
  reportAccessError: (error: unknown) => boolean;
};

function CandidatePicker({ label, searchLabel, searchButton, disabled, read, selection, select, reportAccessError }: PickerProps) {
  const [filter, setFilter] = useState({ page: 1, search: '' });
  const [search, setSearch] = useState('');
  const [view, setView] = useState<{ kind: 'loading' } | { kind: 'failed'; message: string } |
    { kind: 'ready'; page: Page<Option> }>({ kind: 'loading' });
  const loading = view.kind === 'loading';
  const options = view.kind === 'ready' ? view.page.items : [];
  const choices = selection && !options.some(({ id }) => id === selection.id) ? [selection, ...options] : options;

  useEffect(() => {
    const request = new AbortController();
    void read(filter, request.signal).then((page) => {
      if (!request.signal.aborted) setView({ kind: 'ready', page });
    }, (error: unknown) => {
      if (!request.signal.aborted) {
        setView({ kind: 'failed', message: identityErrorMessage(error) });
        reportAccessError(error);
      }
    });
    return () => request.abort();
  }, [filter, read, reportAccessError]);

  function move(next: PageQuery) {
    setView({ kind: 'loading' });
    setFilter(next);
  }

  return (
    <div className="production-picker" aria-busy={loading}>
      <div className="production-search">
        <label className="field">
          <span>{searchLabel}</span>
          <input type="search" maxLength={120} disabled={disabled || loading}
            value={search} onChange={(event) => setSearch(event.currentTarget.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault();
                move({ page: 1, search: search.trim() });
              }
            }} />
        </label>
        <button type="button" className="button-secondary" disabled={disabled || loading}
          onClick={() => move({ page: 1, search: search.trim() })}>{searchButton}</button>
      </div>
      {loading && <p role="status" className="muted">Buscando opciones…</p>}
      {view.kind === 'failed' && <p role="alert" className="feedback feedback--error">{view.message}</p>}
      {view.kind === 'ready' && options.length === 0 && <p className="muted">No hay coincidencias en esta página.</p>}
      <label className="field">
        <span>{label}</span>
        <select aria-label={label} value={selection?.id ?? ''} disabled={disabled || loading || view.kind === 'failed'} required
          onChange={(event) => select(choices.find(({ id }) => id === event.currentTarget.value) ?? null)}>
          <option value="">Seleccioná una opción</option>
          {choices.map(({ id, label }) => <option key={id} value={id}>{label}</option>)}
        </select>
      </label>
      {view.kind === 'ready' && <ProductionPagination page={view.page.page} hasMore={view.page.hasMore}
        disabled={disabled} toPage={(page) => move({ ...filter, page })} />}
    </div>
  );
}

type EditorProps = {
  organizationId: string;
  detail: ProductionDetail;
  disabled: boolean;
  onChange: (input: ProductionInput) => void;
  reportAccessError: (error: unknown) => boolean;
};

function SlotEditor({ organizationId, detail, disabled, onChange, reportAccessError }: EditorProps) {
  const [machine, setMachine] = useState<Option | null>(detail.booking
    ? { id: detail.booking.assetId, label: detail.booking.code + ' · ' + detail.booking.name } : null);
  const [error, setError] = useState('');
  const read = useCallback(async (query: PageQuery, signal: AbortSignal) => {
    const result = await productionApi.assets(organizationId, query, signal);
    return { ...result, items: result.items.map(({ id, code, name }) => ({ id, label: code + ' · ' + name })) };
  }, [organizationId]);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (disabled) return;
    const data = new FormData(event.currentTarget);
    const assetId = detail.requiredAssetId ?? machine?.id;
    const startsAt = utcFromInput(String(data.get('startsAt') ?? ''));
    const endsAt = utcFromInput(String(data.get('endsAt') ?? ''));
    if (!assetId || !startsAt || !endsAt || startsAt >= endsAt) {
      setError('Elegí una máquina y un fin posterior al inicio.');
      return;
    }
    if (Date.parse(endsAt) - Date.parse(startsAt) > 7 * 86_400_000) {
      setError('La franja admite un máximo de siete días.');
      return;
    }
    setError('');
    onChange({ action: 'schedule', assetId, startsAt, endsAt });
  }

  return (
    <form className="form-stack production-form" onSubmit={submit}>
      {detail.requiredAssetId ? (
        <label className="field">
          <span>Máquina</span>
          <select aria-label="Máquina" disabled value={detail.requiredAssetId}>
            <option value={detail.requiredAssetId}>{machine?.label ?? 'Máquina del plan preventivo'}</option>
          </select>
        </label>
      ) : (
        <CandidatePicker label="Máquina" searchLabel="Código o nombre de máquina" searchButton="Buscar máquina"
          disabled={disabled} read={read} selection={machine} select={setMachine}
          reportAccessError={reportAccessError} />
      )}
      <p className="muted">Una franja puede comenzar justo cuando termina la anterior.</p>
      <div className="production-dates">
        <label className="field">
          <span>Inicio (UTC)</span>
          <input type="datetime-local" name="startsAt" step={0.001} min="1900-01-01T00:00"
            defaultValue={detail.booking?.startsAt.slice(0, -1)} required disabled={disabled} />
        </label>
        <label className="field">
          <span>Fin (UTC)</span>
          <input type="datetime-local" name="endsAt" step={0.001} min="1900-01-01T00:00"
            defaultValue={detail.booking?.endsAt.slice(0, -1)} required disabled={disabled} />
        </label>
      </div>
      {error && <p className="feedback feedback--error" role="alert">{error}</p>}
      <div className="action-row">
        <button type="submit" disabled={disabled || (!detail.requiredAssetId && !machine)}>
          {detail.booking ? 'Reprogramar franja' : 'Reservar franja'}
        </button>
        {detail.booking && <button type="button" className="button-secondary" disabled={disabled}
          onClick={() => onChange({ action: 'unschedule' })}>Liberar franja</button>}
      </div>
    </form>
  );
}

function DependencyEditor({ organizationId, detail, disabled, onChange, reportAccessError }: EditorProps) {
  const [predecessor, setPredecessor] = useState<Option | null>(null);
  const read = useCallback(async (query: PageQuery, signal: AbortSignal) => {
    const result = await productionApi.orders(organizationId, query, signal);
    const excluded = new Set([detail.id, ...detail.predecessors.map(({ id }) => id)]);
    return {
      ...result,
      items: result.items.filter(({ id, status }) => !excluded.has(id) && status !== 'CANCELADA')
        .map(({ id, title, status }) => ({ id, label: title + ' · ' + statusNames[status] })),
    };
  }, [organizationId, detail.id, detail.predecessors]);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!disabled && predecessor) onChange({ action: 'add-dependency', predecessorId: predecessor.id });
  }

  return (
    <form className="form-stack production-form" onSubmit={submit}>
      <CandidatePicker label="OT predecesora" searchLabel="Título de la predecesora" searchButton="Buscar predecesora"
        disabled={disabled} read={read} selection={predecessor} select={setPredecessor}
        reportAccessError={reportAccessError} />
      <div className="action-row">
        <button type="submit" disabled={disabled || !predecessor}>Agregar dependencia</button>
      </div>
    </form>
  );
}

export function ProductionEditor({
  organizationId, detail, disabled, onChange, reportAccessError, viewWorkOrder,
}: EditorProps & { viewWorkOrder: (id: string) => void }) {
  const props = { organizationId, detail, disabled, onChange, reportAccessError };
  return (
    <article aria-labelledby="production-order-title" className="production-order">
      <header className="production-toolbar">
        <div>
          <h4 id="production-order-title">{detail.title}</h4>
          <p className="muted">{statusNames[detail.status]} · Versión {detail.version}</p>
        </div>
        <button type="button" className="button-secondary" disabled={disabled}
          onClick={() => viewWorkOrder(detail.id)}>Ver OT</button>
      </header>
      <section aria-labelledby="booking-production-title" className="production-card">
        <h5 id="booking-production-title">Franja de máquina</h5>
        {detail.booking ? (
          <p>
            <strong>{detail.booking.code} · {detail.booking.name}</strong><br />
            <SlotTimes slot={detail.booking} />
          </p>
        ) : <p className="muted">La orden no tiene una franja reservada.</p>}
        {detail.canEdit ? <SlotEditor {...props} /> : (
          <p className="muted">{['PLANIFICADA', 'ASIGNADA'].includes(detail.status)
            ? 'Tu rol permite consultar la planificación de esta OT.'
            : 'Las franjas y dependencias se editan durante la planificación o asignación.'}</p>
        )}
      </section>
      <section aria-labelledby="dependency-production-title" className="production-card">
        <h5 id="dependency-production-title">Dependencias</h5>
        <p className="muted">Si ambas órdenes tienen franja, la predecesora debe terminar a más tardar cuando empiece esta orden.</p>
        {!detail.predecessors.length && <p className="muted">Todavía no hay predecesoras.</p>}
        {detail.predecessors.length > 0 && (
          <ul className="production-list">
            {detail.predecessors.map(({ id, title, status }) => (
              <li className="production-toolbar" key={id}>
                <span>{title} · {statusNames[status]}</span>
                {detail.canEdit && <button type="button" className="button-secondary" aria-label={'Quitar dependencia de ' + title}
                  disabled={disabled} onClick={() => onChange({ action: 'remove-dependency', predecessorId: id })}>
                  Quitar dependencia
                </button>}
              </li>
            ))}
          </ul>
        )}
        {detail.canEdit && <DependencyEditor {...props} />}
      </section>
    </article>
  );
}

export function useProductionAccess(onSessionExpired: () => void, onAccessChange: () => void) {
  return useCallback((error: unknown) => {
    if (hasStatus(error, 401)) onSessionExpired();
    else if (hasStatus(error, 403)) onAccessChange();
    else return false;
    return true;
  }, [onSessionExpired, onAccessChange]);
}
