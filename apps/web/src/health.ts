export type HealthReport =
  | { kind: 'ready' }
  | { kind: 'database-unavailable' }
  | { kind: 'unverified'; live: boolean; reason: 'network' | 'invalid-response' };

type ProbeResult =
  | { kind: 'response'; code: number; status: unknown }
  | { kind: 'network' }
  | { kind: 'invalid-response' };

async function readProbe(
  path: '/health/live' | '/health/ready',
  signal: AbortSignal,
  fetchRequest: typeof fetch,
): Promise<ProbeResult> {
  try {
    const response = await fetchRequest(path, {
      cache: 'no-store',
      headers: { Accept: 'application/json' },
      redirect: 'error',
      signal: AbortSignal.any([signal, AbortSignal.timeout(5_000)]),
    });
    const contentType = response.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase();

    if (contentType !== 'application/json') {
      if (response.status === 500 || response.status === 502 || response.status === 504) {
        return { kind: 'network' };
      }

      return { kind: 'invalid-response' };
    }

    const body: unknown = await response.json();
    const status =
      typeof body === 'object' && body !== null && 'status' in body ? body.status : undefined;

    return { kind: 'response', code: response.status, status };
  } catch (error) {
    return { kind: error instanceof SyntaxError ? 'invalid-response' : 'network' };
  }
}

export async function checkHealth(
  signal: AbortSignal,
  fetchRequest: typeof fetch = fetch,
): Promise<HealthReport> {
  const live = await readProbe('/health/live', signal, fetchRequest);

  if (live.kind !== 'response') {
    return { kind: 'unverified', live: false, reason: live.kind };
  }

  if (live.code !== 200 || live.status !== 'ok') {
    return { kind: 'unverified', live: false, reason: 'invalid-response' };
  }

  const ready = await readProbe('/health/ready', signal, fetchRequest);

  if (ready.kind !== 'response') {
    return { kind: 'unverified', live: true, reason: ready.kind };
  }

  if (ready.code === 200 && ready.status === 'ready') {
    return { kind: 'ready' };
  }

  if (ready.code === 503 && ready.status === 'unavailable') {
    return { kind: 'database-unavailable' };
  }

  return { kind: 'unverified', live: true, reason: 'invalid-response' };
}
