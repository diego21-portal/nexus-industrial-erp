import { useCallback, useEffect, useRef, useState } from 'react';
import { hasStatus, IdentityRequestError, identityErrorMessage } from './api-client';
import type { OrganizationPermission } from './identity-api';
import { maintenanceApi } from './maintenance-api';
import type { AssetDetail, AssetInput, AssetList, PlanInput, PreventivePlan } from './maintenance-api';
import { AssetForm } from './MaintenanceForms';
import { MaintenanceAssetDetail, MaintenanceAssets } from './MaintenanceRecords';
import './maintenance.css';

type ListTarget = { kind: 'list'; page: number; search: string };
type DetailTarget = { kind: 'detail'; id: string; planPage: number; historyPage: number };
type Target = ListTarget | DetailTarget;
type View =
  | { kind: 'loading' }
  | { kind: 'failed'; message: string }
  | { kind: 'list'; data: AssetList; target: ListTarget }
  | { kind: 'detail'; data: AssetDetail; target: DetailTarget };

type Generation = { kind: 'generate'; planId: string; dueDate: string };
type Operation =
  | { kind: 'asset'; input: AssetInput }
  | { kind: 'plan'; assetId: string; input: PlanInput }
  | { kind: 'status'; planId: string; active: boolean }
  | Generation;

type Notice = { kind: 'error' | 'notice'; message: string };
type MaintenanceProps = {
  organizationId: string;
  permissions: OrganizationPermission[];
  csrfToken: string;
  revision: number;
  busy: boolean;
  startAction: () => boolean;
  finishAction: () => void;
  onSessionExpired: () => void;
  onAccessChange: () => void;
  onOpenOrder: (id: string) => void;
};

const initial: ListTarget = { kind: 'list', page: 1, search: '' };
const detailTarget = (id: string): DetailTarget => ({ kind: 'detail', id, planPage: 1, historyPage: 1 });

function maintenanceError(error: unknown) {
  if (!(error instanceof IdentityRequestError)) return identityErrorMessage(error);
  const messages: Record<string, string> = {
    ASSET_CODE_EXISTS: 'Ya existe un activo con ese código. Ingresá un código distinto.',
    PLAN_PAUSED: 'El plan está pausado. Reanudalo antes de generar una orden.',
    NOT_DUE: 'El vencimiento todavía no está disponible. Revisá el próximo vencimiento.',
    STALE_DUE_DATE: 'El vencimiento cambió. Revisá la fecha del plan antes de continuar.',
    SCHEDULE_LIMIT: 'El próximo vencimiento supera el rango admitido.',
  };
  const message = (error.code && messages[error.code]) || identityErrorMessage(error);
  return error.correlationId ? message + ' Referencia ' + error.correlationId : message;
}

function isUnconfirmed(error: unknown) {
  return error instanceof IdentityRequestError
    && (typeof error.status !== 'number' || error.status >= 500 || error.status === 429);
}

async function apply(
  organizationId: string, operation: Operation, target: Target, token: string, signal: AbortSignal,
): Promise<{ next: Target; message: string }> {
  switch (operation.kind) {
    case 'asset': {
      const asset = await maintenanceApi.createAsset(organizationId, operation.input, token, signal);
      return { next: detailTarget(asset.id), message: 'Activo registrado.' };
    }
    case 'plan': {
      await maintenanceApi.createPlan(organizationId, operation.assetId, operation.input, token, signal);
      return { next: detailTarget(operation.assetId), message: 'Plan preventivo creado.' };
    }
    case 'status': {
      await maintenanceApi.setActive(organizationId, operation.planId, operation.active, token, signal);
      return { next: target, message: operation.active ? 'Plan reanudado.' : 'Plan pausado.' };
    }
    case 'generate': {
      const { generated } = await maintenanceApi.generate(organizationId, operation.planId, operation.dueDate, token, signal);
      const next = target.kind === 'detail' ? { ...target, historyPage: 1 } : target;
      return { next, message: generated ? 'Orden preventiva generada.' : 'La orden preventiva ya estaba registrada.' };
    }
  }
}

