import { useCallback, useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { hasStatus, IdentityRequestError, identityErrorMessage } from './api-client';
import { documentsApi, maxPdfBytes, revisionFilePath } from './documents-api';
import type { DrawingDetail, DrawingInput, DrawingPage, UploadIntent } from './documents-api';
import type { OrganizationPermission } from './identity-api';
import './documents.css';

type Listing = { kind: 'list'; page: number; search: string };
type DrawingTarget = { kind: 'detail'; id: string; page: number };
type Target = Listing | DrawingTarget;
type View =
  | { kind: 'loading' }
  | { kind: 'error'; message: string }
  | { kind: 'list'; data: DrawingPage; target: Listing }
  | { kind: 'detail'; data: DrawingDetail; target: DrawingTarget };
type Feedback = { message: string; error?: boolean };
type Props = {
  organizationId: string;
  userId: string;
  permissions: OrganizationPermission[];
  csrfToken: string;
  busy: boolean;
  startAction: () => boolean;
  finishAction: () => void;
  onSessionExpired: () => void;
  onAccessChange: () => void;
};
type Command =
  | { kind: 'create'; input: DrawingInput }
  | { kind: 'upload'; intent: UploadIntent }
  | { kind: 'approve'; revisionId: string };

const initial: Listing = { kind: 'list', page: 1, search: '' };
const detailTarget = (id: string): DrawingTarget => ({ kind: 'detail', id, page: 1 });
const formatTime = new Intl.DateTimeFormat('es-AR', { dateStyle: 'short', timeStyle: 'short' });
const formatSize = new Intl.NumberFormat('es-AR', { maximumFractionDigits: 1 });
const errors: Record<string, string> = {
  DOCUMENT_CODE_EXISTS: 'Ya existe un plano con ese código.',
  REQUEST_REUSED: 'El identificador de esa carga ya se usó con otro archivo.',
  FILE_TOO_LARGE: 'El PDF supera el límite de 2 MiB.',
  INVALID_FILE_TYPE: 'Elegí un PDF con el formato admitido.',
  FILE_TIMEOUT: 'La carga superó el tiempo disponible.',
};

function describeError(error: unknown) {
  if (!(error instanceof IdentityRequestError)) return identityErrorMessage(error);
  const text = (error.code && errors[error.code]) || identityErrorMessage(error);
  return error.correlationId ? text + ' Referencia ' + error.correlationId : text;
}

function uncertainResponse(error: unknown) {
  return error instanceof IdentityRequestError
    && (typeof error.status !== 'number' || error.status >= 500 || error.status === 408 || error.status === 429);
}

function Pagination({ page, hasMore, disabled, onPage }: {
  page: number; hasMore: boolean; disabled: boolean; onPage: (page: number) => void;
}) {
  if (page === 1 && !hasMore) return null;
  return (
    <nav className="drawings-row" aria-label="Páginas de planos">
      <button className="button-secondary" type="button" disabled={disabled || page === 1}
        onClick={() => onPage(page - 1)}>Anterior</button>
      <span>Página {page}</span>
      <button className="button-secondary" type="button" disabled={disabled || !hasMore}
        onClick={() => onPage(page + 1)}>Siguiente</button>
    </nav>
  );
}

function PlanForm({ disabled, onCancel, onSave }: {
  disabled: boolean; onCancel: () => void; onSave: (input: DrawingInput) => void;
}) {
  const codeField = useRef<HTMLInputElement>(null);
  useEffect(() => codeField.current?.focus(), []);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (disabled) return;
    const data = new FormData(event.currentTarget);
    onSave({ code: String(data.get('code') ?? '').trim(), name: String(data.get('name') ?? '').trim() });
  }

  return (
    <form className="drawings-form" onSubmit={submit}>
      <label className="field">Código del plano
        <input ref={codeField} name="code" maxLength={64} required disabled={disabled} />
      </label>
      <label className="field">Nombre del plano
        <input name="name" maxLength={120} required disabled={disabled} />
      </label>
      <div className="action-row">
        <button type="submit" disabled={disabled}>Guardar plano</button>
        <button type="button" className="button-secondary" disabled={disabled} onClick={onCancel}>Cancelar</button>
      </div>
    </form>
  );
}

