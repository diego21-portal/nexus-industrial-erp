import { ConflictException, ForbiddenException } from '@nestjs/common';
import type { OrganizationPermission, WorkOrderStatus } from '../generated/prisma/client.js';
import { actions, isProductionAction, type Action } from './work-order-input.js';

type Grants = readonly OrganizationPermission[];
type State = WorkOrderStatus;
type Route = Partial<Record<State, State>>;

const productionStates: Route = { PLANIFICADA: 'PLANIFICADA', ASIGNADA: 'ASIGNADA' };
const routes: Record<Action, Route> = {
  schedule: productionStates, unschedule: productionStates,
  'add-dependency': productionStates, 'remove-dependency': productionStates,
  evaluate: { SOLICITADA: 'EVALUADA' },
  approve: { EVALUADA: 'APROBADA' },
  plan: { APROBADA: 'PLANIFICADA' },
  assign: { PLANIFICADA: 'ASIGNADA' },
  reassign: { ASIGNADA: 'ASIGNADA', EN_EJECUCION: 'EN_EJECUCION' },
  reserve: { ASIGNADA: 'ASIGNADA' },
  release: { ASIGNADA: 'ASIGNADA', EN_EJECUCION: 'EN_EJECUCION' },
  start: { ASIGNADA: 'EN_EJECUCION' },
  consume: { EN_EJECUCION: 'EN_EJECUCION' },
  submit: { EN_EJECUCION: 'EN_CONTROL' },
  return: { EN_CONTROL: 'EN_EJECUCION' },
  close: { EN_CONTROL: 'CERRADA' },
  'attach-document': {
    SOLICITADA: 'SOLICITADA', EVALUADA: 'EVALUADA', APROBADA: 'APROBADA',
    PLANIFICADA: 'PLANIFICADA', ASIGNADA: 'ASIGNADA',
  },
  cancel: {
    SOLICITADA: 'CANCELADA', EVALUADA: 'CANCELADA', APROBADA: 'CANCELADA',
    PLANIFICADA: 'CANCELADA', ASIGNADA: 'CANCELADA',
  },
};

export function conflict(code: string, message: string): never {
  throw new ConflictException({ code, message });
}

export function nextStatus(status: State, action: Action): State {
  return routes[action][status] ?? conflict('INVALID_STATE', 'La orden no admite esa acción en su estado actual.');
}

export function visibleOrders(permissions: Grants, userId: string) {
  if (permissions.includes('WORK_ORDERS_READ')) return {};
  if (permissions.includes('WORK_ORDERS_EXECUTE')) return { assigneeId: userId };
  throw new ForbiddenException();
}

export function canAttachDocuments(permissions: Grants) {
  return permissions.includes('WORK_ORDERS_PLAN') && permissions.includes('DOCUMENTS_READ');
}

export function canAct(
  permissions: Grants, userId: string, action: Action | 'create', source: State | null, assigneeId: string | null,
) {
  switch (action) {
    case 'create':
    case 'evaluate':
    case 'plan':
    case 'assign':
    case 'reserve':
      return permissions.includes('WORK_ORDERS_PLAN');
    case 'schedule':
    case 'unschedule':
    case 'add-dependency':
    case 'remove-dependency':
      return permissions.includes('WORK_ORDERS_PLAN') && permissions.includes('PRODUCTION_MANAGE');
    case 'attach-document':
      return canAttachDocuments(permissions);
    case 'release':
      if (source === 'ASIGNADA') return permissions.includes('WORK_ORDERS_PLAN');
      // fall through
    case 'start':
    case 'consume':
    case 'submit':
      return permissions.includes('WORK_ORDERS_EXECUTE') && assigneeId === userId;
    case 'approve':
    case 'reassign':
    case 'return':
    case 'close':
    case 'cancel':
      return permissions.includes('WORK_ORDERS_SUPERVISE');
  }
}

export function allowedActions(
  permissions: Grants, userId: string, order: { status: State; assigneeId: string | null },
  readiness: { hasOpen: boolean; complete: boolean; assigneeActive: boolean },
) {
  return actions.filter((action) => {
    // Edits to the calendar are offered in the production workspace.
    if (isProductionAction(action)) return false;
    if (!routes[action][order.status] || !canAct(permissions, userId, action, order.status, order.assigneeId)) return false;
    switch (action) {
      case 'reserve': return !readiness.complete;
      case 'start': return readiness.complete;
      case 'close': return !readiness.hasOpen;
      case 'consume':
      case 'release': return readiness.hasOpen;
      case 'reassign': return !readiness.assigneeActive;
      default: return true;
    }
  });
}
