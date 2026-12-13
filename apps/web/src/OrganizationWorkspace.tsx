import { useCallback, useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { hasStatus, identityApi, identityErrorMessage } from './identity-api';
import type { Member, Organization, OrganizationRole, Session } from './identity-api';

type Load<T> = { kind: 'loading' } | { kind: 'ready'; data: T } | { kind: 'failed'; error: string };
type Feedback = { kind: 'notice' | 'error'; message: string };
type WorkspaceAction = 'refresh' | 'select' | 'create' | 'member' | 'logout';

const roleNames: Record<OrganizationRole, string> = {
  OWNER: 'Propietario',
  MEMBER: 'Miembro',
};

function FeedbackMessage({ feedback }: { feedback: Feedback | undefined }) {
  return feedback ? (
    <p className={`feedback feedback--${feedback.kind}`} role={feedback.kind === 'error' ? 'alert' : 'status'}>
      {feedback.message}
    </p>
  ) : null;
}

function field(form: HTMLFormElement, name: string): string {
  return String(new FormData(form).get(name) ?? '').trim();
}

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
    setFeedback({ kind: 'notice', message: 'Tu cuenta ya no tiene acceso a esa organización.' });
  }, []);

  async function refresh() {
    if (!start('refresh')) return;
    setOrganizations({ kind: 'loading' });
    try {
      onSessionChange(await identityApi.getSession());
      setOrganizations({ kind: 'ready', data: await identityApi.getOrganizations() });
    } catch (error) {
      if (hasStatus(error, 401)) onSessionExpired();
      else setOrganizations({ kind: 'failed', error: identityErrorMessage(error) });
    } finally {
      finish();
    }
  }

  async function select(id: string) {
    if (!id || id === selected?.id || !start('select')) return;
    try {
      onSessionChange(await identityApi.selectOrganization(id, session.csrfToken));
    } catch (error) {
      if (hasStatus(error, 404)) removeUnavailableOrganization(id);
      else report(error);
    } finally {
      finish();
    }
  }

  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const name = field(form, 'name');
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
      <div className="workspace-heading">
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
      <FeedbackMessage feedback={feedback} />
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
          csrfToken={session.csrfToken}
          busy={busy}
          startMemberAction={() => start('member')}
          finishMemberAction={finish}
          onSessionExpired={onSessionExpired}
          onUnavailable={removeUnavailableOrganization}
        />
      )}
    </>
  );
}

type DetailProps = {
  organizationId: string;
  csrfToken: string;
  busy: boolean;
  startMemberAction: () => boolean;
  finishMemberAction: () => void;
  onSessionExpired: () => void;
  onUnavailable: (id: string) => void;
};

