import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import type { CustomRole, OrganizationPermission, RoleInput } from './identity-api';

const permissionNames: Record<OrganizationPermission, string> = {
  MEMBERS_READ: 'Ver miembros',
  MEMBERS_MANAGE: 'Gestionar miembros',
};

type RoleFormProps = {
  role?: CustomRole;
  busy: boolean;
  onSave: (input: RoleInput) => Promise<boolean>;
  onCancel?: () => void;
};

function RoleForm({ role, busy, onSave, onCancel }: RoleFormProps) {
  const input = useRef<HTMLInputElement>(null);
  const [read, setRead] = useState(role?.permissions.includes('MEMBERS_READ') ?? false);
  const [manage, setManage] = useState(role?.permissions.includes('MEMBERS_MANAGE') ?? false);
  const [error, setError] = useState('');

  const editing = role !== undefined;
  useEffect(() => {
    if (editing) input.current?.focus();
  }, [editing]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = event.currentTarget;
    const name = String(new FormData(form).get('name') ?? '').trim();
    const permissions: OrganizationPermission[] = [];
    if (read || manage) permissions.push('MEMBERS_READ');
    if (manage) permissions.push('MEMBERS_MANAGE');
    if (!name || permissions.length === 0) {
      setError('Ingresá un nombre y seleccioná al menos un permiso.');
      return;
    }
    setError('');
    if (await onSave({ name, permissions }) && !editing) {
      form.reset();
      setRead(false);
      setManage(false);
    }
  }

  return (
    <form className="form-stack role-form" onSubmit={(event) => void submit(event)}>
      <label className="field">
        <span>Nombre del rol</span>
        <input ref={input} name="name" defaultValue={role?.name} maxLength={80} required disabled={busy} />
      </label>
      <fieldset className="permission-options" disabled={busy}>
        <legend>Permisos</legend>
        <label>
          <input type="checkbox" checked={read || manage} disabled={manage} onChange={(event) => setRead(event.currentTarget.checked)} />
          <span>{permissionNames.MEMBERS_READ}</span>
        </label>
        <label>
          <input type="checkbox" checked={manage} onChange={(event) => setManage(event.currentTarget.checked)} />
          <span>{permissionNames.MEMBERS_MANAGE}</span>
        </label>
      </fieldset>
      <p className="muted role-note">Gestionar miembros incluye ver la lista y agregar o revocar miembros básicos.</p>
      {error && <p className="feedback feedback--error" role="alert">{error}</p>}
      <div className="action-row">
        <button type="submit" disabled={busy}>{editing ? 'Guardar cambios' : 'Crear rol'}</button>
        {onCancel && <button type="button" className="button-secondary" disabled={busy} onClick={onCancel}>Cancelar edición</button>}
      </div>
    </form>
  );
}

type OrganizationRolesProps = {
  roles: CustomRole[];
  busy: boolean;
  onCreate: (input: RoleInput) => Promise<boolean>;
  onUpdate: (roleId: string, input: RoleInput) => Promise<boolean>;
  onDelete: (role: CustomRole) => Promise<boolean>;
};

export function OrganizationRoles({ roles, busy, onCreate, onUpdate, onDelete }: OrganizationRolesProps) {
  const heading = useRef<HTMLHeadingElement>(null);
  const [editingId, setEditingId] = useState<string>();
  const [deletingId, setDeletingId] = useState<string>();

  function closeEditor() {
    setEditingId(undefined);
    heading.current?.focus();
  }

  async function save(roleId: string, input: RoleInput) {
    const saved = await onUpdate(roleId, input);
    if (saved) closeEditor();
    return saved;
  }

  async function deleteRole(role: CustomRole) {
    if (await onDelete(role)) {
      setDeletingId(undefined);
      heading.current?.focus();
    }
  }

  return (
    <section className="access-panel" aria-labelledby="organization-roles-title">
      <h3 id="organization-roles-title" ref={heading} tabIndex={-1}>Roles de la organización</h3>
      <p className="muted">Creá roles para los miembros de esta empresa. Solo el propietario asigna roles.</p>
      {roles.length === 0 ? (
        <p className="muted">Todavía no hay roles personalizados.</p>
      ) : (
        <ul className="custom-role-list">
          {roles.map((role) => (
            <li key={role.id}>
              <div className="custom-role-summary">
                <div>
                  <strong>{role.name}</strong>
                  <span>{role.permissions.map((permission) => permissionNames[permission]).join(' · ')}</span>
                </div>
                {editingId !== role.id && (
                  <div className="action-row">
                    <button
                      type="button"
                      className="button-secondary"
                      aria-label={`Editar rol ${role.name}`}
                      disabled={busy}
                      onClick={() => { setDeletingId(undefined); setEditingId(role.id); }}
                    >
                      Editar
                    </button>
                    <button
                      type="button"
                      className="button-secondary"
                      aria-label={deletingId === role.id ? `Cancelar eliminación de ${role.name}` : `Eliminar rol ${role.name}`}
                      aria-expanded={deletingId === role.id}
                      disabled={busy}
                      onClick={() => { setEditingId(undefined); setDeletingId(deletingId === role.id ? undefined : role.id); }}
                    >
                      {deletingId === role.id ? 'Cancelar' : 'Eliminar'}
                    </button>
                    {deletingId === role.id && (
                      <button
                        type="button"
                        className="button-danger"
                        aria-label={`Confirmar eliminación de ${role.name}`}
                        disabled={busy}
                        onClick={() => void deleteRole(role)}
                      >
                        Confirmar eliminación
                      </button>
                    )}
                  </div>
                )}
              </div>
              {editingId === role.id && <RoleForm role={role} busy={busy} onSave={(input) => save(role.id, input)} onCancel={closeEditor} />}
            </li>
          ))}
        </ul>
      )}
      {editingId === undefined && deletingId === undefined && (
        <div className="create-role-panel">
          <h4>Nuevo rol</h4>
          <RoleForm busy={busy} onSave={onCreate} />
        </div>
      )}
    </section>
  );
}
