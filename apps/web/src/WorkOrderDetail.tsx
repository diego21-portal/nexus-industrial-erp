import { useState } from 'react';
import { AttachDrawingForm } from './WorkOrderDrawings';
import { WorkAction } from './WorkOrderForms';
import { amount, commands, day, outcomes, priorityNames, reference, statusNames, withUnit } from './work-order-labels';
import { attachedPdf, type Action, type Status, type WorkCatalog, type WorkDetail, type WorkInput } from './work-orders-api';

export function StatusLabel({ status }: { status: Status }) {
  return <span className="wo-status" data-status={status}>{statusNames[status]}</span>;
}

const eventTime = new Intl.DateTimeFormat('es-AR', { dateStyle: 'short', timeStyle: 'short' });
const movementNames = { RESERVE: 'Reserva', CONSUME: 'Consumo', RELEASE: 'Liberación' };

function History({ order }: { order: WorkDetail }) {
  return (
    <section aria-labelledby="wo-history">
      <h5 id="wo-history">Historial de la orden</h5>
      <ol className="wo-history">
        {order.events.map((entry) => (
          <li key={entry.version}>
            <span className="wo-step" aria-label={`Versión ${entry.version}`}>{entry.version}</span>
            <div>
              <div className="wo-row">
                <strong>{outcomes[entry.action]}</strong>
                <time dateTime={entry.createdAt}>{eventTime.format(new Date(entry.createdAt))}</time>
              </div>
              <span className="wo-meta">{entry.actorName}
                {entry.assigneeName && (entry.action === 'assign' || entry.action === 'reassign') && ' → ' + entry.assigneeName}
                {' · '}{entry.fromStatus && entry.fromStatus !== entry.toStatus && statusNames[entry.fromStatus] + ' → '}
                {statusNames[entry.toStatus]}
              </span>
              {entry.note && <p>{entry.note}</p>}
              {entry.movements.map((movement) => {
                const line = order.lines.find((row) =>
                  row.material.id === movement.materialId && row.warehouse.id === movement.warehouseId);
                return (
                  <p key={movement.id} className="wo-movement">
                    <strong>{movementNames[movement.kind]} · {withUnit(movement.quantity, line?.material.unit ?? '')}</strong>
                    {' · '}{line?.material.sku} · {line?.warehouse.code}
                    <span className="wo-meta" title={movement.id}>Kardex {reference(movement.id)} · Reserva {reference(movement.reservationId)}</span>
                  </p>
                );
              })}
            </div>
          </li>
        ))}
      </ol>
    </section>
  );
}

function Materials({ order }: { order: WorkDetail }) {
  const planned = Boolean(order.plannedStart);
  if (!planned) return null;
  return (
    <section aria-labelledby="wo-materials">
      <h5 id="wo-materials">Materiales del plan</h5>
      {!order.lines.length && <p className="muted">Trabajo sin materiales.</p>}
      {order.lines.map(({ material, warehouse, quantity, reserved, available, consumed, shortage }) => (
        <div className="wo-stock" key={material.id + warehouse.id}>
          <div className="wo-row">
            <strong>{material.sku} · {material.name}</strong>
            <span className="wo-meta">{warehouse.code} · {material.unit}</span>
          </div>
          <dl className="wo-counts">
            <div><dt>Requerido</dt><dd>{amount(quantity)}</dd></div>
            <div><dt>Reservado</dt><dd>{amount(reserved)}</dd></div>
            <div><dt>Consumido</dt><dd>{amount(consumed)}</dd></div>
            {available !== null && <div><dt>Disponible en depósito</dt><dd>{amount(available)}</dd></div>}
          </dl>
          {shortage !== null && shortage !== '0.000' &&
            <p className="wo-warning">Faltante para reservar · {withUnit(shortage, material.unit)}</p>}
        </div>
      ))}
    </section>
  );
}

