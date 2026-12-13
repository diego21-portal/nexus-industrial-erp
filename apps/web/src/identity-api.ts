export type OrganizationRole = 'OWNER' | 'MEMBER';

export type Organization = {
  id: string;
  name: string;
  role: OrganizationRole;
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
  mutation?: { method: 'POST' | 'DELETE'; csrfToken: string; body?: object };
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
  return { id: nonemptyText(data.id), name: nonemptyText(data.name), role: role(data.role) };
}

function member(value: unknown): Member {
  const data = record(value);
  return {
    userId: nonemptyText(data.userId),
    email: nonemptyText(data.email),
    displayName: nonemptyText(data.displayName),
    role: role(data.role),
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

  function post<T>(path: string, body: object | undefined, csrfToken: string, decode: (value: unknown) => T) {
    return request(path, decode, { mutation: { method: 'POST', body, csrfToken } });
  }

  return {
    getSession: (signal?: AbortSignal) => request('/api/auth/session', session, { signal }),
    async login(email: string, password: string) {
      const token = await request('/api/auth/csrf', (value) => nonemptyText(record(value).csrfToken));
      return post('/api/auth/login', { email, password }, token, session);
    },
    logout: (token: string) => post('/api/auth/logout', undefined, token, empty),
    selectOrganization: (organizationId: string, token: string) =>
      post('/api/auth/organization', { organizationId }, token, session),
    getOrganizations: (signal?: AbortSignal) =>
      request(organizationsPath, (value) => list(value, organization), { signal }),
    createOrganization: (name: string, token: string) =>
      post(organizationsPath, { name }, token, organization),
    getOrganization: (id: string, signal?: AbortSignal) =>
      request(organizationPath(id), organization, { signal }),
    getMembers: (id: string, signal?: AbortSignal) =>
      request(membersPath(id), (value) => list(value, member), { signal }),
    addMember: (id: string, email: string, token: string) =>
      post(membersPath(id), { email }, token, member),
    revokeMember: (id: string, userId: string, token: string) =>
      request(`${membersPath(id)}/${encodeURIComponent(userId)}`, empty, {
        mutation: { method: 'DELETE', csrfToken: token },
      }),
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
