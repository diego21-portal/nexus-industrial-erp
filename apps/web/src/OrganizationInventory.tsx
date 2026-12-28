import { useCallback, useEffect, useRef, useState } from 'react';
import type { FormEvent, FormEventHandler } from 'react';
import { hasStatus, identityErrorMessage } from './identity-api';
import { inventoryApi } from './inventory-api';
import type { InventorySnapshot, ManualMovement, Material, Movement, Warehouse } from './inventory-api';

type Load =
  | { kind: 'loading' }
  | { kind: 'ready'; data: InventorySnapshot }
  | { kind: 'failed'; message: string };

type Feedback = { kind: 'notice' | 'error'; message: string };
type InventoryProps = {
  organizationId: string;
  csrfToken: string;
  revision: number;
  busy: boolean;
  canManage: boolean;
  startAction: () => boolean;
  finishAction: () => void;
  onSessionExpired: () => void;
};

const movementLabels: Record<Movement['kind'], string> = {
  IN: 'Entrada',
  OUT: 'Salida',
  RESERVE: 'Reserva',
  RELEASE: 'Liberación',
  CONSUME: 'Consumo',
};
const movementDate = new Intl.DateTimeFormat('es-AR', { dateStyle: 'short', timeStyle: 'short' });

function textInput(data: FormData, field: string): string {
  return String(data.get(field) ?? '').trim();
}

function quantityInput(input: string): string | undefined {
  const match = /^(\d{1,15})(?:[.,](\d{1,3}))?$/.exec(input);
  if (!match || !/[1-9]/.test(input)) return;
  const integer = match[1].replace(/^0+(?=\d)/, '');
  const fraction = match[2]?.replace(/0+$/, '');
  return fraction ? `${integer}.${fraction}` : integer;
}

function displayQuantity(quantity: string): string {
  return quantity.replace('.', ',');
}

