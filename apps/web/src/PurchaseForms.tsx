import { useState } from 'react';
import type { FormEvent } from 'react';
import type { Material, Warehouse } from './inventory-api';
import type { ApprovalLimit, DraftInput, PurchaseOrder, ReceiptInput, Supplier } from './purchases-api';
import type { Member } from './identity-api';

export function decimalInput(value: string, places: 2 | 3, allowZero = false): string | undefined {
  const pattern = places === 2 ? /^(\d{1,16})(?:[,.](\d{1,2}))?$/ : /^(\d{1,15})(?:[,.](\d{1,3}))?$/;
  const match = pattern.exec(value.trim());
  if (!match) return;
  const [, whole, fraction = ''] = match;
  if (!allowZero && !/[1-9]/.test(whole + fraction)) return;
  return `${BigInt(whole)}.${fraction.padEnd(places, '0')}`;
}

export function displayDecimal(value: string): string {
  return value.replace('.', ',');
}

function scaledQuantity(value: string): bigint {
  return BigInt(value.replace('.', ''));
}

export function pendingQuantity(line: PurchaseOrder['lines'][number]): string {
  const pending = scaledQuantity(line.quantity) - scaledQuantity(line.receivedQuantity);
  return `${pending / 1000n}.${(pending % 1000n).toString().padStart(3, '0')}`;
}

type DraftLine = { key: string; materialId: string; quantity: string; unitPrice: string };

export function PurchaseDraftForm({ materials, suppliers, order, busy, onSave, onCancel }: {
  materials: Material[];
  suppliers: Supplier[];
  order?: PurchaseOrder;
  busy: boolean;
  onSave: (input: DraftInput) => Promise<boolean>;
  onCancel: () => void;
}) {
  const [supplierId, setSupplierId] = useState(order?.supplierId ?? '');
  const [lines, setLines] = useState<DraftLine[]>(() =>
    order?.lines.map(({ id, materialId, quantity, unitPrice }) => ({ key: id, materialId, quantity, unitPrice })) ?? [],
  );
  const [error, setError] = useState('');

  function changeLine(key: string, field: keyof Omit<DraftLine, 'key'>, value: string) {
    setLines((current) => current.map((line) => line.key === key ? { ...line, [field]: value } : line));
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    if (!suppliers.some(({ id }) => id === supplierId)) return setError('Elegí un proveedor de esta organización.');
    if (new Set(lines.map(({ materialId }) => materialId)).size !== lines.length) {
      setError('Cada material puede aparecer una vez en la orden.');
      return;
    }
    const validLines: DraftInput['lines'] = [];
    for (const [index, line] of lines.entries()) {
      const material = materials.find(({ id }) => id === line.materialId);
      const quantity = decimalInput(line.quantity, 3);
      const unitPrice = decimalInput(line.unitPrice, 2);
      if (!material || !quantity || !unitPrice || (!material.isDivisible && !quantity.endsWith('.000'))) {
        setError(`Revisá material, cantidad y precio del renglón ${index + 1}. Las unidades indivisibles requieren una cantidad entera.`);
        return;
      }
      validLines.push({ materialId: material.id, quantity, unitPrice });
    }
    setError('');
    await onSave({ supplierId, lines: validLines });
  }

  return (
    <form className="form-stack purchase-form" onSubmit={(event) => void submit(event)}>
      <fieldset className="purchase-fieldset" disabled={busy}>
        <legend>{order ? 'Editar borrador' : 'Nueva orden de compra'}</legend>
        <label className="field">
          <span>Proveedor</span>
          <select required value={supplierId} onChange={(event) => setSupplierId(event.currentTarget.value)}>
            <option value="">Seleccioná un proveedor</option>
            {suppliers.map(({ id, code, name }) => <option key={id} value={id}>{code} · {name}</option>)}
          </select>
        </label>
        {lines.map((line, index) => (
          <fieldset className="purchase-line" key={line.key}>
            <legend>Renglón {index + 1}</legend>
            <label className="field">
              <span>Material</span>
              <select required value={line.materialId} onChange={(event) => changeLine(line.key, 'materialId', event.currentTarget.value)}>
                <option value="">Seleccioná un material</option>
                {materials.map(({ id, sku, name, unit }) => <option key={id} value={id}>{sku} · {name} ({unit})</option>)}
              </select>
            </label>
            <label className="field">
              <span>Cantidad</span>
              <input required inputMode="decimal" maxLength={19} value={line.quantity} onChange={(event) => changeLine(line.key, 'quantity', event.currentTarget.value)} />
            </label>
            <label className="field">
              <span>Precio unitario (ARS)</span>
              <input required inputMode="decimal" maxLength={19} value={line.unitPrice} onChange={(event) => changeLine(line.key, 'unitPrice', event.currentTarget.value)} />
            </label>
            <button type="button" className="button-secondary" aria-label={`Quitar renglón ${index + 1}`} onClick={() => setLines((current) => current.filter(({ key }) => key !== line.key))}>Quitar</button>
          </fieldset>
        ))}
        {materials.length === 0 && <p className="muted">Creá un material en Inventario para agregarlo a la orden.</p>}
        {error && <p className="feedback feedback--error" role="alert">{error}</p>}
        <div className="action-row">
          <button type="button" className="button-secondary" disabled={materials.length === 0 || lines.length >= 100} onClick={() => setLines((current) => [...current, { key: crypto.randomUUID(), materialId: '', quantity: '', unitPrice: '' }])}>Agregar renglón</button>
          <button type="submit">Guardar borrador</button>
          <button type="button" className="button-secondary" onClick={onCancel}>Cancelar edición</button>
        </div>
      </fieldset>
    </form>
  );
}

