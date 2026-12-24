import { useEffect, useState, type FormEvent } from 'react';
import { workOrdersApi, type DrawingOptions, type WorkInput } from './work-orders-api';
import { commands, workError } from './work-order-labels';

type OptionState = { kind: 'loading' } | { kind: 'error'; message: string } | { kind: 'ready'; data: DrawingOptions };

export function AttachDrawingForm({ organizationId, orderId, disabled, send }: {
  organizationId: string;
  orderId: string;
  disabled: boolean;
  send: (input: WorkInput) => void;
}) {
  const [filters, setFilters] = useState({ page: 1, search: '' });
  const [state, setState] = useState<OptionState>({ kind: 'loading' });

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    void workOrdersApi.documentOptions(organizationId, orderId, filters, signal).then(
      (data) => { if (!signal.aborted) setState({ kind: 'ready', data }); },
      (error: unknown) => { if (!signal.aborted) setState({ kind: 'error', message: workError(error) }); },
    );
    return () => controller.abort();
  }, [organizationId, orderId, filters]);

  function load(page: number, search = filters.search) {
    setState({ kind: 'loading' });
    setFilters({ page, search });
  }

  function search(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const value = new FormData(event.currentTarget).get('search');
    load(1, typeof value === 'string' ? value.trim() : '');
  }

  function attach(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (disabled || state.kind !== 'ready') return;
    const revisionId = new FormData(event.currentTarget).get('revisionId');
    if (state.data.documents.some((row) => row.revisionId === revisionId) && typeof revisionId === 'string') {
      send({ action: 'attach-document', revisionId });
    }
  }

  return (
    <>
      <form className="wo-drawing-search" onSubmit={search}>
        <label className="field">Código o nombre del plano
          <input type="search" name="search" maxLength={120} disabled={disabled} />
        </label>
        <button type="submit" className="button-secondary" disabled={disabled || state.kind === 'loading'}>Buscar planos</button>
      </form>
      {state.kind === 'loading' && <p role="status" className="muted">Consultando las revisiones aprobadas…</p>}
      {state.kind === 'error' && (
        <div>
          <p role="alert" className="feedback feedback--error">{state.message}</p>
          <button type="button" className="button-secondary" disabled={disabled}
            onClick={() => load(filters.page)}>Reintentar consulta</button>
        </div>
      )}
      {state.kind === 'ready' && (
        <>
          {state.data.documents.length > 0 ? (
            <form onSubmit={attach}>
              <fieldset className="wo-form" disabled={disabled}>
                <legend>Vincular la revisión a esta orden</legend>
                <label className="field">Revisión aprobada
                  <select name="revisionId" defaultValue="" required>
                    <option value="" disabled>Elegí una revisión aprobada</option>
                    {state.data.documents.map(({ revisionId, code, number, name }) => (
                      <option key={revisionId} value={revisionId}>{code} · Revisión {number} · {name}</option>
                    ))}
                  </select>
                </label>
                <p>La orden conserva esta revisión aunque se aprueben otras.</p>
                <button type="submit">{commands['attach-document']}</button>
              </fieldset>
            </form>
          ) : <p className="muted">No hay revisiones aprobadas disponibles para esta orden.</p>}
          {(state.data.page > 1 || state.data.hasMore) && (
            <div className="wo-row">
              <button type="button" className="button-secondary" disabled={disabled || state.data.page <= 1}
                onClick={() => load(state.data.page - 1)}>Revisiones anteriores</button>
              <span>Página {state.data.page}</span>
              <button type="button" className="button-secondary" disabled={disabled || !state.data.hasMore}
                onClick={() => load(state.data.page + 1)}>Revisiones siguientes</button>
            </div>
          )}
        </>
      )}
    </>
  );
}