function MaterialCatalog({ materials, canManage, busy, onCreate }: {
  materials: Material[];
  canManage: boolean;
  busy: boolean;
  onCreate: FormEventHandler<HTMLFormElement>;
}) {
  return (
    <section aria-labelledby="inventory-materials-title">
      <h4 id="inventory-materials-title">Materiales</h4>
      {canManage && (
        <details className="inventory-form">
          <summary>Nuevo material</summary>
          <form className="form-stack" onSubmit={onCreate}>
            <div className="inventory-fields">
              <label className="field">
                <span>SKU</span>
                <input name="sku" maxLength={64} required disabled={busy} />
              </label>
              <label className="field">
                <span>Nombre del material</span>
                <input name="name" maxLength={120} required disabled={busy} />
              </label>
              <label className="field">
                <span>Unidad</span>
                <input name="unit" maxLength={32} required disabled={busy} />
              </label>
            </div>
            <label className="inventory-checkbox">
              <input type="checkbox" name="isDivisible" disabled={busy} />
              <span>Admite cantidades fraccionarias</span>
            </label>
            <button type="submit" disabled={busy}>Crear material</button>
          </form>
        </details>
      )}
      {materials.length === 0 ? <p className="muted">Todavía no hay materiales.</p> : (
        <ul className="inventory-catalog">
          {materials.map((material) => (
            <li key={material.id}>
              <strong>{material.sku}</strong> <span>{material.name}</span>
              <small>{material.unit} · {material.isDivisible ? 'Fraccionable' : 'Unidades enteras'}</small>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function WarehouseCatalog({ warehouses, canManage, busy, onCreate }: {
  warehouses: Warehouse[];
  canManage: boolean;
  busy: boolean;
  onCreate: FormEventHandler<HTMLFormElement>;
}) {
  return (
    <section aria-labelledby="inventory-warehouses-title">
      <h4 id="inventory-warehouses-title">Depósitos</h4>
      {canManage && (
        <details className="inventory-form">
          <summary>Nuevo depósito</summary>
          <form className="form-stack" onSubmit={onCreate}>
            <div className="inventory-fields">
              <label className="field">
                <span>Código de depósito</span>
                <input name="code" maxLength={64} required disabled={busy} />
              </label>
              <label className="field">
                <span>Nombre del depósito</span>
                <input name="name" maxLength={120} required disabled={busy} />
              </label>
            </div>
            <button type="submit" disabled={busy}>Crear depósito</button>
          </form>
        </details>
      )}
      {warehouses.length === 0 ? <p className="muted">Todavía no hay depósitos.</p> : (
        <ul className="inventory-catalog">
          {warehouses.map((warehouse) => (
            <li key={warehouse.id}><strong>{warehouse.code}</strong> <span>{warehouse.name}</span></li>
          ))}
        </ul>
      )}
    </section>
  );
}

function MovementForm({ materials, warehouses, busy, onSave }: {
  materials: Material[];
  warehouses: Warehouse[];
  busy: boolean;
  onSave: (input: ManualMovement) => Promise<boolean>;
}) {
  const [error, setError] = useState('');
  const attempt = useRef<{ intent: string; requestId: string }>(null);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = event.currentTarget;
    const data = new FormData(form);
    const material = materials.find(({ id }) => id === data.get('materialId'));
    const warehouseId = textInput(data, 'warehouseId');
    const kind = data.get('kind');
    const quantity = quantityInput(textInput(data, 'quantity'));
    const reason = textInput(data, 'reason');
    if (!material || !warehouses.some(({ id }) => id === warehouseId) || (kind !== 'IN' && kind !== 'OUT') || !reason) {
      setError('Elegí el material y el depósito, e ingresá el motivo del movimiento.');
      return;
    }
    if (!quantity || (!material.isDivisible && quantity.includes('.'))) {
      setError(material.isDivisible
        ? 'Ingresá una cantidad positiva con hasta 15 dígitos enteros y 3 decimales.'
        : 'Ingresá una cantidad entera positiva de hasta 15 dígitos para este material.');
      return;
    }
    const input = { materialId: material.id, warehouseId, kind, quantity, reason } satisfies Omit<ManualMovement, 'requestId'>;
    const intent = JSON.stringify(input);
    if (attempt.current?.intent !== intent) attempt.current = { intent, requestId: crypto.randomUUID() };
    setError('');
    if (await onSave({ ...input, requestId: attempt.current.requestId })) {
      attempt.current = null;
      form.reset();
    }
  }

  return (
    <details className="inventory-form">
      <summary>Registrar movimiento</summary>
      <form className="form-stack" onSubmit={(event) => void submit(event)}>
        <div className="inventory-fields">
          <label className="field">
            <span>Material</span>
            <select name="materialId" defaultValue="" required disabled={busy}>
              <option value="" disabled>Elegí un material</option>
              {materials.map(({ id, sku, name }) => <option value={id} key={id}>{sku} · {name}</option>)}
            </select>
          </label>
          <label className="field">
            <span>Depósito</span>
            <select name="warehouseId" defaultValue="" required disabled={busy}>
              <option value="" disabled>Elegí un depósito</option>
              {warehouses.map(({ id, code, name }) => <option value={id} key={id}>{code} · {name}</option>)}
            </select>
          </label>
          <label className="field">
            <span>Tipo de movimiento</span>
            <select name="kind" defaultValue="IN" disabled={busy}>
              <option value="IN">Entrada</option>
              <option value="OUT">Salida</option>
            </select>
          </label>
          <label className="field">
            <span>Cantidad</span>
            <input name="quantity" inputMode="decimal" maxLength={19} required disabled={busy} />
          </label>
        </div>
        <label className="field">
          <span>Motivo</span>
          <textarea name="reason" rows={2} maxLength={500} required disabled={busy} />
        </label>
        {error && <p className="feedback feedback--error" role="alert">{error}</p>}
        <button type="submit" disabled={busy}>Guardar movimiento</button>
      </form>
    </details>
  );
}

function InventoryRecords({ materials, warehouses, balances, movements }: InventorySnapshot) {
  const materialById = new Map(materials.map((entry) => [entry.id, entry]));
  const warehouseById = new Map(warehouses.map((entry) => [entry.id, entry]));
  return (
    <>
      <section aria-labelledby="inventory-balances-title">
        <h4 id="inventory-balances-title">Saldos</h4>
        {balances.length === 0 ? <p className="muted">Los saldos aparecen al registrar el primer movimiento.</p> : (
          <div className="inventory-table" role="region" tabIndex={0} aria-labelledby="inventory-balances-title">
            <table aria-labelledby="inventory-balances-title">
              <thead>
                <tr>
                  <th scope="col">Material</th>
                  <th scope="col">Depósito</th>
                  <th scope="col">Unidad</th>
                  <th scope="col" className="quantity-cell">Físico</th>
                  <th scope="col" className="quantity-cell">Reservado</th>
                  <th scope="col" className="quantity-cell">Disponible</th>
                </tr>
              </thead>
              <tbody>
                {balances.map((balance) => (
                  <tr key={`${balance.materialId}/${balance.warehouseId}`}>
                    <th scope="row">{materialById.get(balance.materialId)?.sku ?? balance.materialId}</th>
                    <td>{warehouseById.get(balance.warehouseId)?.code ?? balance.warehouseId}</td>
                    <td>{materialById.get(balance.materialId)?.unit ?? '—'}</td>
                    <td className="quantity-cell">{displayQuantity(balance.physical)}</td>
                    <td className="quantity-cell">{displayQuantity(balance.reserved)}</td>
                    <td className="quantity-cell">{displayQuantity(balance.available)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
      <section aria-labelledby="inventory-movements-title">
        <h4 id="inventory-movements-title">Kardex</h4>
        {movements.length === 0 ? <p className="muted">Todavía no hay movimientos.</p> : (
          <>
            <p className="muted">Hasta 50 movimientos recientes.</p>
            <div className="inventory-table" role="region" tabIndex={0} aria-labelledby="inventory-movements-title">
              <table aria-labelledby="inventory-movements-title">
                <thead>
                  <tr>
                    <th scope="col">Fecha</th>
                    <th scope="col">Tipo</th>
                    <th scope="col">Material</th>
                    <th scope="col">Depósito</th>
                    <th scope="col" className="quantity-cell">Cantidad</th>
                    <th scope="col" className="quantity-cell">Δ físico</th>
                    <th scope="col" className="quantity-cell">Δ reservado</th>
                    <th scope="col">Motivo</th>
                  </tr>
                </thead>
                <tbody>
                  {movements.map((movement) => (
                    <tr key={movement.id}>
                      <td><time dateTime={movement.createdAt}>{movementDate.format(new Date(movement.createdAt))}</time></td>
                      <th scope="row">
                        {movementLabels[movement.kind]}
                        <small className="movement-reference" title={movement.id}>Kardex {movement.id.slice(0, 8).toUpperCase()}</small>
                      </th>
                      <td>{materialById.get(movement.materialId)?.sku ?? movement.materialId}</td>
                      <td>{warehouseById.get(movement.warehouseId)?.code ?? movement.warehouseId}</td>
                      <td className="quantity-cell">{displayQuantity(movement.quantity)}</td>
                      <td className="quantity-cell">{displayQuantity(movement.physicalDelta)}</td>
                      <td className="quantity-cell">{displayQuantity(movement.reservedDelta)}</td>
                      <td className="movement-reason">{movement.reason ?? '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </section>
    </>
  );
}

export function OrganizationInventory({
  organizationId, csrfToken, revision, canManage, busy, startAction, finishAction, onSessionExpired,
}: InventoryProps) {
  const [load, setLoad] = useState<Load>({ kind: 'loading' });
  const [feedback, setFeedback] = useState<Feedback>();
  const lifetime = useRef<AbortController | null>(null);

  const readInventory = useCallback(async (signal: AbortSignal) => {
    try {
      const data = await inventoryApi.getSnapshot(organizationId, signal);
      if (!signal.aborted) setLoad({ kind: 'ready', data });
    } catch (error) {
      if (signal.aborted) return;
      if (hasStatus(error, 401)) onSessionExpired();
      else setLoad({ kind: 'failed', message: identityErrorMessage(error) });
    }
  }, [organizationId, onSessionExpired]);

  useEffect(() => {
    const controller = new AbortController();
    lifetime.current = controller;
    void readInventory(controller.signal);
    return () => {
      controller.abort();
      lifetime.current = null;
    };
  }, [readInventory, revision]);

  async function refresh() {
    const controller = lifetime.current;
    if (!controller || load.kind === 'loading' || !startAction()) return;
    setFeedback(undefined);
    try {
      await readInventory(controller.signal);
    } finally {
      finishAction();
    }
  }

  async function save<T>(request: (signal: AbortSignal) => Promise<T>, notice: string, conflict: string) {
    const controller = lifetime.current;
    if (!canManage || load.kind !== 'ready' || !controller || !startAction()) return false;
    const { signal } = controller;
    setFeedback(undefined);
    try {
      await request(signal);
      if (signal.aborted) return false;
      setFeedback({ kind: 'notice', message: notice });
      await readInventory(signal);
      return true;
    } catch (error) {
      if (signal.aborted) return false;
      if (hasStatus(error, 401)) onSessionExpired();
      else if (hasStatus(error, 403) || hasStatus(error, 404)) {
        // Una membresía o un permiso revocado invalida los datos de la vista.
        setLoad({ kind: 'failed', message: identityErrorMessage(error) });
      } else {
        setFeedback({
          kind: 'error',
          message: hasStatus(error, 409) ? conflict : identityErrorMessage(error),
        });
      }
      return false;
    } finally {
      finishAction();
    }
  }

  async function createMaterial(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const input = {
      sku: textInput(data, 'sku'),
      name: textInput(data, 'name'),
      unit: textInput(data, 'unit'),
      isDivisible: data.has('isDivisible'),
    };
    if (!input.sku || !input.name || !input.unit) {
      setFeedback({ kind: 'error', message: 'Ingresá el SKU, el nombre y la unidad del material.' });
      return;
    }
    if (await save(
      (signal) => inventoryApi.createMaterial(organizationId, input, csrfToken, signal),
      'Material creado.',
      'Ya existe un material con ese SKU en la organización.',
    )) form.reset();
  }

  async function createWarehouse(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const input = { code: textInput(data, 'code'), name: textInput(data, 'name') };
    if (!input.code || !input.name) {
      setFeedback({ kind: 'error', message: 'Ingresá el código y el nombre del depósito.' });
      return;
    }
    if (await save(
      (signal) => inventoryApi.createWarehouse(organizationId, input, csrfToken, signal),
      'Depósito creado.',
      'Ya existe un depósito con ese código en la organización.',
    )) form.reset();
  }

  return (
    <section className="access-panel inventory-panel" aria-labelledby="inventory-title">
      <div className="inventory-header">
        <h3 id="inventory-title" tabIndex={-1}>Inventario</h3>
        <button className="button-secondary" type="button" disabled={busy || load.kind === 'loading'} onClick={() => void refresh()}>
          Actualizar inventario
        </button>
      </div>
      {feedback && <p className={`feedback feedback--${feedback.kind}`} role={feedback.kind === 'error' ? 'alert' : 'status'}>{feedback.message}</p>}
      {load.kind === 'loading' && <p className="muted" role="status">Cargando inventario…</p>}
      {load.kind === 'failed' && <p className="feedback feedback--error" role="alert">{load.message}</p>}
      {load.kind === 'ready' && (
        <>
          <div className="inventory-catalogs">
            <MaterialCatalog materials={load.data.materials} canManage={canManage} busy={busy} onCreate={(event) => void createMaterial(event)} />
            <WarehouseCatalog warehouses={load.data.warehouses} canManage={canManage} busy={busy} onCreate={(event) => void createWarehouse(event)} />
          </div>
          {canManage && (
            load.data.materials.length > 0 && load.data.warehouses.length > 0 ? (
              <MovementForm
                materials={load.data.materials}
                warehouses={load.data.warehouses}
                busy={busy}
                onSave={(input) => save(
                  (signal) => inventoryApi.createMovement(organizationId, input, csrfToken, signal),
                  'Movimiento registrado.',
                  'El movimiento entra en conflicto con el estado del inventario. Comprobá el saldo disponible.',
                )}
              />
            ) : <p className="muted">Creá un material y un depósito para registrar movimientos.</p>
          )}
          <InventoryRecords {...load.data} />
        </>
      )}
    </section>
  );
}