function UploadForm({ disabled, onCancel, onUpload }: {
  disabled: boolean; onCancel: () => void; onUpload: (file: File) => void;
}) {
  const fileInput = useRef<HTMLInputElement>(null);
  const [message, setMessage] = useState('');
  useEffect(() => fileInput.current?.focus(), []);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (disabled) return;
    const file = fileInput.current?.files?.[0];
    if (!file || file.size === 0 || (file.type !== 'application/pdf' && !file.name.toLowerCase().endsWith('.pdf'))) {
      setMessage('Seleccioná un archivo PDF.');
      return;
    }
    if (file.size > maxPdfBytes) {
      setMessage('Seleccioná un PDF de hasta 2 MiB.');
      return;
    }
    setMessage('');
    onUpload(file);
  }

  return (
    <form className="drawings-form" onSubmit={submit}>
      <label className="field">Archivo PDF
        <input ref={fileInput} type="file" name="file" accept=".pdf,application/pdf" required disabled={disabled}
          aria-describedby="drawings-pdf-help" onChange={() => setMessage('')} />
      </label>
      <p className="drawings-meta" id="drawings-pdf-help">Hasta 2 MiB. Otra persona podrá revisar y aprobar el archivo.</p>
      {message && <p className="feedback feedback--error" role="alert">{message}</p>}
      <div className="action-row">
        <button type="submit" disabled={disabled}>Cargar revisión</button>
        <button type="button" className="button-secondary" disabled={disabled} onClick={onCancel}>Cancelar</button>
      </div>
    </form>
  );
}

