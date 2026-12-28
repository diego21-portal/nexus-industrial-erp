import { BadRequestException } from '@nestjs/common';
import { pageNumber } from '../validation/input.js';

function queryKeys(query: Record<string, unknown>, allowed: readonly string[]) {
  if (Object.keys(query).some((key) => !allowed.includes(key))) throw new BadRequestException('Filtro desconocido.');
}

function utcDate(value: unknown, field: string) {
  const invalid = () => new BadRequestException('El campo ' + field + ' debe ser una fecha UTC en formato AAAA-MM-DD.');
  if (typeof value !== 'string' || !/^[1-9]\d{3}-\d{2}-\d{2}$/.test(value)) throw invalid();
  const date = new Date(value + 'T00:00:00.000Z');
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value) throw invalid();
  return date;
}

export function inboxPage(query: Record<string, unknown>) {
  queryKeys(query, ['page']);
  return pageNumber(query.page ?? '1');
}

export function metricsPeriod(query: Record<string, unknown>) {
  queryKeys(query, ['from', 'to', 'page', 'consumptionPage']);
  const from = utcDate(query.from, 'from');
  const to = utcDate(query.to, 'to');
  const duration = to.getTime() - from.getTime();
  if (duration <= 0 || duration > 90 * 86_400_000) {
    throw new BadRequestException('Elegí un período de uno a 90 días.');
  }
  return {
    from, to, page: pageNumber(query.page ?? '1'), consumptionPage: pageNumber(query.consumptionPage ?? '1'),
  };
}
