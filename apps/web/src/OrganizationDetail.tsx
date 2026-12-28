import { useCallback, useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { hasStatus, identityApi, identityErrorMessage } from './identity-api';
import type { CustomRole, Member, RoleInput } from './identity-api';
import { canManageMembers, canReadMembers, canRevokeMember, loadOrganizationAccess, membershipLabel } from './organization-access';
import type { OrganizationAccess } from './organization-access';
import { OrganizationInventory } from './OrganizationInventory';
import { OrganizationWorkOrders } from './OrganizationWorkOrders';
import { OrganizationPurchases } from './OrganizationPurchases';
import { OrganizationRoles } from './OrganizationRoles';
import { OrganizationMaintenance } from './OrganizationMaintenance';
import { OrganizationDocuments } from './OrganizationDocuments';
import { OrganizationProduction } from './OrganizationProduction';
import { OperationsInbox, OperationsOverview } from './OperationsPanels';

type Scope = { kind: 'loading' } | { kind: 'ready'; data: OrganizationAccess } | { kind: 'failed'; error: string };
type Feedback = { kind: 'notice' | 'error'; message: string };

type DetailProps = {
  organizationId: string;
  userId: string;
  csrfToken: string;
  busy: boolean;
  startAccessAction: () => boolean;
  finishAccessAction: () => void;
  onSessionExpired: () => void;
  onUnavailable: (id: string) => void;
};

function upsertMember(members: Member[], updated: Member): Member[] {
  return members.some(({ userId }) => userId === updated.userId)
    ? members.map((member) => member.userId === updated.userId ? updated : member)
    : [...members, updated];
}

function MemberRoleForm({ member, roles, busy, onAssign }: {
  member: Member;
  roles: CustomRole[];
  busy: boolean;
  onAssign: (member: Member, roleId: string | null) => Promise<boolean>;
}) {
  const original = member.customRole?.id ?? '';
  const [selection, setSelection] = useState(original);
  const value = selection === '' || roles.some(({ id }) => id === selection) ? selection : original;

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!busy && value !== original) void onAssign(member, value || null);
  }

  return (
    <form className="form-inline member-role-form" onSubmit={submit}>
      <label className="field">
        <span>Rol de {member.displayName}</span>
        <select disabled={busy} value={value} onChange={(event) => setSelection(event.currentTarget.value)}>
          <option value="">Miembro básico</option>
          {roles.map((role) => <option key={role.id} value={role.id}>{role.name}</option>)}
        </select>
      </label>
      <button type="submit" className="button-secondary" aria-label={`Guardar rol de ${member.displayName}`} disabled={busy || value === original}>
        Guardar rol
      </button>
    </form>
  );
}

