import { BadRequestException, ConflictException } from '@nestjs/common';
import { WorkOrderPriority } from '../generated/prisma/client.js';
import { fields, pageNumber, text } from '../validation/input.js';

export function dayString(date: Date) {
  return date.toISOString().slice(0, 10);
}

export function calendarDay(value: unknown) {
  if (typeof value !== 'string' || !/^[1-9]\d{3}-\d{2}-\d{2}$/.test(value) || value < '1900-01-01') {
    throw new BadRequestException('Ingresá una fecha de calendario válida en formato AAAA-MM-DD.');
  }
  const day = new Date(value + 'T00:00:00.000Z');
  if (Number.isNaN(day.valueOf()) || dayString(day) !== value) {
    throw new BadRequestException('Ingresá una fecha de calendario válida en formato AAAA-MM-DD.');
  }
  return day;
}

export function nextOccurrence(day: Date, intervalDays: number) {
  const next = new Date(day);
  next.setUTCDate(next.getUTCDate() + intervalDays);
  if (next.getUTCFullYear() > 9999) throw new ConflictException({
    code: 'SCHEDULE_LIMIT', message: 'El siguiente vencimiento excede el rango admitido.',
  });
  return next;
}

function onlyQuery(query: Record<string, unknown>, ...keys: string[]) {
  if (Object.keys(query).some((key) => !keys.includes(key))) throw new BadRequestException('Filtro desconocido.');
}

export function assetFilters(query: Record<string, unknown>) {
  onlyQuery(query, 'page', 'search');
  const page = pageNumber(query.page ?? '1');
  const search = query.search === undefined ? undefined : text(query.search, 'search', 120).replace(/[\\%_]/g, '\\$&');
  return { page, search };
}

export function detailPages(query: Record<string, unknown>) {
  onlyQuery(query, 'planPage', 'historyPage');
  return {
    planPage: pageNumber(query.planPage ?? '1'),
    historyPage: pageNumber(query.historyPage ?? '1'),
  };
}

export function assetInput(body: unknown) {
  const { code, name, location } = fields(body, 'code', 'name', 'location');
  return {
    code: text(code, 'code', 64, true), name: text(name, 'name', 120), location: text(location, 'location', 120),
  };
}

export function planInput(body: unknown) {
  const { title, instructions, intervalDays, firstDueDate, priority } = fields(body,
    'title', 'instructions', 'intervalDays', 'firstDueDate', 'priority');
  const urgency = Object.values(WorkOrderPriority).find((candidate) => candidate === priority);
  if (!urgency) throw new BadRequestException('Prioridad inválida.');
  if (typeof intervalDays !== 'number' || !Number.isInteger(intervalDays) || intervalDays < 1 || intervalDays > 3650) {
    throw new BadRequestException('Ingresá una frecuencia entera de 1 a 3650 días.');
  }
  return {
    title: text(title, 'title', 160), instructions: text(instructions, 'instructions', 1000),
    intervalDays, priority: urgency, nextDueDate: calendarDay(firstDueDate),
  };
}

export function activeInput(body: unknown) {
  const { active } = fields(body, 'active');
  if (typeof active !== 'boolean') throw new BadRequestException('El estado activo debe ser booleano.');
  return active;
}
