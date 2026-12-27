import { BadRequestException } from '@nestjs/common';
import { pageNumber, text, uuid } from '../validation/input.js';

const dayMilliseconds = 86_400_000;
const utcInstant = /^[1-9]\d{3}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/;

export function instant(value: unknown, field: string) {
  const invalid = () => new BadRequestException('El campo ' + field + ' debe ser un instante ISO 8601 en UTC terminado en Z.');
  if (typeof value !== 'string' || !utcInstant.test(value)) throw invalid();
  const timestamp = new Date(value);
  const normalized = value.includes('.') ? value : value.slice(0, -1) + '.000Z';
  if (Number.isNaN(timestamp.getTime()) || timestamp.toISOString() !== normalized) throw invalid();
  return normalized;
}

function timeWindow(start: unknown, end: unknown, maxDays: number, startField: string, endField: string) {
  const begin = instant(start, startField);
  const finish = instant(end, endField);
  const duration = Date.parse(finish) - Date.parse(begin);
  if (duration <= 0 || duration > maxDays * dayMilliseconds) {
    throw new BadRequestException(`La franja debe terminar después del inicio y durar hasta ${maxDays} días.`);
  }
  return [begin, finish] as const;
}

export function scheduleInput(input: Record<string, unknown>) {
  const assetId = uuid(input.assetId, 'assetId');
  const [startsAt, endsAt] = timeWindow(input.startsAt, input.endsAt, 7, 'startsAt', 'endsAt');
  return { assetId, startsAt, endsAt };
}

function queryKeys(query: Record<string, unknown>, allowed: readonly string[]) {
  if (Object.keys(query).some((key) => !allowed.includes(key))) throw new BadRequestException('Filtro desconocido.');
}

export function searchPage(query: Record<string, unknown>) {
  queryKeys(query, ['page', 'search']);
  const search = query.search === undefined ? undefined : text(query.search, 'search', 160);
  return {
    page: pageNumber(query.page ?? '1'),
    contains: search === undefined ? undefined : { contains: search.replace(/[\\%_]/g, '\\$&'), mode: 'insensitive' as const },
  };
}

export function agendaPage(query: Record<string, unknown>) {
  queryKeys(query, ['from', 'to', 'assetId', 'page']);
  const [from, to] = timeWindow(query.from, query.to, 31, 'from', 'to');
  return {
    page: pageNumber(query.page ?? '1'),
    from: new Date(from), to: new Date(to),
    assetId: query.assetId === undefined ? undefined : uuid(query.assetId, 'assetId'),
  };
}
