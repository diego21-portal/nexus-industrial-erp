export class IdentityRequestError extends Error {
  readonly status: number | 'network' | 'protocol';

  readonly code?: string;
  readonly correlationId?: string;

  constructor(status: number | 'network' | 'protocol', code?: string, correlationId?: string) {
    super('Falló la solicitud a la API.');
    this.status = status;
    this.code = code;
    this.correlationId = correlationId;
  }
}

type RequestOptions = {
  signal?: AbortSignal;
  mutation?: { method: 'POST' | 'PUT' | 'DELETE'; csrfToken: string; body?: object };
};

export function malformed(): never {
  throw new IdentityRequestError('protocol');
}

export function record(value: unknown): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return malformed();
  }
  return value as Record<string, unknown>;
}

export function nonemptyText(value: unknown): string {
  return typeof value === 'string' && value.length > 0 ? value : malformed();
}

export function list<T>(value: unknown, read: (item: unknown) => T): T[] {
  return Array.isArray(value) ? value.map(read) : malformed();
}

export function empty(value: unknown): void {
  if (value !== undefined) malformed();
}

export function createApiRequest(fetchRequest: typeof fetch = fetch) {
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

    if (!response.ok) {
      // Preserve the HTTP status even when a reverse proxy sends HTML or malformed JSON.
      const detail: unknown = await response.json().catch(() => null);
      const fields = typeof detail === 'object' && detail !== null ? detail : {};
      const code = 'code' in fields && typeof fields.code === 'string' && /^[A-Z_]{1,64}$/.test(fields.code)
        ? fields.code : undefined;
      const reference = 'correlationId' in fields && typeof fields.correlationId === 'string'
        && /^[\da-f-]{36}$/i.test(fields.correlationId) ? fields.correlationId : undefined;
      throw new IdentityRequestError(response.status, code, reference);
    }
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

  return { request, change };
}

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
