import { IdentityRequestError, identityErrorMessage } from './api-client.ts';
import type { Action, Status, Priority } from './work-orders-api.ts';

export const statusNames: Record<Status, string> = {
  SOLICITADA: 'Solicitada', EVALUADA: 'Evaluada', APROBADA: 'Aprobada', PLANIFICADA: 'Planificada',
  ASIGNADA: 'Asignada', EN_EJECUCION: 'En ejecución', EN_CONTROL: 'En control',
  CERRADA: 'Cerrada', CANCELADA: 'Cancelada',
};

export const priorityNames: Record<Priority, string> = {
  BAJA: 'Baja', MEDIA: 'Media', ALTA: 'Alta', URGENTE: 'Urgente',
};

export const commands: Record<Action | 'create', string> = {
  create: 'Crear orden', evaluate: 'Evaluar trabajo', approve: 'Aprobar trabajo', plan: 'Guardar plan',
  assign: 'Asignar trabajo', reassign: 'Reasignar trabajo', reserve: 'Reservar materiales', start: 'Iniciar trabajo',
  consume: 'Registrar consumo', release: 'Liberar sobrante', submit: 'Enviar a control',
  return: 'Devolver a ejecución', close: 'Cerrar orden', cancel: 'Cancelar orden', 'attach-document': 'Adjuntar plano',
  schedule: 'Reservar franja', unschedule: 'Liberar franja',
  'add-dependency': 'Agregar dependencia', 'remove-dependency': 'Quitar dependencia',
};

export const outcomes: Record<Action | 'create', string> = {
  create: 'Orden solicitada', evaluate: 'Evaluación registrada', approve: 'Trabajo aprobado', plan: 'Plan guardado',
  assign: 'Trabajo asignado', reassign: 'Responsable cambiado', reserve: 'Materiales reservados',
  start: 'Trabajo iniciado', consume: 'Consumo registrado', release: 'Material liberado',
  submit: 'Resultado enviado a control', return: 'Devuelta a ejecución', close: 'Cierre conforme', cancel: 'Orden cancelada',
  'attach-document': 'Plano adjuntado', schedule: 'Franja reservada', unschedule: 'Franja liberada',
  'add-dependency': 'Dependencia agregada', 'remove-dependency': 'Dependencia quitada',
};

const messages: Record<string, string> = {
  INVALID_INPUT: 'Revisá los datos, las fechas y las cantidades ingresadas.',
  INVALID_STATE: 'La orden ya no admite esa acción. Revisá el estado actual.',
  STALE_VERSION: 'Otra persona modificó la orden. Revisá los cambios antes de continuar.',
  REQUEST_REUSED: 'Esta solicitud ya tiene otro contenido registrado. Verificá el historial.',
  INSUFFICIENT_STOCK: 'No se pudo reservar el conjunto. Revisá los faltantes por depósito.',
  NOTHING_TO_RESERVE: 'Ya están cubiertos todos los materiales del plan.',
  OPEN_RESERVATIONS: 'Devolvé la orden a ejecución para consumir o liberar los sobrantes.',
  EXCESS_QUANTITY: 'La cantidad supera el saldo de esa reserva.',
  MISSING_RESERVATIONS: 'Todavía faltan materiales por reservar.',
  DOCUMENT_NOT_APPROVED: 'Elegí una revisión aprobada de ese plano.',
  DOCUMENT_ALREADY_ATTACHED: 'La orden ya tiene una revisión de ese plano.',
  DOCUMENT_LIMIT: 'La orden admite hasta veinte planos.',
  ACTIVE_OPERATOR: 'El operario asignado conserva su acceso.',
  OPERATOR_UNAVAILABLE: 'El operario ya no tiene permiso. Elegí a otra persona.',
};

export function workError(error: unknown) {
  if (!(error instanceof IdentityRequestError)) return identityErrorMessage(error);
  const message = (error.code && messages[error.code]) || identityErrorMessage(error);
  return error.correlationId ? message + ' Referencia ' + error.correlationId : message;
}

export function amount(value: string) {
  return value.replace(/0+$/, '').replace(/\.$/, '').replace('.', ',');
}

export function withUnit(value: string, unit: string) {
  const label = unit === 'unidad' && value !== '1.000' ? 'unidades' : unit;
  return amount(value) + ' ' + label;
}

export function reference(id: string) {
  return id.slice(0, 8).toUpperCase();
}

export function day(value: string) {
  return value.split('-').reverse().join('/');
}
