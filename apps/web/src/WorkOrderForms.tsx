import { useRef, useState, type FormEvent } from 'react';
import { decimalInput } from './decimal';
import type { Action, PlanLine, WorkCatalog, WorkDetail, WorkInput } from './work-orders-api';
import { priorities } from './work-orders-api';
import { commands, priorityNames, reference, withUnit } from './work-order-labels';

type Submission = { disabled: boolean; send: (input: WorkInput) => void };

function field(data: FormData, key: string) {
  return String(data.get(key) ?? '').trim();
}

export function NewWorkOrder({ disabled, send }: Submission) {
  const [error, setError] = useState('');
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const title = field(data, 'title');
    const requester = field(data, 'requester');
    const priority = priorities.find((value) => value === field(data, 'priority'));
    if (!title || !requester || !priority) return setError('Completá el trabajo, el solicitante y la prioridad.');
    setError('');
    send({ action: 'create', title, requester, priority });
  }
  return (
    <form onSubmit={submit}>
      <fieldset className="wo-form" disabled={disabled}>
        <legend>Nueva orden de trabajo</legend>
        <label className="field">Trabajo solicitado<input name="title" required maxLength={160} /></label>
        <div className="wo-fields">
          <label className="field">Solicitante<input name="requester" required maxLength={120} /></label>
          <label className="field">Prioridad
            <select name="priority" defaultValue="MEDIA">
              {priorities.map((value) => <option key={value} value={value}>{priorityNames[value]}</option>)}
            </select>
          </label>
        </div>
        {error && <p role="alert" className="feedback feedback--error">{error}</p>}
        <button type="submit">{commands.create}</button>
      </fieldset>
    </form>
  );
}

function PlanFields({ catalog }: { catalog: WorkCatalog }) {
  const [rows, setRows] = useState<number[]>([]);
  const next = useRef(0);
  return (
    <>
      <div className="wo-fields">
        <label className="field">Inicio previsto<input name="plannedStart" type="date" required /></label>
        <label className="field">Fin previsto<input name="plannedEnd" type="date" required /></label>
      </div>
      {rows.length === 0 && <p className="muted">Sin materiales. Agregá una línea por material y depósito si el trabajo necesita insumos.</p>}
      {rows.map((key, index) => (
        <fieldset className="wo-plan-line" key={key}>
          <legend>Insumo {index + 1}</legend>
          <label className="field">Material
            <select name="materialId" required defaultValue="">
              <option value="" disabled>Elegí un material</option>
              {catalog.materials.map((m) => <option key={m.id} value={m.id}>{m.sku} · {m.name} ({m.unit})</option>)}
            </select>
          </label>
          <label className="field">Depósito
            <select name="warehouseId" required defaultValue="">
              <option value="" disabled>Elegí un depósito</option>
              {catalog.warehouses.map((w) => <option key={w.id} value={w.id}>{w.code} · {w.name}</option>)}
            </select>
          </label>
          <label className="field">Cantidad requerida<input name="quantity" inputMode="decimal" required maxLength={19} /></label>
          <button type="button" className="button-secondary" aria-label={`Quitar insumo ${index + 1}`}
            onClick={() => setRows(rows.filter((row) => row !== key))}>Quitar</button>
        </fieldset>
      ))}
      {catalog.materials.length && catalog.warehouses.length ? (
        <button type="button" className="button-secondary" disabled={rows.length >= 50}
          onClick={() => setRows([...rows, next.current++])}>Agregar material</button>
      ) : <p className="muted">Para planificar insumos, registrá primero materiales y depósitos en Inventario.</p>}
    </>
  );
}

function readPlan(data: FormData, catalog: WorkCatalog): WorkInput | string {
  const plannedStart = field(data, 'plannedStart');
  const plannedEnd = field(data, 'plannedEnd');
  if (!plannedStart || plannedEnd < plannedStart) return 'El fin debe ser igual o posterior al inicio.';
  const lines: PlanLine[] = [];
  const warehouses = data.getAll('warehouseId');
  const quantities = data.getAll('quantity');
  for (const [index, id] of data.getAll('materialId').entries()) {
    const material = catalog.materials.find((row) => row.id === id);
    const warehouseId = String(warehouses[index]);
    const quantity = decimalInput(String(quantities[index]), 3);
    if (!material || !catalog.warehouses.some((row) => row.id === warehouseId) || !quantity) {
      return `Revisá el material, depósito y cantidad del insumo ${index + 1}.`;
    }
    if (!material.isDivisible && !quantity.endsWith('.000')) return material.sku + ' requiere una cantidad entera.';
    if (lines.some((line) => line.materialId === id && line.warehouseId === warehouseId)) {
      return 'Agrupá el mismo material y depósito en una sola línea.';
    }
    lines.push({ materialId: material.id, warehouseId, quantity });
  }
  return { action: 'plan', plannedStart, plannedEnd, lines };
}

function openReservations(order: WorkDetail) {
  return order.lines.flatMap((line) => line.reservations.map((row) => ({
    ...row, material: line.material, warehouse: line.warehouse,
  })));
}

