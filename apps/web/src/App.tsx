import { useEffect, useState } from 'react';
import { checkHealth } from './health';
import type { HealthReport } from './health';

type Check =
  | { phase: 'checking'; attempt: number }
  | { phase: 'checked'; attempt: number; report: HealthReport; checkedAt: Date };

type ServiceStatus = {
  label: string;
  tone: 'neutral' | 'ok' | 'warning' | 'error';
};

type DisplayStatus = {
  api: ServiceStatus;
  database: ServiceStatus;
  guidance?: string;
};

const checking: ServiceStatus = { label: 'Comprobando', tone: 'neutral' };
const available: ServiceStatus = { label: 'Disponible', tone: 'ok' };
const unverified: ServiceStatus = { label: 'Sin verificar', tone: 'neutral' };

function describeStatus(report: HealthReport | undefined): DisplayStatus {
  if (!report) {
    return { api: checking, database: checking };
  }

  if (report.kind === 'ready') {
    return { api: available, database: available };
  }

  if (report.kind === 'database-unavailable') {
    return {
      api: available,
      database: { label: 'No disponible', tone: 'warning' },
      guidance: 'Revisá la conexión de la base y volvé a comprobar.',
    };
  }

  return {
    api: report.live
      ? available
      : {
          label: report.reason === 'network' ? 'Sin conexión' : 'Respuesta inesperada',
          tone: 'error',
        },
    database: unverified,
    guidance:
      report.reason === 'invalid-response'
        ? 'La respuesta recibida no coincide con el contrato de estado. Volvé a comprobar.'
        : report.live
          ? 'Se perdió la comunicación durante la comprobación de PostgreSQL. Volvé a comprobar.'
          : 'Revisá que el servidor de la API esté en ejecución y volvé a comprobar.',
  };
}

function ServiceCard({
  id,
  name,
  endpoint,
  status,
}: {
  id: string;
  name: string;
  endpoint: string;
  status: ServiceStatus;
}) {
  return (
    <section className="service-card" aria-labelledby={id}>
      <h2 id={id}>{name}</h2>
      <p className="service-endpoint">
        <code>GET {endpoint}</code>
      </p>
      <span className={`service-status service-status--${status.tone}`}>{status.label}</span>
    </section>
  );
}

export function App() {
  const [check, setCheck] = useState<Check>({ phase: 'checking', attempt: 0 });
  const { attempt } = check;

  useEffect(() => {
    const controller = new AbortController();

    void checkHealth(controller.signal).then((report) => {
      if (!controller.signal.aborted) {
        setCheck({ phase: 'checked', attempt, report, checkedAt: new Date() });
      }
    });

    return () => controller.abort();
  }, [attempt]);

  const pending = check.phase === 'checking';
  const { api, database, guidance } = describeStatus(
    check.phase === 'checked' ? check.report : undefined,
  );

  function recheck() {
    setCheck((current) =>
      current.phase === 'checking'
        ? current
        : { phase: 'checking', attempt: current.attempt + 1 },
    );
  }

  return (
    <>
      <header className="site-header">
        <div className="page-width site-header__inner">
          <span className="brand-mark" aria-hidden="true">
            N
          </span>
          <span>Nexus Industrial ERP</span>
        </div>
      </header>

      <main className="page-width workspace">
        <div className="workspace-heading">
          <div>
            <h1>Estado del sistema</h1>
            <p>Conectividad con la API y PostgreSQL.</p>
          </div>
          <button type="button" onClick={recheck} aria-disabled={pending}>
            Volver a comprobar
          </button>
        </div>

        <div className="service-grid" aria-busy={pending}>
          <ServiceCard id="api" name="API" endpoint="/health/live" status={api} />
          <ServiceCard id="database" name="PostgreSQL" endpoint="/health/ready" status={database} />
        </div>

        {guidance && <p className="guidance">{guidance}</p>}

        {check.phase === 'checked' && (
          <p className="checked-at">
            Última comprobación{' '}
            <time dateTime={check.checkedAt.toISOString()}>
              {check.checkedAt.toLocaleTimeString('es-AR')}
            </time>
          </p>
        )}

        <p className="visually-hidden" role="status" aria-atomic="true">
          {pending
            ? 'Comprobando la API y PostgreSQL.'
            : `API. ${api.label}. PostgreSQL. ${database.label}. ${guidance ?? ''}`}
        </p>
      </main>
    </>
  );
}