export function PurchaseReceiptForm({ order, warehouses, materials, busy, onSave }: {
  order: PurchaseOrder;
  warehouses: Warehouse[];
  materials: Material[];
  busy: boolean;
  onSave: (input: Omit<ReceiptInput, 'requestId'>) => Promise<boolean>;
}) {
  const [error, setError] = useState('');
  const materialsById = new Map(materials.map((item) => [item.id, item]));
  const pendingLines = order.lines.filter(({ quantity, receivedQuantity }) => scaledQuantity(quantity) > scaledQuantity(receivedQuantity));

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = event.currentTarget;
    const fields = new FormData(form);
    const warehouseId = String(fields.get('warehouse') ?? '');
    const reference = String(fields.get('reference') ?? '').trim();
    if (!reference || !warehouses.some(({ id }) => id === warehouseId)) {
      setError('Elegí un depósito e ingresá el comprobante.');
      return;
    }

    const lines: ReceiptInput['lines'] = [];
    for (const line of pendingLines) {
      const input = String(fields.get(line.id) ?? '').trim();
      if (!input) continue;
      const quantity = decimalInput(input, 3);
      const material = materialsById.get(line.materialId);
      if (!material || !quantity || (!material.isDivisible && !quantity.endsWith('.000')) ||
          scaledQuantity(quantity) > scaledQuantity(pendingQuantity(line))) {
        setError(`Revisá la cantidad de ${material?.name ?? 'este renglón'} y su saldo pendiente.`);
        return;
      }
      lines.push({ orderLineId: line.id, quantity });
    }
    if (lines.length === 0) {
      setError('Ingresá una cantidad para al menos un renglón.');
      return;
    }

    setError('');
    if (await onSave({ warehouseId, reference, lines })) form.reset();
  }

  return (
    <form className="form-stack purchase-form" onSubmit={(event) => void submit(event)}>
      <fieldset className="purchase-fieldset" disabled={busy || warehouses.length === 0}>
        <legend>Registrar recepción</legend>
        <p className="muted">Si se corta la conexión, volvé a enviar el mismo comprobante y las mismas cantidades.</p>
        <div className="purchase-fields">
          <label className="field">
            <span>Depósito de destino</span>
            <select name="warehouse" required defaultValue="">
              <option value="">Seleccioná un depósito</option>
              {warehouses.map(({ id, code, name }) => <option key={id} value={id}>{code} · {name}</option>)}
            </select>
          </label>
          <label className="field">
            <span>Comprobante</span>
            <input name="reference" required maxLength={120} />
          </label>
        </div>
        {warehouses.length === 0 && <p className="muted">Creá un depósito en Inventario para registrar la entrega.</p>}
        {pendingLines.map((line) => {
          const material = materialsById.get(line.materialId);
          return (
            <label className="field" key={line.id}>
              <span>Renglón {order.lines.indexOf(line) + 1} · {material?.name ?? 'Material'} ({displayDecimal(pendingQuantity(line))} {material?.unit ?? 'pendientes'})</span>
              <input name={line.id} inputMode="decimal" maxLength={19} aria-label={`Cantidad recibida del renglón ${order.lines.indexOf(line) + 1}, ${material?.name ?? 'material'}`} />
            </label>
          );
        })}
        {error && <p className="feedback feedback--error" role="alert">{error}</p>}
        <div className="action-row">
          <button type="submit">Confirmar recepción</button>
        </div>
      </fieldset>
    </form>
  );
}

export function ApprovalLimitForm({ members, limits, busy, onSave }: {
  members: Member[];
  limits: ApprovalLimit[];
  busy: boolean;
  onSave: (userId: string, maxAmount: string) => Promise<boolean>;
}) {
  const [selected, setSelected] = useState('');
  const [error, setError] = useState('');
  const member = members.find(({ userId }) => userId === selected);
  const currentLimit = limits.find(({ userId }) => userId === member?.userId)?.maxAmount;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!member || busy) return;
    const maxAmount = decimalInput(String(new FormData(event.currentTarget).get('maxAmount') ?? ''), 2, true);
    if (!maxAmount) {
      setError('Ingresá un límite en ARS con hasta dos decimales.');
      return;
    }
    setError('');
    await onSave(member.userId, maxAmount);
  }

  return (
    <form className="form-stack purchase-form" onSubmit={(event) => void submit(event)}>
      <fieldset className="purchase-fieldset" disabled={busy}>
        <legend>Límites de aprobación</legend>
        <p className="muted">Asigná montos en ARS a los miembros con permiso para aprobar órdenes.</p>
        <div className="purchase-fields">
          <label className="field">
            <span>Miembro</span>
            <select value={member?.userId ?? ''} onChange={(event) => { setSelected(event.currentTarget.value); setError(''); }} required>
              <option value="">Seleccioná un miembro</option>
              {members.map(({ userId, displayName, email }) => <option key={userId} value={userId}>{displayName} · {email}</option>)}
            </select>
          </label>
          <label className="field">
            <span>Límite máximo (ARS)</span>
            <input key={`${member?.userId ?? ''}-${currentLimit ?? ''}`} name="maxAmount" inputMode="decimal" maxLength={19} defaultValue={currentLimit} disabled={!member} required />
          </label>
        </div>
        {error && <p className="feedback feedback--error" role="alert">{error}</p>}
        <div className="action-row">
          <button type="submit" disabled={!member}>Guardar límite</button>
        </div>
      </fieldset>
    </form>
  );
}
