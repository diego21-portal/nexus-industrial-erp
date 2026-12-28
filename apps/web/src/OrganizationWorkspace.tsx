import { useCallback, useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { hasStatus, identityApi, identityErrorMessage } from './identity-api';
import type { Organization, Session } from './identity-api';
import { OrganizationDetail } from './OrganizationDetail';

type Load<T> = { kind: 'loading' } | { kind: 'ready'; data: T } | { kind: 'failed'; error: string };
type Feedback = { kind: 'notice' | 'error'; message: string };
type WorkspaceAction = 'refresh' | 'select' | 'create' | 'access' | 'logout';

type WorkspaceProps = {
  session: Session;
  onSessionExpired: () => void;
  onSessionChange: (session: Session) => void;
  onSignOut: () => void;
};

export function OrganizationWorkspace({ session, onSessionExpired, onSessionChange, onSignOut }: WorkspaceProps) {
  const [organizations, setOrganizations] = useState<Load<Organization[]>>({ kind: 'loading' });
  const [feedback, setFeedback] = useState<Feedback>();
  const [action, setAction] = useState<WorkspaceAction | null>(null);
  const pendingAction = useRef<WorkspaceAction | null>(null);

  const list = organizations.kind === 'ready' ? organizations.data : [];
  const selected = list.find((organization) => organization.id === session.activeOrganizationId);
  const busy = action !== null;

  useEffect(() => {
    const controller = new AbortController();
    void identityApi.getOrganizations(controller.signal).then(
      (data) => {
        if (!controller.signal.aborted) setOrganizations({ kind: 'ready', data });
      },
      (error: unknown) => {
        if (controller.signal.aborted) return;
        if (hasStatus(error, 401)) onSessionExpired();
        else setOrganizations({ kind: 'failed', error: identityErrorMessage(error) });
      },
    );
    return () => controller.abort();
  }, [onSessionExpired]);

  function start(next: WorkspaceAction): boolean {
    if (pendingAction.current !== null || (organizations.kind === 'loading' && next !== 'logout')) return false;
    pendingAction.current = next;
    setAction(next);
    setFeedback(undefined);
    return true;
  }

  function finish() {
    pendingAction.current = null;
    setAction(null);
  }

  function report(error: unknown) {
    if (hasStatus(error, 401)) onSessionExpired();
    else setFeedback({ kind: 'error', message: identityErrorMessage(error) });
  }

  const removeUnavailableOrganization = useCallback((id: string) => {
    setOrganizations((current) => current.kind === 'ready'
      ? { kind: 'ready', data: current.data.filter((item) => item.id !== id) }
      : current);
    setFeedback({ kind: 'notice', message: 'No se pudo confirmar el acceso a esta organización. Actualizá la lista para volver a comprobarlo.' });
  }, []);

  async function synchronize(): Promise<boolean> {
    setOrganizations({ kind: 'loading' });
    try {
      onSessionChange(await identityApi.getSession());
      setOrganizations({ kind: 'ready', data: await identityApi.getOrganizations() });
      return true;
    } catch (error) {
      if (hasStatus(error, 401)) onSessionExpired();
      else setOrganizations({ kind: 'failed', error: identityErrorMessage(error) });
      return false;
    }
  }

  async function refresh() {
    if (!start('refresh')) return;
    try {
      await synchronize();
    } finally {
      finish();
    }
  }

  async function select(id: string) {
    if (!id || id === selected?.id || !start('select')) return;
    try {
      onSessionChange(await identityApi.selectOrganization(id, session.csrfToken));
    } catch (error) {
      if (hasStatus(error, 401)) onSessionExpired();
      // La respuesta puede fallar después de rotar la sesión. Comprobar qué empresa quedó activa.
      else if (await synchronize()) report(error);
    } finally {
      finish();
    }
  }

  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const name = String(new FormData(form).get('name') ?? '').trim();
    if (!name) {
      setFeedback({ kind: 'error', message: 'Ingresá un nombre para la organización.' });
      return;
    }
    if (!start('create')) return;
    try {
      const organization = await identityApi.createOrganization(name, session.csrfToken);
      setOrganizations({ kind: 'ready', data: [...list, organization] });
      setFeedback({ kind: 'notice', message: `Creaste ${organization.name}. Seleccionala para administrarla.` });
      form.reset();
    } catch (error) {
      report(error);
    } finally {
      finish();
    }
  }

  async function logout() {
    if (!start('logout')) return;
    try {
      await identityApi.logout(session.csrfToken);
      onSignOut();
    } catch (error) {
      if (hasStatus(error, 401)) onSignOut();
      else report(error);
    } finally {
      finish();
    }
  }

  return (
    <>
      <div className="workspace-heading workspace-heading--identity">
        <div>
          <h1>Organizaciones</h1>
          <p className="identity-name">{session.user.displayName} <span>{session.user.email}</span></p>
        </div>
        <div className="action-row">
          <button className="button-secondary" type="button" disabled={busy || organizations.kind === 'loading'} onClick={() => void refresh()}>
            {action === 'refresh' ? 'Actualizando…' : 'Actualizar'}
          </button>
          <button className="button-secondary" type="button" disabled={busy} onClick={() => void logout()}>
            {action === 'logout' ? 'Cerrando sesión…' : 'Cerrar sesión'}
          </button>
        </div>
      </div>
      {feedback && <p className={`feedback feedback--${feedback.kind}`} role={feedback.kind === 'error' ? 'alert' : 'status'}>{feedback.message}</p>}
      <div className="organization-controls" aria-busy={organizations.kind === 'loading' || action === 'select'}>
        <section className="panel" aria-labelledby="companies-title">
          <h2 id="companies-title">Tus organizaciones</h2>
          {organizations.kind === 'loading' && <p className="muted" role="status">Cargando organizaciones…</p>}
          {organizations.kind === 'failed' && <p className="feedback feedback--error" role="alert">{organizations.error}</p>}
          {organizations.kind === 'ready' && (
            list.length > 0 ? (
              <label className="field">
                <span>Organización activa</span>
                <select
                  value={selected?.id ?? ''}
                  onChange={(event) => void select(event.currentTarget.value)}
                  disabled={busy}
                >
                  <option value="" disabled>Elegí una organización</option>
                  {list.map((organization) => <option value={organization.id} key={organization.id}>{organization.name}</option>)}
                </select>
              </label>
            ) : <p className="muted">Todavía no tenés organizaciones activas.</p>
          )}
          {action === 'select' && <p className="muted" role="status">Abriendo organización…</p>}
        </section>
        <section className="panel" aria-labelledby="create-organization-title">
          <h2 id="create-organization-title">Crear organización</h2>
          <form className="form-stack" onSubmit={(event) => void create(event)} aria-busy={action === 'create'}>
            <label className="field">
              <span>Nombre de la organización</span>
              <input name="name" required maxLength={120} />
            </label>
            <button type="submit" disabled={busy || organizations.kind !== 'ready'}>{action === 'create' ? 'Creando…' : 'Crear organización'}</button>
          </form>
        </section>
      </div>
      {selected && action !== 'select' && action !== 'logout' && (
        <OrganizationDetail
          key={selected.id}
          organizationId={selected.id}
          userId={session.user.id}
          csrfToken={session.csrfToken}
          busy={busy}
          startAccessAction={() => start('access')}
          finishAccessAction={() => { if (pendingAction.current === 'access') finish(); }}
          onSessionExpired={onSessionExpired}
          onUnavailable={removeUnavailableOrganization}
        />
      )}
    </>
  );
}