type OrderAction = Exclude<Action, 'attach-document'>;

function readInput(action: OrderAction, data: FormData, order: WorkDetail, catalog: WorkCatalog): WorkInput | string {
  const note = field(data, 'note');
  switch (action) {
    case 'evaluate': {
      const scope = field(data, 'scope');
      const materialNeeds = field(data, 'materialNeeds');
      if (!scope || !materialNeeds) return 'Indicá el alcance y las necesidades de material.';
      return { action, scope, materialNeeds };
    }
    case 'plan': return readPlan(data, catalog);
    case 'assign':
    case 'reassign': {
      const assigneeId = field(data, 'assigneeId');
      return assigneeId ? { action, assigneeId } : 'Elegí un operario habilitado.';
    }
    case 'consume':
    case 'release': {
      const reservationId = field(data, 'reservationId');
      const current = openReservations(order).find((row) => row.id === reservationId);
      const quantity = decimalInput(field(data, 'quantity'), 3);
      if (!current || !quantity) return 'Elegí una reserva e ingresá una cantidad positiva con hasta tres decimales.';
      if (!current.material.isDivisible && !quantity.endsWith('.000')) return 'Ingresá una cantidad entera.';
      if (BigInt(quantity.replace('.', '')) > BigInt(current.remaining.replace('.', ''))) return 'La cantidad supera el remanente.';
      return { action, reservationId, quantity };
    }
    case 'submit': return note ? { action, result: note } : 'Describí el resultado del trabajo.';
    case 'close': return note ? { action, conformity: note } : 'Registrá la conformidad de supervisión.';
    case 'return':
    case 'cancel': return note ? { action, reason: note } : 'Indicá el motivo.';
    case 'schedule':
    case 'unschedule':
    case 'add-dependency':
    case 'remove-dependency': return 'Usá la agenda de producción para modificar la planificación.';
    default: return { action };
  }
}

const noteLabels = {
  submit: 'Resultado del trabajo', close: 'Conformidad de supervisión',
  return: 'Motivo de la devolución', cancel: 'Motivo de cancelación',
};

type WorkActionProps = Submission & { action: OrderAction; order: WorkDetail; catalog: WorkCatalog };

export function WorkAction({ action, order, catalog, disabled, send }: WorkActionProps) {
  const [error, setError] = useState('');
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const input = readInput(action, new FormData(event.currentTarget), order, catalog);
    if (typeof input === 'string') return setError(input);
    setError('');
    send(input);
  }
  const reservations = openReservations(order);
  return (
    <form onSubmit={submit}>
      <fieldset className="wo-form" disabled={disabled}>
        <legend>{commands[action]}</legend>
        {action === 'evaluate' && (
          <div className="wo-fields">
            <label className="field">Alcance del trabajo<textarea name="scope" required maxLength={1000} /></label>
            <label className="field">Necesidades de material<textarea name="materialNeeds" required maxLength={1000} /></label>
          </div>
        )}
        {action === 'plan' && <PlanFields catalog={catalog} />}
        {(action === 'assign' || action === 'reassign') && (
          <label className="field">Operario responsable
            <select name="assigneeId" required defaultValue="">
              <option value="" disabled>Elegí un operario habilitado</option>
              {catalog.operators.map(({ userId, displayName }) => (
                <option value={userId} key={userId}>{displayName} · {reference(userId)}</option>
              ))}
            </select>
          </label>
        )}
        {(action === 'consume' || action === 'release') && (
          <div className="wo-fields">
            <label className="field">Reserva
              <select name="reservationId" required defaultValue={reservations[0]?.id}>
                {reservations.map((row) => (
                  <option value={row.id} key={row.id}>
                    {row.material.sku} · {row.warehouse.code} · {withUnit(row.remaining, row.material.unit)} · {reference(row.id)}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">Cantidad<input name="quantity" inputMode="decimal" required maxLength={19} /></label>
          </div>
        )}
        {(action === 'submit' || action === 'close' || action === 'cancel' || action === 'return') && (
          <label className="field">{noteLabels[action]}<textarea name="note" required maxLength={1000} /></label>
        )}
        {action === 'cancel' && <p>Se liberarán todas las reservas. La cancelación es definitiva.</p>}
        {action === 'submit' && reservations.length > 0 && <p>Hay reservas abiertas. Para cerrar la orden habrá que resolverlas en ejecución.</p>}
        {action === 'reserve' && <p>Se reservarán todos los insumos pendientes si hay stock suficiente en cada depósito.</p>}
        {action === 'approve' && <p>Autorizá el alcance evaluado para habilitar la planificación.</p>}
        {action === 'start' && <p>Al iniciar se habilita el consumo y ya no se podrá cancelar esta orden.</p>}
        {error && <p className="feedback feedback--error" role="alert">{error}</p>}
        <button type="submit" className={action === 'cancel' ? 'button-danger' : undefined}>{commands[action]}</button>
      </fieldset>
    </form>
  );
}
