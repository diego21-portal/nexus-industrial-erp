export type OrganizationRole = 'OWNER' | 'MEMBER';
export const organizationPermissions = ['MEMBERS_READ', 'MEMBERS_MANAGE'] as const;
export type OrganizationPermission = (typeof organizationPermissions)[number];

type RoleSummary = { id: string; name: string };

export type CustomRole = RoleSummary & { permissions: OrganizationPermission[] };
export type RoleInput = Pick<CustomRole, 'name' | 'permissions'>;

export type Organization = {
  id: string;
  name: string;
  role: OrganizationRole;
  permissions: OrganizationPermission[];
  customRole: RoleSummary | null;
};

type User = {
  id: string;
  email: string;
  displayName: string;
};

export type Member = {
  userId: string;
  email: string;
  displayName: string;
  role: OrganizationRole;
  customRole: RoleSummary | null;
};

export type Session = {
  user: User;
  activeOrganizationId: string | null;
  csrfToken: string;
};

export class IdentityRequestError extends Error {
  readonly status: number | 'network' | 'protocol';

  constructor(status: number | 'network' | 'protocol') {
    super('Falló la solicitud de identidad.');
    this.status = status;
  }
}

type RequestOptions = {
  signal?: AbortSignal;
  mutation?: { method: 'POST' | 'PUT' | 'DELETE'; csrfToken: string; body?: object };
};

function malformed(): never {
  throw new IdentityRequestError('protocol');
}

function record(value: unknown): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return malformed();
  }
  return value as Record<string, unknown>;
}

function nonemptyText(value: unknown): string {
  return typeof value === 'string' && value.length > 0 ? value : malformed();
}

function role(value: unknown): OrganizationRole {
  return value === 'OWNER' || value === 'MEMBER' ? value : malformed();
}

function roleSummary(value: unknown): RoleSummary {
  const data = record(value);
  return { id: nonemptyText(data.id), name: nonemptyText(data.name) };
}

function permissions(value: unknown): OrganizationPermission[] {
  const result = list(value, (entry) =>
    entry === 'MEMBERS_READ' || entry === 'MEMBERS_MANAGE' ? entry : malformed(),
  );
  if (new Set(result).size !== result.length ||
      (result.includes('MEMBERS_MANAGE') && !result.includes('MEMBERS_READ'))) malformed();
  return result;
}

function customRole(value: unknown): CustomRole {
  const data = record(value);
  return { ...roleSummary(data), permissions: permissions(data.permissions) };
}

function session(value: unknown): Session {
  const data = record(value);
  const user = record(data.user);
  return {
    user: { id: nonemptyText(user.id), email: nonemptyText(user.email), displayName: nonemptyText(user.displayName) },
    activeOrganizationId: data.activeOrganizationId === null ? null : nonemptyText(data.activeOrganizationId),
    csrfToken: nonemptyText(data.csrfToken),
  };
}

function organization(value: unknown): Organization {
  const data = record(value);
  return {
    id: nonemptyText(data.id),
    name: nonemptyText(data.name),
    role: role(data.role),
    permissions: permissions(data.permissions),
    customRole: data.customRole === null ? null : roleSummary(data.customRole),
  };
}

function member(value: unknown): Member {
  const data = record(value);
  return {
    userId: nonemptyText(data.userId),
    email: nonemptyText(data.email),
    displayName: nonemptyText(data.displayName),
    role: role(data.role),
    customRole: data.customRole === null ? null : roleSummary(data.customRole),
  };
}

function list<T>(value: unknown, read: (item: unknown) => T): T[] {
  return Array.isArray(value) ? value.map(read) : malformed();
}

function empty(value: unknown): void {
  if (value !== undefined) malformed();
}

const organizationsPath = '/api/organizations';
const organizationPath = (id: string) => `${organizationsPath}/${encodeURIComponent(id)}`;
const membersPath = (id: string) => `${organizationPath(id)}/members`;
const memberPath = (id: string, userId: string) => `${membersPath(id)}/${encodeURIComponent(userId)}`;
const rolesPath = (id: string) => `${organizationPath(id)}/roles`;
const rolePath = (id: string, roleId: string) => `${rolesPath(id)}/${encodeURIComponent(roleId)}`;

