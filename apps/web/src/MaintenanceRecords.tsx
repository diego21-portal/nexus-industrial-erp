import { useId } from 'react';
import type { FormEvent, ReactNode } from 'react';
import type { AssetDetail, AssetList, PreventivePlan } from './maintenance-api';
import { day, priorityNames, reference, statusNames } from './work-order-labels';
import { PlanForm } from './MaintenanceForms';
import type { PlanInput } from './maintenance-api';

type Pagination = { page: number; hasMore: boolean };

function Pages({ data, label, disabled, move }: {
  data: Pagination;
  label: string;
  disabled: boolean;
  move: (page: number) => void;
}) {
  if (data.page <= 1 && !data.hasMore) return null;
  return (
    <nav aria-label={label} className="maintenance-pagination">
      <button type="button" className="button-secondary" disabled={disabled || data.page === 1}
        onClick={() => move(data.page - 1)}>Anterior</button>
      <span>Página {data.page}</span>
      <button type="button" className="button-secondary" disabled={disabled || !data.hasMore}
        onClick={() => move(data.page + 1)}>Siguiente</button>
    </nav>
  );
}

export function MaintenanceAssets({ data, search, disabled, filter, open }: {
  data: AssetList;
  search: string;
  disabled: boolean;
  filter: (page: number, search: string) => void;
  open: (id: string) => void;
}) {
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (disabled) return;
    const values = new FormData(event.currentTarget);
    filter(1, String(values.get('search') ?? '').trim());
  }

  return (
    <>
      <form className="maintenance-search" onSubmit={submit}>
        <label className="field">Código, nombre o ubicación
          <input name="search" type="search" defaultValue={search} maxLength={120} disabled={disabled} />
        </label>
        <button type="submit" className="button-secondary" disabled={disabled}>Buscar activos</button>
        {search && <button type="button" className="button-secondary" disabled={disabled} onClick={() => filter(1, '')}>
          Limpiar búsqueda
        </button>}
      </form>
      {data.items.length
        ? <ul className="maintenance-list">
            {data.items.map((asset) => (
              <li key={asset.id}>
                <button type="button" className="maintenance-asset" disabled={disabled} onClick={() => open(asset.id)}>
                  <span className="maintenance-meta">{asset.code}</span>
                  <strong>{asset.name}</strong>
                  <span className="maintenance-meta">{asset.location}</span>
                </button>
              </li>
            ))}
          </ul>
        : <p className="muted">{search ? 'No hay activos que coincidan con la búsqueda.' : 'Todavía no hay activos en esta página.'}</p>}
      <Pages data={data} label="Páginas de activos" disabled={disabled} move={(page) => filter(page, search)} />
    </>
  );
}

function Tag({ state, children }: { state?: 'ready' | 'paused' | 'due'; children: ReactNode }) {
  return <span className="maintenance-tag" data-state={state}>{children}</span>;
}

function PlanCard({ plan, today, canManage, canGenerate, disabled, onToggle, onGenerate }: {
  plan: PreventivePlan;
  today: string;
  canManage: boolean;
  canGenerate: boolean;
  disabled: boolean;
  onToggle: (plan: PreventivePlan) => void;
  onGenerate: (plan: PreventivePlan) => void;
}) {
  const id = useId();
  const due = plan.active && plan.nextDueDate <= today;
  return (
    <article className="maintenance-card" aria-labelledby={id}>
      <header className="maintenance-row">
        <h6 id={id}>{plan.title}</h6>
        <Tag state={plan.active ? 'ready' : 'paused'}>{plan.active ? 'Activo' : 'Pausado'}</Tag>
      </header>
      <p className="maintenance-instructions">{plan.instructions}</p>
      <dl className="maintenance-fields maintenance-facts">
        <div><dt>Intervalo</dt><dd>{plan.intervalDays} {plan.intervalDays === 1 ? 'día' : 'días'}</dd></div>
        <div><dt>Prioridad</dt><dd>{priorityNames[plan.priority]}</dd></div>
        <div><dt>Próximo vencimiento</dt><dd><time dateTime={plan.nextDueDate}>{day(plan.nextDueDate)}</time></dd></div>
      </dl>
      {due && <p><Tag state="due">Vencimiento disponible</Tag></p>}
      {(canManage || (canGenerate && due)) && (
        <div className="action-row">
          {canGenerate && due && <button type="button" disabled={disabled} onClick={() => onGenerate(plan)}>
            Generar orden preventiva
          </button>}
          {canManage && <button type="button" className="button-secondary" disabled={disabled} onClick={() => onToggle(plan)}>
            {plan.active ? 'Pausar plan' : 'Reanudar plan'}
          </button>}
        </div>
      )}
    </article>
  );
}