export function OrganizationDocuments({
  organizationId, userId, permissions, csrfToken, busy, startAction, finishAction, onSessionExpired, onAccessChange,
}: Props) {
  const [view, setView] = useState<View>({ kind: 'loading' });
  const [editor, setEditor] = useState<'plan' | 'upload'>();
  const [feedback, setFeedback] = useState<Feedback>();
  const [retryUpload, setRetryUpload] = useState<UploadIntent>();
  const heading = useRef<HTMLHeadingElement>(null);
  const request = useRef<AbortController | null>(null);
  const selected = useRef<Target>(initial);
  const search = useRef<Listing>(initial);
  const canManage = permissions.includes('DOCUMENTS_MANAGE');
  const canApprove = permissions.includes('DOCUMENTS_APPROVE');
  const disabled = busy || Boolean(retryUpload) || view.kind === 'loading';

  const load = useCallback(async (target: Target, focus = true) => {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    const { signal } = controller;
    selected.current = target;
    if (target.kind === 'list') search.current = target;
    setView({ kind: 'loading' });
    if (focus) heading.current?.focus();
    try {
      if (target.kind === 'list') {
        const data = await documentsApi.list(organizationId, target, signal);
        if (!signal.aborted) setView({ kind: 'list', data, target });
      } else {
        const data = await documentsApi.detail(organizationId, target.id, target.page, signal);
        if (!signal.aborted) setView({ kind: 'detail', data, target });
      }
    } catch (error) {
      if (signal.aborted) return;
      if (hasStatus(error, 401)) return onSessionExpired();
      setView({ kind: 'error', message: describeError(error) });
      if (hasStatus(error, 403) || hasStatus(error, 404)) onAccessChange();
    }
  }, [organizationId, onSessionExpired, onAccessChange]);

  useEffect(() => {
    void load(initial, false);
    return () => request.current?.abort();
  }, [load]);

  function navigate(target: Target, message?: string) {
    setEditor(undefined);
    setRetryUpload(undefined);
    setFeedback(message ? { message } : undefined);
    void load(target);
  }

  function edit(next: 'plan' | 'upload' | undefined) {
    setEditor(next);
    setFeedback(undefined);
    if (!next) heading.current?.focus();
  }

  async function submit(command: Command) {
    const signal = request.current?.signal;
    const target = selected.current;
    if (!signal || signal.aborted || !startAction()) return;

    setFeedback(undefined);
    try {
      let next = target;
      let message: string;
      switch (command.kind) {
        case 'create': {
          const document = await documentsApi.create(organizationId, command.input, csrfToken, signal);
          next = detailTarget(document.id);
          message = 'Plano registrado.';
          break;
        }
        case 'upload': {
          const revision = await documentsApi.upload(organizationId, command.intent, csrfToken, signal);
          next = detailTarget(command.intent.documentId);
          message = 'Revisión ' + revision.number + ' registrada.';
          break;
        }
        case 'approve': {
          if (target.kind !== 'detail') return;
          const revision = await documentsApi.approve(organizationId, target.id, command.revisionId, csrfToken, signal);
          message = 'Revisión ' + revision.number + ' aprobada.';
          break;
        }
      }
      if (!signal.aborted) navigate(next, message);
    } catch (error) {
      if (signal.aborted) return;
      if (hasStatus(error, 401)) return onSessionExpired();
      if (command.kind === 'upload' && uncertainResponse(error)) {
        setRetryUpload(command.intent);
        setFeedback({ error: true, message: 'No se pudo confirmar la carga. Podés reintentar con el mismo archivo. ' + describeError(error) });
        heading.current?.focus();
        return;
      }
      setRetryUpload(undefined);
      setFeedback({ error: true, message: describeError(error) });
      if (hasStatus(error, 403) || hasStatus(error, 404)) {
        setEditor(undefined);
        setFeedback(undefined);
        setView({ kind: 'error', message: describeError(error) });
        onAccessChange();
      } else if (uncertainResponse(error)) {
        setEditor(undefined);
        setFeedback({ error: true, message: 'Revisá los datos actualizados antes de repetir la acción. ' + describeError(error) });
        await load(target);
      } else heading.current?.focus();
    } finally {
      finishAction();
    }
  }

  function filter(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    navigate({ kind: 'list', page: 1, search: String(data.get('search') ?? '').trim() });
  }

  return (
    <section className="access-panel drawings-panel" aria-labelledby="drawings-title" aria-busy={busy || view.kind === 'loading'}>
      <header className="drawings-row">
        <h3 id="drawings-title" ref={heading} tabIndex={-1}>Planos</h3>
        <div className="action-row">
          {selected.current.kind === 'detail' && (
            <button type="button" className="button-secondary" disabled={disabled || Boolean(editor)}
              onClick={() => navigate(search.current)}>Volver a planos</button>
          )}
          <button type="button" className="button-secondary" disabled={disabled || Boolean(editor)}
            onClick={() => navigate(selected.current)}>Actualizar planos</button>
          {view.kind === 'list' && canManage && !editor && (
            <button type="button" disabled={disabled} onClick={() => edit('plan')}>Registrar plano</button>
          )}
        </div>
      </header>
      {feedback && <p className={'feedback feedback--' + (feedback.error ? 'error' : 'notice')}
        role={feedback.error ? 'alert' : 'status'}>{feedback.message}</p>}
      {retryUpload && (
        <div className="action-row">
          <button type="button" disabled={busy} onClick={() => void submit({ kind: 'upload', intent: retryUpload })}>
            Reintentar carga
          </button>
          <button type="button" className="button-secondary" disabled={busy}
            onClick={() => navigate(selected.current, 'Revisá la lista de revisiones antes de volver a cargar.')}>Consultar estado</button>
        </div>
      )}
      {view.kind === 'loading' && <p className="muted" role="status">Consultando planos…</p>}
      {view.kind === 'error' && <p className="feedback feedback--error" role="alert">{view.message}</p>}
      {view.kind === 'list' && (
        <>
          {editor === 'plan' && <PlanForm disabled={disabled} onCancel={() => edit(undefined)}
            onSave={(input) => void submit({ kind: 'create', input })} />}
          <form className="form-inline drawings-search" key={view.target.search} onSubmit={filter}>
            <label className="field">Buscar por código o nombre
              <input type="search" name="search" maxLength={120} defaultValue={view.target.search}
                disabled={disabled || Boolean(editor)} />
            </label>
            <button type="submit" className="button-secondary" disabled={disabled || Boolean(editor)}>Buscar planos</button>
          </form>
          {view.data.documents.length === 0 ? <p className="muted">No hay planos para mostrar.</p> : (
            <ul className="drawings-list">
              {view.data.documents.map((document) => (
                <li key={document.id}>
                  <button type="button" className="drawings-record" disabled={disabled || Boolean(editor)}
                    onClick={() => navigate(detailTarget(document.id))}>
                    <strong>{document.code}</strong>
                    <span>{document.name}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
          <Pagination page={view.data.page} hasMore={view.data.hasMore} disabled={disabled || Boolean(editor)}
            onPage={(page) => navigate({ ...view.target, page })} />
        </>
      )}
      {view.kind === 'detail' && (
        <article className="drawings-list" aria-labelledby="drawings-detail-title">
          <header className="drawings-row">
            <div>
              <p className="drawings-meta">{view.data.document.code}</p>
              <h4 id="drawings-detail-title">{view.data.document.name}</h4>
            </div>
            {canManage && !editor && <button type="button" disabled={disabled}
              onClick={() => edit('upload')}>Subir revisión</button>}
          </header>
          {editor === 'upload' && <UploadForm disabled={disabled} onCancel={() => edit(undefined)}
            onUpload={(file) => void submit({ kind: 'upload', intent: {
              file, documentId: view.target.id, requestId: crypto.randomUUID(),
            } })} />}
          <section className="drawings-list" aria-labelledby="drawings-revisions-title">
            <h5 id="drawings-revisions-title">Revisiones del plano</h5>
            {view.data.revisions.items.length === 0 ? <p className="muted">Todavía no hay revisiones visibles.</p> : (
              <ul className="drawings-list">
                {view.data.revisions.items.map((revision) => {
                  const approved = revision.approvedAt !== null;
                  return (
                    <li className="drawings-card" key={revision.id}>
                      <header className="drawings-row">
                        <h6>Revisión {revision.number}</h6>
                        <span className="drawings-status" data-approved={approved}>
                          {approved ? 'Aprobada' : 'Pendiente de aprobación'}
                        </span>
                      </header>
                      <p className="drawings-meta">
                        {formatSize.format(revision.byteLength / 1024)} KiB · Cargada <time dateTime={revision.createdAt}>
                          {formatTime.format(new Date(revision.createdAt))}
                        </time>
                      </p>
                      {revision.approvedAt && <p className="drawings-meta">
                        Aprobada el <time dateTime={revision.approvedAt}>{formatTime.format(new Date(revision.approvedAt))}</time>
                      </p>}
                      <details className="drawings-meta">
                        <summary>Huella SHA-256</summary>
                        <code>{revision.sha256}</code>
                      </details>
                      <div className="action-row">
                        <a className="drawings-download" href={revisionFilePath(organizationId, view.target.id, revision.id)}>
                          Descargar revisión {revision.number}
                        </a>
                        {canApprove && !approved && revision.uploadedByUserId !== userId && (
                          <button type="button" disabled={disabled || Boolean(editor)}
                            onClick={() => void submit({ kind: 'approve', revisionId: revision.id })}>
                            Aprobar revisión {revision.number}
                          </button>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
            <Pagination page={view.data.revisions.page} hasMore={view.data.revisions.hasMore}
              disabled={disabled || Boolean(editor)} onPage={(page) => navigate({ ...view.target, page })} />
          </section>
        </article>
      )}
    </section>
  );
}