function OrganizationDetail({
  organizationId,
  csrfToken,
  busy,
  startMemberAction,
  finishMemberAction,
  onSessionExpired,
  onUnavailable,
}: DetailProps) {
  const [scope, setScope] = useState<Load<{ organization: Organization; members: Member[] }>>({ kind: 'loading' });
  const [feedback, setFeedback] = useState<Feedback>();
  const [pendingMember, setPendingMember] = useState<'add' | 'revoke'>();
  const [confirmMember, setConfirmMember] = useState<string>();
  const membersHeading = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      try {
        const organization = await identityApi.getOrganization(organizationId, controller.signal);
        const members = organization.role === 'OWNER'
          ? await identityApi.getMembers(organizationId, controller.signal)
          : [];
        if (!controller.signal.aborted) setScope({ kind: 'ready', data: { organization, members } });
      } catch (error) {
        if (controller.signal.aborted) return;
        if (hasStatus(error, 401)) onSessionExpired();
        else if (hasStatus(error, 404) || hasStatus(error, 403)) onUnavailable(organizationId);
        else setScope({ kind: 'failed', error: identityErrorMessage(error) });
      }
    }
    void load();
    return () => controller.abort();
  }, [organizationId, onSessionExpired, onUnavailable]);

  async function handleFailure(error: unknown, missingMemberMessage: string) {
    if (hasStatus(error, 401)) {
      onSessionExpired();
      return;
    }
    if (!hasStatus(error, 404) && !hasStatus(error, 403)) {
      setFeedback({ kind: 'error', message: identityErrorMessage(error) });
      return;
    }

    // Un 404 también puede señalar que el destinatario ya no existe.
    // Volver a verificar el acceso antes de mantener datos en pantalla.
    setScope({ kind: 'loading' });
    try {
      const organization = await identityApi.getOrganization(organizationId);
      if (organization.role !== 'OWNER') {
        setScope({ kind: 'ready', data: { organization, members: [] } });
        return;
      }
      const members = await identityApi.getMembers(organizationId);
      setScope({ kind: 'ready', data: { organization, members } });
      setFeedback({
        kind: 'error',
        message: hasStatus(error, 404) ? missingMemberMessage : identityErrorMessage(error),
      });
    } catch (verificationError) {
      if (hasStatus(verificationError, 401)) onSessionExpired();
      else if (hasStatus(verificationError, 404) || hasStatus(verificationError, 403)) onUnavailable(organizationId);
      else setScope({ kind: 'failed', error: identityErrorMessage(verificationError) });
    }
  }

  async function add(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (scope.kind !== 'ready') return;
    const form = event.currentTarget;
    const email = field(form, 'email');
    if (!email || !startMemberAction()) return;
    setPendingMember('add');
    setFeedback(undefined);
    try {
      const member = await identityApi.addMember(organizationId, email, csrfToken);
      const { organization, members } = scope.data;
      const updated = members.some(({ userId }) => userId === member.userId)
        ? members.map((current) => current.userId === member.userId ? member : current)
        : [...members, member];
      setScope({ kind: 'ready', data: { organization, members: updated } });
      setFeedback({ kind: 'notice', message: `${member.displayName} tiene acceso a la organización.` });
      form.reset();
    } catch (error) {
      await handleFailure(error, 'No se encontró una cuenta con ese correo.');
    } finally {
      setPendingMember(undefined);
      finishMemberAction();
    }
  }

  async function revoke(member: Member) {
    if (scope.kind !== 'ready' || !startMemberAction()) return;
    setPendingMember('revoke');
    setFeedback(undefined);
    try {
      const { organization, members } = scope.data;
      await identityApi.revokeMember(organizationId, member.userId, csrfToken);
      setScope({ kind: 'ready', data: { organization, members: members.filter(({ userId }) => userId !== member.userId) } });
      setFeedback({ kind: 'notice', message: `Revocaste el acceso de ${member.displayName}.` });
      membersHeading.current?.focus();
    } catch (error) {
      await handleFailure(error, 'La membresía ya no está activa.');
    } finally {
      setConfirmMember(undefined);
      setPendingMember(undefined);
      finishMemberAction();
    }
  }

  return (
    <section className="panel organization-detail" aria-labelledby="active-organization-title">
      <h2 id="active-organization-title">{scope.kind === 'ready' ? scope.data.organization.name : 'Organización activa'}</h2>
      {scope.kind === 'loading' && <p className="muted" role="status">Verificando acceso…</p>}
      {scope.kind === 'failed' && <p className="feedback feedback--error" role="alert">{scope.error}</p>}
      {scope.kind === 'ready' && (
        <>
          <p className="role-label">{roleNames[scope.data.organization.role]}</p>
          {scope.data.organization.role === 'OWNER' && (
            <div className="members-panel" aria-busy={pendingMember !== undefined}>
              <h3 ref={membersHeading} tabIndex={-1}>Miembros</h3>
              <form className="form-inline" onSubmit={(event) => void add(event)}>
                <label className="field">
                  <span>Correo de la cuenta existente</span>
                  <input type="email" name="email" required maxLength={254} />
                </label>
                <button type="submit" disabled={busy}>{pendingMember === 'add' ? 'Agregando…' : 'Agregar miembro'}</button>
              </form>
              <FeedbackMessage feedback={feedback} />
              {scope.data.members.length === 0 && <p className="muted">No hay miembros activos para mostrar.</p>}
              {scope.data.members.length > 0 && (
                <ul className="member-list">
                  {scope.data.members.map((member) => (
                    <li key={member.userId}>
                      <div className="member-identity">
                        <strong>{member.displayName}</strong>
                        <span>{member.email}</span>
                      </div>
                      <span className="role-label">{roleNames[member.role]}</span>
                      {member.role !== 'OWNER' && (
                        <div className="action-row">
                          <button
                            type="button"
                            className="button-secondary"
                            aria-label={confirmMember === member.userId
                              ? `Cancelar revocación de ${member.displayName}`
                              : `Revocar acceso de ${member.displayName}`}
                            aria-expanded={confirmMember === member.userId}
                            disabled={busy}
                            onClick={() => setConfirmMember((current) => current === member.userId ? undefined : member.userId)}
                          >
                            {confirmMember === member.userId ? 'Cancelar' : 'Revocar acceso'}
                          </button>
                          {confirmMember === member.userId && (
                            <button type="button" className="button-danger" disabled={busy} onClick={() => void revoke(member)}>
                              {pendingMember === 'revoke' ? 'Revocando…' : 'Confirmar revocación'}
                            </button>
                          )}
                        </div>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </>
      )}
    </section>
  );
}