const closureDate = new Intl.DateTimeFormat('es-AR', {
  dateStyle: 'short', timeStyle: 'short', timeZone: 'UTC',
});

export function MaintenanceAssetDetail({
  data, canManage, canGenerate, editing, disabled, onNewPlan, onCancelPlan, onSavePlan, movePlans, moveHistory,
  onToggle, onGenerate, onOpenOrder,
}: {
  data: AssetDetail;
  canManage: boolean;
  canGenerate: boolean;
  editing: boolean;
  disabled: boolean;
  onNewPlan: () => void;
  onCancelPlan: () => void;
  onSavePlan: (plan: PlanInput) => void;
  movePlans: (page: number) => void;
  moveHistory: (page: number) => void;
  onToggle: (plan: PreventivePlan) => void;
  onGenerate: (plan: PreventivePlan) => void;
  onOpenOrder: (id: string) => void;
}) {
  const plansId = useId();
  const historyId = useId();
  const { asset, plans, history } = data;

  return (
    <article className="maintenance-detail">
      <header>
        <p className="maintenance-meta">{asset.code} · {asset.location}</p>
        <h4>{asset.name}</h4>
      </header>
      <section className="maintenance-section" aria-labelledby={plansId}>
        <div className="maintenance-row">
          <h5 id={plansId}>Planes preventivos</h5>
          {canManage && !editing && <button type="button" disabled={disabled} onClick={onNewPlan}>Nuevo plan preventivo</button>}
        </div>
        {editing && <PlanForm today={data.today} disabled={disabled} onCancel={onCancelPlan} onSave={onSavePlan} />}
        {plans.items.length > 0
          ? <ul className="maintenance-list">{plans.items.map((plan) => (
              <li key={plan.id}><PlanCard plan={plan} today={data.today} canManage={canManage}
                canGenerate={canGenerate} disabled={disabled || editing} onToggle={onToggle} onGenerate={onGenerate} /></li>
            ))}</ul>
          : <p className="muted">No hay planes preventivos en esta página.</p>}
        <Pages data={plans} label="Páginas de planes preventivos" disabled={disabled || editing} move={movePlans} />
      </section>
      {history !== null && (
        <section className="maintenance-section" aria-labelledby={historyId}>
          <h5 id={historyId}>Historial del activo</h5>
          {history.items.length > 0
            ? <ul className="maintenance-list">{history.items.map((item) => (
                <li key={item.orderId} className="maintenance-card">
                  <div className="maintenance-row">
                    <strong>{item.title}</strong>
                    <Tag state={item.status === 'CERRADA' ? 'ready' : undefined}>{statusNames[item.status]}</Tag>
                  </div>
                  <p className="maintenance-meta">
                    OT {reference(item.orderId)} · Vence el <time dateTime={item.dueDate}>{day(item.dueDate)}</time>
                    {item.completedAt && <> · Cerrada el <time dateTime={item.completedAt}>{closureDate.format(new Date(item.completedAt))} UTC</time></>}
                  </p>
                  {item.conformity && <p className="maintenance-instructions"><strong>Conformidad:</strong> {item.conformity}</p>}
                  <div className="action-row">
                    <button type="button" className="button-secondary" disabled={disabled || editing}
                      onClick={() => onOpenOrder(item.orderId)}>Ver OT {reference(item.orderId)}</button>
                  </div>
                </li>
              ))}</ul>
            : <p className="muted">No hay órdenes preventivas visibles en esta página.</p>}
          <Pages data={history} label="Páginas del historial" disabled={disabled || editing} move={moveHistory} />
        </section>
      )}
    </article>
  );
}