export function OrganizationDetail({
  organizationId,
  userId,
  csrfToken,
  busy,
  startAccessAction,
  finishAccessAction,
  onSessionExpired,
  onUnavailable,
}: DetailProps) {
  const [scope, setScope] = useState<Scope>({ kind: 'loading' });
  const [feedback, setFeedback] = useState<Feedback>();
  const [confirmMember, setConfirmMember] = useState<string>();
  const [inventoryRevision, setInventoryRevision] = useState(0);
  const [maintenanceRevision, setMaintenanceRevision] = useState(0);
  const [openWorkOrder, setOpenWorkOrder] = useState<{ id: string; sequence: number }>();
  const membersHeading = useRef<HTMLHeadingElement>(null);
  const lifetime = useRef<AbortController | null>(null);

  const readScope = useCallback(async (signal: AbortSignal) => {
    try {
      const data = await loadOrganizationAccess(identityApi, organizationId, signal);
      if (signal.aborted) return false;
      setScope({ kind: 'ready', data });
      return true;
    } catch (error) {
      if (signal.aborted) return false;
      if (hasStatus(error, 401)) onSessionExpired();
      else if (hasStatus(error, 404) || hasStatus(error, 403)) onUnavailable(organizationId);
      else setScope({ kind: 'failed', error: identityErrorMessage(error) });
      return false;
    }
  }, [organizationId, onSessionExpired, onUnavailable]);

  useEffect(() => {
    const controller = new AbortController();
    lifetime.current = controller;
    void readScope(controller.signal);
    return () => {
      controller.abort();
      lifetime.current = null;
    };
  }, [readScope]);

  async function mutate<T>(
    request: (signal: AbortSignal) => Promise<T>,
    apply: (data: OrganizationAccess, result: T) => OrganizationAccess,
    success: (result: T) => string,
    errors: { notFound?: string; conflict?: string } = {},
  ): Promise<boolean> {
    const controller = lifetime.current;
    if (scope.kind !== 'ready' || !controller || controller.signal.aborted || !startAccessAction()) return false;
    const { signal } = controller;
    setFeedback(undefined);
    try {
      const result = await request(signal);
      if (signal.aborted) return false;
      setScope({ kind: 'ready', data: apply(scope.data, result) });
      setFeedback({ kind: 'notice', message: success(result) });
      return true;
    } catch (error) {
      if (signal.aborted) return false;
      if (hasStatus(error, 401)) {
        onSessionExpired();
        return false;
      }
      const denied = hasStatus(error, 403) || hasStatus(error, 404);
      if (denied) {
        setConfirmMember(undefined);
        setScope({ kind: 'loading' });
        // Ocultar inmediatamente la lista previa antes de comprobar la membresía actual.
        if (!await readScope(signal) || signal.aborted) return false;
      }
      const message = hasStatus(error, 404) ? errors.notFound : hasStatus(error, 409) ? errors.conflict : undefined;
      setFeedback({ kind: 'error', message: message ?? identityErrorMessage(error) });
      return false;
    } finally {
      finishAccessAction();
    }
  }

  async function addMember(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const email = String(new FormData(form).get('email') ?? '').trim();
    if (!email) return;
    if (await mutate(
      (signal) => identityApi.addMember(organizationId, email, csrfToken, signal),
      (data, member) => ({ ...data, members: upsertMember(data.members, member) }),
      (member) => `${member.displayName} tiene acceso a la organización.`,
      { notFound: 'No se encontró una cuenta con ese correo.' },
    )) form.reset();
  }

  async function revokeMember(member: Member) {
    if (scope.kind !== 'ready' || !canRevokeMember(scope.data.organization, member)) return;
    if (await mutate(
      (signal) => identityApi.revokeMember(organizationId, member.userId, csrfToken, signal),
      (data) => ({ ...data, members: data.members.filter(({ userId }) => userId !== member.userId) }),
      () => `Revocaste el acceso de ${member.displayName}.`,
      { notFound: 'La membresía ya no está activa.' },
    )) membersHeading.current?.focus();
    setConfirmMember(undefined);
  }

  function assignRole(member: Member, roleId: string | null) {
    return mutate(
      (signal) => identityApi.setMemberRole(organizationId, member.userId, roleId, csrfToken, signal),
      (data, updated) => ({ ...data, members: upsertMember(data.members, updated) }),
      (updated) => `Actualizaste el rol de ${updated.displayName}.`,
      { notFound: 'La membresía o el rol ya no están disponibles.' },
    );
  }

  function createRole(input: RoleInput) {
    return mutate(
      (signal) => identityApi.createRole(organizationId, input, csrfToken, signal),
      (data, role) => ({ ...data, roles: [...data.roles, role] }),
      (role) => `Creaste el rol ${role.name}.`,
      { conflict: 'Ya hay un rol con ese nombre en la organización.' },
    );
  }

  function updateRole(roleId: string, input: RoleInput) {
    return mutate(
      (signal) => identityApi.updateRole(organizationId, roleId, input, csrfToken, signal),
      (data, role) => ({
        ...data,
        roles: data.roles.map((current) => current.id === role.id ? role : current),
        members: data.members.map((member) => member.customRole?.id === role.id
          ? { ...member, customRole: { id: role.id, name: role.name } }
          : member),
      }),
      (role) => `Actualizaste el rol ${role.name}.`,
      { notFound: 'El rol ya no está disponible.', conflict: 'Ya hay un rol con ese nombre en la organización.' },
    );
  }

  function deleteRole(role: CustomRole) {
    return mutate(
      (signal) => identityApi.deleteRole(organizationId, role.id, csrfToken, signal),
      (data) => ({ ...data, roles: data.roles.filter(({ id }) => id !== role.id) }),
      () => `Eliminaste el rol ${role.name}.`,
      { notFound: 'El rol ya no está disponible.', conflict: 'Quitá el rol de los miembros que lo tienen asignado antes de eliminarlo.' },
    );
  }

  const refreshPermissions = useCallback(() => {
    if (lifetime.current) void readScope(lifetime.current.signal);
  }, [readScope]);

  const data = scope.kind === 'ready' ? scope.data : undefined;
  const permissions = data?.organization.permissions ?? [];
  const workOrders = permissions.includes('WORK_ORDERS_READ');
  const execute = permissions.includes('WORK_ORDERS_EXECUTE');
  const production = workOrders && permissions.includes('PRODUCTION_READ');
  const modules = [
    { visible: execute, heading: 'ops-inbox-title', label: 'Avisos' },
    { visible: workOrders || execute, heading: 'wo-title', label: 'Órdenes de trabajo' },
    { visible: production, heading: 'production-title', label: 'Agenda' },
    { visible: production, heading: 'ops-metrics-title', label: 'Indicadores' },
    { visible: permissions.includes('DOCUMENTS_READ'), heading: 'drawings-title', label: 'Planos' },
    { visible: permissions.includes('MAINTENANCE_READ'), heading: 'maintenance-title', label: 'Mantenimiento' },
    { visible: permissions.includes('INVENTORY_READ'), heading: 'inventory-title', label: 'Inventario' },
    { visible: permissions.includes('PURCHASES_READ'), heading: 'purchases-title', label: 'Compras' },
    { visible: data && canReadMembers(data.organization), heading: 'organization-members-title', label: 'Miembros' },
    { visible: data?.organization.role === 'OWNER', heading: 'organization-roles-title', label: 'Roles' },
  ].filter(({ visible }) => visible);

  function openOrder(id: string) {
    setOpenWorkOrder((current) => ({ id, sequence: (current?.sequence ?? 0) + 1 }));
  }

  return (
    <section className="organization-detail" aria-labelledby="active-organization-title" aria-busy={busy || scope.kind === 'loading'}>
      <header className="organization-banner">
        <h2 id="active-organization-title">{data?.organization.name ?? 'Organización activa'}</h2>
        {data && <p className="role-label">{membershipLabel(data.organization)}</p>}
      </header>
      {scope.kind === 'loading' && <p className="muted" role="status">Verificando acceso…</p>}
      {scope.kind === 'failed' && <p className="feedback feedback--error" role="alert">{scope.error}</p>}
      {data && (
        <>
          {feedback && <p className={`feedback feedback--${feedback.kind}`} role={feedback.kind === 'error' ? 'alert' : 'status'}>{feedback.message}</p>}
          <div className={modules.length ? 'organization-layout organization-layout--rail' : 'organization-layout'}>
            {modules.length > 0 && (
              <nav className="module-nav" aria-label="Módulos de la organización">
                <ul>
                  {modules.map(({ heading, label }) => <li key={heading}><a href={'#' + heading}>{label}</a></li>)}
                </ul>
              </nav>
            )}
            <div className="organization-modules">
              {execute && (
                <OperationsInbox
                  key={'inbox/' + organizationId + '/' + permissions.join('/')}
                  organizationId={organizationId}
                  csrfToken={csrfToken}
                  busy={busy}
                  startAction={startAccessAction}
                  finishAction={finishAccessAction}
                  onSessionExpired={onSessionExpired}
                  onAccessChange={refreshPermissions}
                  onOpenOrder={openOrder}
                  revision={maintenanceRevision}
                />
              )}
              {(workOrders || execute) && (
                <OrganizationWorkOrders
                  key={'work/' + data.organization.permissions.join('/')}
                  organizationId={organizationId}
                  organizationName={data.organization.name}
                  csrfToken={csrfToken}
                  permissions={data.organization.permissions}
                  busy={busy}
                  startAction={startAccessAction}
                  finishAction={finishAccessAction}
                  onSessionExpired={onSessionExpired}
                  onAccessChange={refreshPermissions}
                  onStockChange={() => setInventoryRevision((revision) => revision + 1)}
                  openRequest={openWorkOrder}
                  onOrderChange={() => setMaintenanceRevision((revision) => revision + 1)}
                />
              )}
              {production && (
                  <OrganizationProduction
                    key={'production/' + organizationId + '/' + data.organization.permissions.join('/')}
                    organizationId={organizationId}
                    csrfToken={csrfToken}
                    revision={maintenanceRevision}
                    busy={busy}
                    startAction={startAccessAction}
                    finishAction={finishAccessAction}
                    onSessionExpired={onSessionExpired}
                    onAccessChange={refreshPermissions}
                    onOpenOrder={openOrder}
                  />
                )}
              {production && (
                <OperationsOverview
                  key={'metrics/' + organizationId + '/' + permissions.join('/')}
                  organizationId={organizationId}
                  busy={busy}
                  onSessionExpired={onSessionExpired}
                  onAccessChange={refreshPermissions}
                />
              )}
              {data.organization.permissions.includes('DOCUMENTS_READ') && (
                <OrganizationDocuments
                  key={'documents/' + organizationId + '/' + data.organization.permissions.join('/')}
                  organizationId={organizationId}
                  userId={userId}
                  permissions={data.organization.permissions}
                  csrfToken={csrfToken}
                  busy={busy}
                  startAction={startAccessAction}
                  finishAction={finishAccessAction}
                  onSessionExpired={onSessionExpired}
                  onAccessChange={refreshPermissions}
                />
              )}
              {data.organization.permissions.includes('MAINTENANCE_READ') && (
                <OrganizationMaintenance
                  key={'maintenance/' + data.organization.permissions.join('/')}
                  organizationId={organizationId}
                  permissions={data.organization.permissions}
                  csrfToken={csrfToken}
                  revision={maintenanceRevision}
                  busy={busy}
                  startAction={startAccessAction}
                  finishAction={finishAccessAction}
                  onSessionExpired={onSessionExpired}
                  onAccessChange={refreshPermissions}
                  onOpenOrder={openOrder}
                />
              )}
              {data.organization.permissions.includes('INVENTORY_READ') && (
                <OrganizationInventory
                  organizationId={organizationId}
                  csrfToken={csrfToken}
                  revision={inventoryRevision}
                  busy={busy}
                  canManage={data.organization.permissions.includes('INVENTORY_MANAGE')}
                  startAction={startAccessAction}
                  finishAction={finishAccessAction}
                  onSessionExpired={onSessionExpired}
                />
              )}
              {data.organization.permissions.includes('PURCHASES_READ') && (
                <OrganizationPurchases
                  organizationId={organizationId}
                  userId={userId}
                  csrfToken={csrfToken}
                  permissions={data.organization.permissions}
                  owner={data.organization.role === 'OWNER'}
                  members={data.members}
                  busy={busy}
                  startAction={startAccessAction}
                  finishAction={finishAccessAction}
                  onSessionExpired={onSessionExpired}
                  onReceived={() => setInventoryRevision((revision) => revision + 1)}
                />
              )}
              {canReadMembers(data.organization) && (
                <section className="access-panel" aria-labelledby="organization-members-title">
                  <h3 id="organization-members-title" ref={membersHeading} tabIndex={-1}>Miembros</h3>
                  {canManageMembers(data.organization) && (
                    <form className="form-inline" onSubmit={(event) => void addMember(event)}>
                      <label className="field">
                        <span>Correo de la cuenta existente</span>
                        <input type="email" name="email" required maxLength={254} disabled={busy} />
                      </label>
                      <button type="submit" disabled={busy}>Agregar miembro</button>
                    </form>
                  )}
                  {data.members.length === 0 ? <p className="muted">No hay miembros activos para mostrar.</p> : (
                    <ul className="member-list">
                      {data.members.map((member) => (
                        <li key={member.userId}>
                          <div className="member-summary">
                            <div className="member-identity">
                              <strong>{member.displayName}</strong>
                              <span>{member.email}</span>
                            </div>
                            <span className="role-label">{membershipLabel(member)}</span>
                            {canRevokeMember(data.organization, member) && (
                              <div className="action-row">
                                <button
                                  type="button"
                                  className="button-secondary"
                                  aria-label={confirmMember === member.userId
                                    ? `Cancelar revocación de ${member.displayName}`
                                    : `Revocar acceso de ${member.displayName}`}
                                  aria-expanded={confirmMember === member.userId}
                                  disabled={busy}
                                  onClick={() => setConfirmMember(confirmMember === member.userId ? undefined : member.userId)}
                                >
                                  {confirmMember === member.userId ? 'Cancelar' : 'Revocar acceso'}
                                </button>
                                {confirmMember === member.userId && (
                                  <button type="button" className="button-danger" disabled={busy} onClick={() => void revokeMember(member)}>
                                    Confirmar revocación
                                  </button>
                                )}
                              </div>
                            )}
                          </div>
                          {data.organization.role === 'OWNER' && member.role === 'MEMBER' && data.roles.length > 0 && (
                            <MemberRoleForm
                              key={member.customRole?.id ?? 'basic'} member={member} roles={data.roles} busy={busy} onAssign={assignRole}
                            />
                          )}
                        </li>
                      ))}
                    </ul>
                  )}
                </section>
              )}
              {data.organization.role === 'OWNER' && (
                <OrganizationRoles roles={data.roles} busy={busy} onCreate={createRole} onUpdate={updateRole} onDelete={deleteRole} />
              )}
            </div>
          </div>
        </>
      )}
    </section>
  );
}