export function OrganizationMaintenance({
  organizationId, permissions, csrfToken, revision, busy, startAction, finishAction,
  onSessionExpired, onAccessChange, onOpenOrder,
}: MaintenanceProps) {
  const [view, setView] = useState<View>({ kind: 'loading' });
  const [editor, setEditor] = useState<'asset' | 'plan'>();
  const [notice, setNotice] = useState<Notice>();
  const [uncertain, setUncertain] = useState<Generation>();
  const heading = useRef<HTMLHeadingElement>(null);
  const request = useRef<AbortController | null>(null);
  const selection = useRef<Target>(initial);
  const listSelection = useRef<ListTarget>(initial);
  const loadedRevision = useRef(revision);

  const canManage = permissions.includes('MAINTENANCE_MANAGE');
  const canGenerate = canManage && permissions.includes('WORK_ORDERS_PLAN');
  const disabled = busy || Boolean(uncertain) || view.kind === 'loading';

  const load = useCallback(async (target: Target, focus = true) => {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    const { signal } = controller;
    selection.current = target;
    if (target.kind === 'list') listSelection.current = target;
    setView({ kind: 'loading' });
    if (focus) heading.current?.focus();
    try {
      if (target.kind === 'detail') {
        const data = await maintenanceApi.detail(organizationId, target.id, target, signal);
        if (!signal.aborted) setView({ kind: 'detail', data, target });
      } else {
        const data = await maintenanceApi.list(organizationId, target, signal);
        if (!signal.aborted) setView({ kind: 'list', data, target });
      }
    } catch (error) {
      if (signal.aborted) return;
      if (hasStatus(error, 401)) return onSessionExpired();
      setView({ kind: 'failed', message: maintenanceError(error) });
      if (hasStatus(error, 403) || hasStatus(error, 404)) onAccessChange();
    }
  }, [organizationId, onSessionExpired, onAccessChange]);

  useEffect(() => {
    void load(initial, false);
    return () => request.current?.abort();
  }, [load]);

  useEffect(() => {
    if (loadedRevision.current === revision || disabled || editor || view.kind === 'failed') return;
    loadedRevision.current = revision;
    if (view.kind === 'detail') void load(view.target, false);
  }, [disabled, editor, load, revision, view]);

  async function submit(operation: Operation) {
    const signal = request.current?.signal;
    if (!signal || signal.aborted || !startAction()) return;
    const target = selection.current;
    setNotice(undefined);
    try {
      const updated = await apply(organizationId, operation, target, csrfToken, signal);
      if (signal.aborted) return;
      setUncertain(undefined);
      setEditor(undefined);
      setNotice({ kind: 'notice', message: updated.message });
      await load(updated.next);
    } catch (error) {
      if (signal.aborted) return;
      if (hasStatus(error, 401)) return onSessionExpired();
      if (operation.kind === 'generate' && isUnconfirmed(error)) {
        setUncertain(operation);
        setNotice({ kind: 'error', message: 'No se pudo confirmar la generación. Reintentá con el mismo vencimiento. ' + maintenanceError(error) });
        heading.current?.focus();
        return;
      }
      setUncertain(undefined);
      setNotice({ kind: 'error', message: maintenanceError(error) });
      if (hasStatus(error, 403) || hasStatus(error, 404)) {
        setEditor(undefined);
        setView({ kind: 'failed', message: maintenanceError(error) });
        setNotice(undefined);
        onAccessChange();
        return;
      }
      if (isUnconfirmed(error)) {
        // Create commands are not idempotent. Consult the new snapshot before sending another.
        setEditor(undefined);
        setNotice({ kind: 'error', message: 'No se pudo confirmar el cambio. Revisá los datos actualizados antes de repetirlo. ' + maintenanceError(error) });
        await load(target);
      } else if (hasStatus(error, 409) && (operation.kind === 'generate' || operation.kind === 'status')) {
        await load(target);
      } else heading.current?.focus();
    } finally {
      finishAction();
    }
  }

  function navigate(target: Target, feedback?: Notice) {
    setEditor(undefined);
    setUncertain(undefined);
    setNotice(feedback);
    void load(target);
  }

  function edit(kind: 'asset' | 'plan' | undefined) {
    setEditor(kind);
    setNotice(undefined);
    if (!kind) heading.current?.focus();
  }

  function generate(plan: PreventivePlan) {
    if (disabled || !canGenerate) return;
    void submit({ kind: 'generate', planId: plan.id, dueDate: plan.nextDueDate });
  }

  return (
    <section className="access-panel maintenance-panel" aria-labelledby="maintenance-title"
      aria-busy={busy || view.kind === 'loading'}>
      <header className="maintenance-row">
        <h3 id="maintenance-title" ref={heading} tabIndex={-1}>Mantenimiento</h3>
        <div className="action-row">
          {selection.current.kind === 'detail' && (
            <button type="button" className="button-secondary" disabled={disabled || Boolean(editor)}
              onClick={() => navigate(listSelection.current)}>Volver a activos</button>
          )}
          <button type="button" className="button-secondary" disabled={disabled || Boolean(editor)}
            onClick={() => navigate(selection.current)}>Actualizar mantenimiento</button>
          {view.kind === 'list' && canManage && !editor && (
            <button type="button" disabled={disabled} onClick={() => edit('asset')}>Registrar activo</button>
          )}
        </div>
      </header>
      {notice && <p role={notice.kind === 'error' ? 'alert' : 'status'} className={'feedback feedback--' + notice.kind}>{notice.message}</p>}
      {uncertain && (
        <div className="action-row">
          <button type="button" disabled={busy} onClick={() => void submit(uncertain)}>Reintentar generación</button>
          <button type="button" className="button-secondary" disabled={busy}
            onClick={() => navigate(selection.current, { kind: 'notice', message: 'Revisá el historial y el próximo vencimiento.' })}>
            Consultar estado
          </button>
        </div>
      )}
      {view.kind === 'loading' && <p role="status" className="muted">Consultando mantenimiento…</p>}
      {view.kind === 'failed' && <p role="alert" className="feedback feedback--error">{view.message}</p>}
      {view.kind === 'list' && (
        <>
          {editor === 'asset' && <AssetForm disabled={disabled} onCancel={() => edit(undefined)}
            onSave={(input) => void submit({ kind: 'asset', input })} />}
          <MaintenanceAssets data={view.data} search={view.target.search} disabled={disabled || Boolean(editor)}
            filter={(page, search) => navigate({ kind: 'list', page, search })}
            open={(id) => navigate(detailTarget(id))} />
        </>
      )}
      {view.kind === 'detail' && (
        <MaintenanceAssetDetail data={view.data} canManage={canManage} canGenerate={canGenerate}
          disabled={disabled} editing={editor === 'plan'} onNewPlan={() => edit('plan')}
          onCancelPlan={() => edit(undefined)} onSavePlan={(input) => void submit({ kind: 'plan', input, assetId: view.target.id })}
          movePlans={(planPage) => navigate({ ...view.target, planPage })}
          moveHistory={(historyPage) => navigate({ ...view.target, historyPage })}
          onToggle={(plan) => void submit({ kind: 'status', planId: plan.id, active: !plan.active })}
          onGenerate={generate} onOpenOrder={onOpenOrder} />
      )}
    </section>
  );
}