function guidance(order: WorkDetail) {
  if (order.status === 'CERRADA') return 'Supervisión dio su conformidad. La orden quedó cerrada sin reservas pendientes.';
  if (order.status === 'CANCELADA') return 'La orden se canceló y no tiene materiales reservados.';
  if (order.status === 'EN_CONTROL' && order.lines.some((line) => line.reservations.length)) {
    return 'Hay remanentes. Supervisión debe devolver la orden a ejecución para consumirlos o liberarlos antes del cierre.';
  }
  if (order.assigneeId && !order.assigneeActive && ['ASIGNADA', 'EN_EJECUCION'].includes(order.status)) {
    return 'El responsable perdió el acceso. Supervisión debe reasignar la orden para continuar.';
  }
  if (order.status === 'ASIGNADA' && order.lines.some((line) => line.quantity !== line.reserved)) {
    return 'Oficina técnica debe completar las reservas antes de que el operario pueda iniciar.';
  }
  if (order.allowedActions.length) return null;
  const steps = {
    SOLICITADA: 'Pendiente de evaluación por oficina técnica.',
    EVALUADA: 'Pendiente de aprobación por supervisión.',
    APROBADA: 'Oficina técnica puede definir fechas e insumos.',
    PLANIFICADA: 'Oficina técnica debe asignar un operario.',
    ASIGNADA: 'El operario asignado ya puede iniciar el trabajo.',
    EN_EJECUCION: 'El operario debe registrar el resultado y enviar el trabajo a control.',
    EN_CONTROL: 'Pendiente de revisión por supervisión.',
  };
  return steps[order.status];
}

type DetailProps = {
  organizationId: string;
  order: WorkDetail;
  catalog: WorkCatalog;
  disabled: boolean;
  send: (input: WorkInput) => void;
};

export function WorkOrderDetail({ organizationId, order, catalog, disabled, send }: DetailProps) {
  const [chosen, setChosen] = useState<Action>();
  const action = chosen && order.allowedActions.includes(chosen) ? chosen : order.allowedActions[0];
  const hint = guidance(order);
  return (
    <article className="wo-detail" aria-labelledby="wo-detail-title">
      <header>
        <div className="wo-row">
          <span className="wo-code">OT {reference(order.id)} · Versión {order.version}</span>
          <StatusLabel status={order.status} />
        </div>
        <h4 id="wo-detail-title">{order.title}</h4>
        <dl className="wo-info">
          <div><dt>Solicitante</dt><dd>{order.requester}</dd></div>
          <div><dt>Prioridad</dt><dd>{priorityNames[order.priority]}</dd></div>
          <div><dt>Operario</dt><dd>{order.assigneeName ?? 'Sin asignar'}</dd></div>
          {order.plannedStart && order.plannedEnd &&
            <div><dt>Período previsto</dt><dd>{day(order.plannedStart)} – {day(order.plannedEnd)}</dd></div>}
        </dl>
        {order.scope && <p><strong>Alcance</strong> · {order.scope}</p>}
        {order.materialNeeds && <p><strong>Necesidades</strong> · {order.materialNeeds}</p>}
      </header>
      {order.maintenance && (
        <section className="wo-stock" aria-labelledby="wo-preventive-title">
          <h5 id="wo-preventive-title">Origen preventivo</h5>
          <p><strong>{order.maintenance.assetCode} · {order.maintenance.assetName}</strong></p>
          <p>{order.maintenance.planTitle} · Vencimiento <time dateTime={order.maintenance.dueDate}>{day(order.maintenance.dueDate)}</time></p>
          <p>{order.maintenance.instructions}</p>
        </section>
      )}
      <Materials order={order} />
      {order.documents.length > 0 && (
        <section aria-labelledby="wo-linked-drawings">
          <h5 id="wo-linked-drawings">Planos vinculados</h5>
          <ul className="wo-drawings">
            {order.documents.map(({ documentId, revisionId, code, name, number }) => (
              <li key={documentId} className="wo-stock">
                <strong>{code} · {name}</strong>
                <a href={attachedPdf(organizationId, order.id, revisionId)}>Descargar PDF · {code} · Revisión {number}</a>
              </li>
            ))}
          </ul>
        </section>
      )}
      {hint && <p className="wo-hint">{hint}</p>}
      {action && (
        <section aria-label="Acciones de la orden">
          {order.allowedActions.length > 1 && (
            <div role="group" className="wo-actions" aria-label="Elegir acción">
              {order.allowedActions.map((value) => (
                <button key={value} type="button" disabled={disabled} aria-pressed={value === action}
                  className={value === action ? '' : 'button-secondary'} onClick={() => setChosen(value)}>
                  {commands[value]}
                </button>
              ))}
            </div>
          )}
          {action === 'attach-document'
            ? <AttachDrawingForm organizationId={organizationId} orderId={order.id} disabled={disabled} send={send} />
            : <WorkAction key={action} action={action} order={order} catalog={catalog} disabled={disabled} send={send} />}
        </section>
      )}
      <History order={order} />
    </article>
  );
}
