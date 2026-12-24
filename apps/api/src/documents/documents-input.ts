import { BadRequestException } from '@nestjs/common';
import { fields, pageNumber, text, uuid } from '../validation/input.js';

export function documentInput(body: unknown) {
  const { code, name } = fields(body, 'code', 'name');
  return { code: text(code, 'code', 64, true), name: text(name, 'name', 120) };
}

export function documentPage(query: Record<string, unknown>, allowSearch = false) {
  const allowed = allowSearch ? ['page', 'search'] : ['page'];
  if (Object.keys(query).some((key) => !allowed.includes(key))) throw new BadRequestException('Filtro desconocido.');
  const page = pageNumber(query.page ?? '1');
  const search = query.search === undefined ? undefined : text(query.search, 'search', 120).replace(/[\\%_]/g, '\\$&');
  return { page, search };
}

export function uploadKey(query: unknown) {
  return uuid(fields(query, 'requestId').requestId, 'requestId');
}

export function emptyApproval(body: unknown) {
  // Browsers and scripts can send an empty JSON object or no body.
  if (body !== undefined) fields(body);
}