export function createIdentityApi(fetchRequest: typeof fetch = fetch) {
  async function request<T>(
    path: string,
    decode: (value: unknown) => T,
    { signal, mutation }: RequestOptions = {},
  ): Promise<T> {
    const timeout = AbortSignal.timeout(10_000);
    const headers = new Headers({ Accept: 'application/json' });
    if (mutation) headers.set('x-csrf-token', mutation.csrfToken);
    if (mutation?.body) headers.set('Content-Type', 'application/json');

    let response: Response;
    try {
      response = await fetchRequest(path, {
        method: mutation?.method ?? 'GET',
        body: mutation?.body ? JSON.stringify(mutation.body) : undefined,
        cache: 'no-store',
        credentials: 'same-origin',
        redirect: 'error',
        headers,
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      });
    } catch {
      throw new IdentityRequestError('network');
    }

    if (!response.ok) throw new IdentityRequestError(response.status);
    if (response.status === 204) return decode(undefined);

    const contentType = response.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase();
    if (contentType !== 'application/json') malformed();

    let data: unknown;
    try {
      data = await response.json();
    } catch {
      return malformed();
    }
    return decode(data);
  }

  function change<T>(
    path: string,
    method: 'POST' | 'PUT' | 'DELETE',
    body: object | undefined,
    csrfToken: string,
    decode: (value: unknown) => T,
    signal?: AbortSignal,
  ) {
    return request(path, decode, { mutation: { method, body, csrfToken }, signal });
  }

  return {
    getSession: (signal?: AbortSignal) => request('/api/auth/session', session, { signal }),
    async login(email: string, password: string) {
      const token = await request('/api/auth/csrf', (value) => nonemptyText(record(value).csrfToken));
      return change('/api/auth/login', 'POST', { email, password }, token, session);
    },
    logout: (token: string) => change('/api/auth/logout', 'POST', undefined, token, empty),
    selectOrganization: (organizationId: string, token: string) =>
      change('/api/auth/organization', 'POST', { organizationId }, token, session),
    getOrganizations: (signal?: AbortSignal) =>
      request(organizationsPath, (value) => list(value, organization), { signal }),
    createOrganization: (name: string, token: string) =>
      change(organizationsPath, 'POST', { name }, token, organization),
    getOrganization: (id: string, signal?: AbortSignal) =>
      request(organizationPath(id), organization, { signal }),
    getMembers: (id: string, signal?: AbortSignal) =>
      request(membersPath(id), (value) => list(value, member), { signal }),
    addMember: (id: string, email: string, token: string, signal?: AbortSignal) =>
      change(membersPath(id), 'POST', { email }, token, member, signal),
    revokeMember: (id: string, userId: string, token: string, signal?: AbortSignal) =>
      change(memberPath(id, userId), 'DELETE', undefined, token, empty, signal),
    setMemberRole: (id: string, userId: string, roleId: string | null, token: string, signal?: AbortSignal) =>
      change(`${memberPath(id, userId)}/role`, 'PUT', { roleId }, token, member, signal),
    getRoles: (id: string, signal?: AbortSignal) =>
      request(rolesPath(id), (value) => list(value, customRole), { signal }),
    createRole: (id: string, input: RoleInput, token: string, signal?: AbortSignal) =>
      change(rolesPath(id), 'POST', input, token, customRole, signal),
    updateRole: (id: string, roleId: string, input: RoleInput, token: string, signal?: AbortSignal) =>
      change(rolePath(id, roleId), 'PUT', input, token, customRole, signal),
    deleteRole: (id: string, roleId: string, token: string, signal?: AbortSignal) =>
      change(rolePath(id, roleId), 'DELETE', undefined, token, empty, signal),
  };
}

export const identityApi = createIdentityApi();

export function hasStatus(error: unknown, status: number): boolean {
  return error instanceof IdentityRequestError && error.status === status;
}

export function identityErrorMessage(error: unknown): string {
  if (error instanceof IdentityRequestError) {
    switch (error.status) {
      case 400:
      case 422:
        return 'Revisá los datos ingresados e intentá de nuevo.';
      case 403:
        return 'La solicitud fue rechazada. Actualizá el espacio de trabajo e intentá de nuevo.';
      case 404:
        return 'No se encontró el recurso solicitado o tu cuenta perdió el acceso.';
      case 409:
        return 'Hubo un conflicto con los datos actuales. Actualizá el espacio de trabajo.';
      case 429:
        return 'Se alcanzó el límite de intentos. Esperá antes de volver a probar.';
      case 'network':
      case 502:
      case 503:
      case 504:
        return 'La API no está disponible. Volvé a intentar.';
      case 'protocol':
        return 'La API devolvió una respuesta inesperada.';
    }
  }
  return 'No se pudo completar la solicitud. Volvé a intentar.';
}
