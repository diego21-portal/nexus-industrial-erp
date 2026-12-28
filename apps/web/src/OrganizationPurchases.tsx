import { useCallback, useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { hasStatus, identityErrorMessage } from './identity-api';
import type { Member, OrganizationPermission } from './identity-api';
import { ApprovalLimitForm, PurchaseDraftForm, PurchaseReceiptForm, pendingQuantity } from './PurchaseForms';
import { displayDecimal } from './decimal';
import { purchasesApi } from './purchases-api';
import type { DraftInput, OrderStatus, PurchaseDetail, PurchaseOrder, PurchaseSnapshot, ReceiptInput } from './purchases-api';

const statusNames: Record<OrderStatus, string> = {
  BORRADOR: 'Borrador',
  PENDIENTE: 'Pendiente de aprobación',
  APROBADA: 'Aprobada',
  RECHAZADA: 'Rechazada',
  PARCIAL: 'Recibida parcialmente',
  RECIBIDA: 'Recibida',
  CANCELADA: 'Cancelada',
};

type Loading<T> = { kind: 'loading' } | { kind: 'ready'; data: T } | { kind: 'failed'; error: string };
type Feedback = { kind: 'notice' | 'error'; message: string };
type Transition = 'submit' | 'approve' | 'reject' | 'cancel';

function reference(id: string): string {
  return id.slice(0, 8);
}

function money(amount: string): string {
  return `${displayDecimal(amount)} ARS`;
}

function moment(date: string): string {
  return new Date(date).toLocaleString('es-AR', { dateStyle: 'short', timeStyle: 'short' });
}

function OrderRecords({ order, catalog, members, userId }: {
  order: PurchaseDetail;
  catalog: PurchaseSnapshot;
  members: Member[];
  userId: string;
}) {
  const materials = new Map(catalog.materials.map((material) => [material.id, material]));
  const warehouses = new Map(catalog.warehouses.map((warehouse) => [warehouse.id, warehouse]));
  const names = new Map(members.map((member) => [member.userId, member.displayName]));
  const lineById = new Map(order.lines.map((line) => [line.id, line]));
  const actorName = (id: string) => id === userId ? 'Tu cuenta' : names.get(id) ?? `Usuario ${reference(id)}`;
  return (
    <>
      <p className="muted">Creada el <time dateTime={order.createdAt}>{moment(order.createdAt)}</time> · {actorName(order.createdByUserId)}</p>
      {order.lines.length === 0 ? <p className="muted">El borrador todavía está vacío.</p> : (
        <div className="inventory-table" role="region" aria-label="Renglones de la orden" tabIndex={0}>
          <table>
            <thead>
              <tr><th scope="col">Material</th><th scope="col">Pedido</th><th scope="col">Recibido</th><th scope="col">Pendiente</th><th scope="col">Precio unitario</th><th scope="col">Importe</th></tr>
            </thead>
            <tbody>
              {order.lines.map((line) => {
                const material = materials.get(line.materialId);
                return (
                  <tr key={line.id}>
                    <th scope="row">{material?.name ?? 'Material'}</th>
                    <td>{displayDecimal(line.quantity)} {material?.unit}</td>
                    <td>{displayDecimal(line.receivedQuantity)}</td>
                    <td>{displayDecimal(pendingQuantity(line))}</td>
                    <td>{money(line.unitPrice)}</td>
                    <td>{money(line.lineTotal)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <h5>Recepciones</h5>
      {order.receipts.length === 0 ? <p className="muted">Todavía no hay recepciones.</p> : (
        <ul className="purchase-history">
          {order.receipts.map((receipt) => (
            <li key={receipt.id}>
              <strong>{receipt.reference}</strong>
              <span>{warehouses.get(receipt.warehouseId)?.name ?? 'Depósito'} · {actorName(receipt.actorUserId)} · <time dateTime={receipt.createdAt}>{moment(receipt.createdAt)}</time></span>
              <ul>
                {receipt.lines.map((line) => {
                  const material = materials.get(lineById.get(line.orderLineId)?.materialId ?? '');
                  return <li key={line.orderLineId}>{material?.name ?? 'Material'} · {displayDecimal(line.quantity)} {material?.unit}</li>;
                })}
              </ul>
            </li>
          ))}
        </ul>
      )}
      <h5>Historial de estado</h5>
      {order.events.length === 0 ? <p className="muted">Todavía no hay cambios registrados.</p> : (
        <ol className="purchase-history">
          {order.events.map((event) => (
            <li key={event.id}>
              <strong>{event.fromStatus ? `${statusNames[event.fromStatus]} → ` : ''}{statusNames[event.toStatus]}</strong>
              <span>{actorName(event.actorUserId)} · <time dateTime={event.createdAt}>{moment(event.createdAt)}</time></span>
              {event.reason && <span>{event.reason}</span>}
            </li>
          ))}
        </ol>
      )}
    </>
  );
}

function OrderActions({ order, userId, permissions, busy, onEdit, onTransition }: {
  order: PurchaseDetail;
  userId: string;
  permissions: OrganizationPermission[];
  busy: boolean;
  onEdit: () => void;
  onTransition: (action: Transition, reason?: string) => Promise<boolean>;
}) {
  const [reasonAction, setReasonAction] = useState<'reject' | 'cancel'>();
  const [reason, setReason] = useState('');
  const ownDraft = order.status === 'BORRADOR' && order.createdByUserId === userId;
  const managing = permissions.includes('PURCHASES_MANAGE');
  const supervising = permissions.includes('PURCHASES_APPROVE');
  const pending = order.status === 'PENDIENTE';
  const decides = supervising && pending && order.createdByUserId !== userId;
  const cancels = (managing && ownDraft) || (supervising && (pending || order.status === 'APROBADA'));
  const showReason = reasonAction === 'reject' ? decides : reasonAction === 'cancel' && cancels;

  function toggle(action: 'reject' | 'cancel') {
    setReason('');
    setReasonAction(reasonAction === action ? undefined : action);
  }

  async function changeWithReason(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !reasonAction || !reason.trim()) return;
    if (await onTransition(reasonAction, reason.trim())) {
      setReason('');
      setReasonAction(undefined);
    }
  }

  return (
    <>
      <div className="action-row">
        {managing && ownDraft && <button type="button" className="button-secondary" onClick={onEdit} disabled={busy}>Editar borrador</button>}
        {managing && order.status === 'BORRADOR' && order.lines.length > 0 && <button type="button" onClick={() => void onTransition('submit')} disabled={busy}>Enviar a aprobación</button>}
        {decides && <button type="button" onClick={() => void onTransition('approve')} disabled={busy}>Aprobar orden</button>}
        {decides && <button type="button" className="button-secondary" aria-expanded={reasonAction === 'reject'} onClick={() => toggle('reject')} disabled={busy}>Rechazar orden</button>}
        {cancels && <button type="button" className="button-secondary" aria-expanded={reasonAction === 'cancel'} onClick={() => toggle('cancel')} disabled={busy}>Cancelar orden</button>}
      </div>
      {showReason && (
        <form className="form-stack purchase-form" onSubmit={(event) => void changeWithReason(event)}>
          <label className="field">
            <span>{reasonAction === 'reject' ? 'Motivo del rechazo' : 'Motivo de la cancelación'}</span>
            <textarea required maxLength={500} value={reason} onChange={(event) => setReason(event.currentTarget.value)} disabled={busy} />
          </label>
          <div className="action-row">
            <button type="submit" className="button-danger" disabled={busy || !reason.trim()}>Confirmar {reasonAction === 'reject' ? 'rechazo' : 'cancelación'}</button>
            <button type="button" className="button-secondary" onClick={() => setReasonAction(undefined)} disabled={busy}>Volver</button>
          </div>
        </form>
      )}
    </>
  );
}

export function OrganizationPurchases({
  organizationId, userId, csrfToken, permissions, owner, members, busy, startAction, finishAction, onSessionExpired, onReceived,
}: {
  organizationId: string;
  userId: string;
  csrfToken: string;
  permissions: OrganizationPermission[];
  owner: boolean;
  members: Member[];
  busy: boolean;
  startAction: () => boolean;
  finishAction: () => void;
  onSessionExpired: () => void;
  onReceived: () => void;
}) {
  const [scope, setScope] = useState<Loading<PurchaseSnapshot>>({ kind: 'loading' });
  const [detail, setDetail] = useState<Loading<PurchaseDetail>>();
  const [selectedId, setSelectedId] = useState<string>();
  const [editor, setEditor] = useState<'new' | 'edit'>();
  const [feedback, setFeedback] = useState<Feedback>();
  const lifetime = useRef<AbortController | null>(null);
  const detailRequest = useRef<AbortController | null>(null);
  const detailHeading = useRef<HTMLHeadingElement>(null);
  const receiptAttempts = useRef(new Map<string, { data: string; requestId: string }>());

  const loadOverview = useCallback(async (signal: AbortSignal) => {
    try {
      const data = await purchasesApi.getSnapshot(organizationId, owner, signal);
      if (!signal.aborted) setScope({ kind: 'ready', data });
    } catch (error) {
      if (signal.aborted) return;
      if (hasStatus(error, 401)) onSessionExpired();
      else {
        setScope({ kind: 'failed', error: identityErrorMessage(error) });
        setDetail(undefined);
        setSelectedId(undefined);
        setEditor(undefined);
      }
    }
  }, [organizationId, owner, onSessionExpired]);

  useEffect(() => {
    const controller = new AbortController();
    lifetime.current = controller;
    void loadOverview(controller.signal);
    return () => {
      controller.abort();
      detailRequest.current?.abort();
      lifetime.current = null;
    };
  }, [loadOverview]);

  async function showOrder(orderId: string, keepDetail = false) {
    const signal = lifetime.current?.signal;
    if (!signal || signal.aborted) return;
    detailRequest.current?.abort();
    const request = new AbortController();
    detailRequest.current = request;
    const scopeSignal = AbortSignal.any([signal, request.signal]);
    setSelectedId(orderId);
    if (!keepDetail) {
      setDetail({ kind: 'loading' });
      setEditor(undefined);
    }
    try {
      const order = await purchasesApi.getOrder(organizationId, orderId, scopeSignal);
      if (scopeSignal.aborted) return;
      setDetail({ kind: 'ready', data: order });
      updateOrder(order);
      if (!keepDetail) requestAnimationFrame(() => { if (!scopeSignal.aborted) detailHeading.current?.focus(); });
    } catch (error) {
      if (scopeSignal.aborted) return;
      if (hasStatus(error, 401)) onSessionExpired();
      else {
        setDetail({ kind: 'failed', error: identityErrorMessage(error) });
        if (hasStatus(error, 403) || hasStatus(error, 404)) await loadOverview(signal);
      }
    }
  }

  function updateScope(update: (data: PurchaseSnapshot) => PurchaseSnapshot) {
    setScope((current) => current.kind === 'ready' ? { kind: 'ready', data: update(current.data) } : current);
  }

  function updateOrder(order: PurchaseOrder) {
    updateScope((data) => ({
      ...data,
      orders: data.orders.some(({ id }) => id === order.id)
        ? data.orders.map((entry) => entry.id === order.id ? order : entry)
        : [order, ...data.orders],
    }));
  }

  async function mutate<T>(
    request: (signal: AbortSignal) => Promise<T>,
    apply: (result: T) => void | Promise<void>,
    notice: string,
    deniedMessage?: string,
    conflicts?: string,
  ): Promise<boolean> {
    const signal = lifetime.current?.signal;
    if (!signal || signal.aborted || !startAction()) return false;
    setFeedback(undefined);
    try {
      const result = await request(signal);
      if (signal.aborted) return false;
      await apply(result);
      if (signal.aborted) return false;
      setFeedback({ kind: 'notice', message: notice });
      return true;
    } catch (error) {
      if (signal.aborted) return false;
      if (hasStatus(error, 401)) onSessionExpired();
      else {
        if (hasStatus(error, 403) || hasStatus(error, 404)) await loadOverview(signal);
        if (!signal.aborted) setFeedback({
          kind: 'error',
          message: (hasStatus(error, 403) ? deniedMessage : hasStatus(error, 409) ? conflicts : undefined) ?? identityErrorMessage(error),
        });
      }
      return false;
    } finally {
      finishAction();
    }
  }

  async function addSupplier(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = event.currentTarget;
    const values = new FormData(form);
    const code = String(values.get('code') ?? '').trim();
    const name = String(values.get('name') ?? '').trim();
    if (!code || !name) return setFeedback({ kind: 'error', message: 'Ingresá un código y un nombre para el proveedor.' });
    if (await mutate(
      (signal) => purchasesApi.createSupplier(organizationId, { code, name }, csrfToken, signal),
      (supplier) => updateScope((data) => ({ ...data, suppliers: [...data.suppliers, supplier] })),
      'Proveedor registrado.',
      undefined,
      'Ya existe un proveedor con ese código en la organización.',
    )) form.reset();
  }

  function saveDraft(input: DraftInput) {
    const orderId = editor === 'edit' ? selectedId : undefined;
    return mutate(
      (signal) => purchasesApi.saveDraft(organizationId, orderId, input, csrfToken, signal),
      async (order) => {
        updateOrder(order);
        setEditor(undefined);
        await showOrder(order.id, orderId !== undefined);
      },
      'Borrador guardado.',
    );
  }

  function transition(order: PurchaseOrder, action: Transition, reason?: string) {
    return mutate(
      (signal) => purchasesApi.transition(organizationId, order.id, action, reason, csrfToken, signal),
      async (updated) => {
        updateOrder(updated);
        await showOrder(updated.id, true);
      },
      'Estado de la orden actualizado.',
      action === 'approve' || action === 'reject' ? 'La decisión requiere permiso, otra persona como creadora y un límite de aprobación suficiente.' : undefined,
    );
  }

  function receive(order: PurchaseOrder, input: Omit<ReceiptInput, 'requestId'>) {
    const data = JSON.stringify(input);
    const previous = receiptAttempts.current.get(order.id);
    const attempt = previous?.data === data ? previous : { data, requestId: crypto.randomUUID() };
    receiptAttempts.current.set(order.id, attempt);
    return mutate(
      (signal) => purchasesApi.receive(organizationId, order.id, { ...input, requestId: attempt.requestId }, csrfToken, signal),
      async () => {
        receiptAttempts.current.delete(order.id);
        onReceived();
        await showOrder(order.id, true);
      },
      'Recepción registrada en el inventario.',
      undefined,
      'La recepción entra en conflicto con el saldo pendiente o el comprobante enviado. Actualizá la orden antes de cambiar los datos.',
    );
  }

  function saveLimit(id: string, maxAmount: string) {
    return mutate(
      (signal) => purchasesApi.setApprovalLimit(organizationId, id, maxAmount, csrfToken, signal),
      (limit) => updateScope((data) => ({ ...data, limits: [...data.limits.filter(({ userId }) => userId !== id), limit] })),
      'Límite de aprobación guardado.',
    );
  }

  function refresh() {
    const signal = lifetime.current?.signal;
    if (!signal || signal.aborted || busy) return;
    setFeedback(undefined);
    setScope({ kind: 'loading' });
    void loadOverview(signal);
    if (selectedId) void showOrder(selectedId, true);
  }

  const canManage = permissions.includes('PURCHASES_MANAGE');
  const order = detail?.kind === 'ready' ? detail.data : undefined;
  return (
    <section className="access-panel purchases-panel" aria-labelledby="purchases-title" aria-busy={busy || scope.kind === 'loading'}>
      <div className="inventory-header">
        <h3 id="purchases-title" tabIndex={-1}>Compras</h3>
        <button type="button" className="button-secondary" disabled={busy || scope.kind === 'loading'} onClick={refresh}>Actualizar compras</button>
      </div>
      {scope.kind === 'loading' && <p className="muted" role="status">Cargando compras…</p>}
      {scope.kind === 'failed' && <p className="feedback feedback--error" role="alert">{scope.error}</p>}
      {feedback && <p className={`feedback feedback--${feedback.kind}`} role={feedback.kind === 'error' ? 'alert' : 'status'}>{feedback.message}</p>}
      {scope.kind === 'ready' && (
        <>
          <section aria-labelledby="purchase-suppliers-title">
            <h4 id="purchase-suppliers-title">Proveedores</h4>
            {canManage && (
              <form className="form-inline" onSubmit={(event) => void addSupplier(event)}>
                <label className="field"><span>Código del proveedor</span><input name="code" required maxLength={64} disabled={busy} /></label>
                <label className="field"><span>Nombre del proveedor</span><input name="name" required maxLength={120} disabled={busy} /></label>
                <button type="submit" disabled={busy}>Agregar proveedor</button>
              </form>
            )}
            {scope.data.suppliers.length === 0 ? <p className="muted">Todavía no hay proveedores.</p> : (
              <ul className="inventory-catalog">
                {scope.data.suppliers.map(({ id, code, name }) => <li key={id}><strong>{code}</strong> <span>{name}</span></li>)}
              </ul>
            )}
          </section>
          {owner && <ApprovalLimitForm members={members} limits={scope.data.limits} busy={busy} onSave={saveLimit} />}
          <section className="purchase-orders" aria-labelledby="purchase-orders-title">
            <div className="inventory-header">
              <h4 id="purchase-orders-title">Órdenes de compra</h4>
              {canManage && editor !== 'new' && (
                <button type="button" disabled={busy || scope.data.suppliers.length === 0} onClick={() => setEditor('new')}>Nueva orden</button>
              )}
            </div>
            {canManage && scope.data.suppliers.length === 0 && <p className="muted">Registrá un proveedor para crear la primera orden.</p>}
            {editor === 'new' && (
              <PurchaseDraftForm
                materials={scope.data.materials}
                suppliers={scope.data.suppliers}
                busy={busy}
                onSave={saveDraft}
                onCancel={() => setEditor(undefined)}
              />
            )}
            {scope.data.orders.length === 0 ? <p className="muted">Todavía no hay órdenes.</p> : (
              <ul className="purchase-history purchase-order-list">
                {scope.data.orders.map((entry) => (
                  <li key={entry.id}>
                    <div>
                      <strong>{scope.data.suppliers.find(({ id }) => id === entry.supplierId)?.name ?? 'Proveedor'}</strong>
                      <span>OC {reference(entry.id)} · {statusNames[entry.status]} · {money(entry.total)}</span>
                    </div>
                    <button
                      type="button"
                      className="button-secondary"
                      aria-label={`Ver orden ${reference(entry.id)}`}
                      aria-current={selectedId === entry.id ? 'true' : undefined}
                      disabled={busy}
                      onClick={() => { setFeedback(undefined); void showOrder(entry.id); }}
                    >Ver orden</button>
                  </li>
                ))}
              </ul>
            )}
            {detail?.kind === 'loading' && <p className="muted" role="status">Cargando orden…</p>}
            {detail?.kind === 'failed' && <p className="feedback feedback--error" role="alert">{detail.error}</p>}
            {order && (
              <section className="purchase-detail" aria-labelledby="purchase-detail-title">
                <h4 ref={detailHeading} tabIndex={-1} id="purchase-detail-title">Orden {reference(order.id)}</h4>
                <p><strong>{statusNames[order.status]}</strong> · {money(order.total)}</p>
                <OrderRecords order={order} catalog={scope.data} members={members} userId={userId} />
                {editor === 'edit' && order.status === 'BORRADOR' && order.createdByUserId === userId && canManage ? (
                  <PurchaseDraftForm
                    key={order.id}
                    order={order}
                    materials={scope.data.materials}
                    suppliers={scope.data.suppliers}
                    busy={busy}
                    onSave={saveDraft}
                    onCancel={() => setEditor(undefined)}
                  />
                ) : (
                  <OrderActions key={order.id} order={order} userId={userId} permissions={permissions} busy={busy} onEdit={() => setEditor('edit')} onTransition={(action, reason) => transition(order, action, reason)} />
                )}
                {permissions.includes('PURCHASES_RECEIVE') && (order.status === 'APROBADA' || order.status === 'PARCIAL') && (
                  <PurchaseReceiptForm key={order.id} order={order} warehouses={scope.data.warehouses} materials={scope.data.materials} busy={busy} onSave={(input) => receive(order, input)} />
                )}
              </section>
            )}
          </section>
        </>
      )}
    </section>
  );
}
