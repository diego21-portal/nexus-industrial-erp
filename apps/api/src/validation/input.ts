import { BadRequestException } from '@nestjs/common';

const uuidPattern = /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i;

export function fields(body: unknown, ...keys: string[]): Record<string, unknown> {
  if (body === null || typeof body !== 'object' || Array.isArray(body)
    || Object.keys(body).length !== keys.length || !keys.every((key) => Object.hasOwn(body, key))) {
    throw new BadRequestException(`Enviá únicamente los campos requeridos (${keys.join(', ')}).`);
  }
  return body as Record<string, unknown>;
}

export function text(value: unknown, field: string, maximum: number, uppercase = false): string {
  if (typeof value !== 'string') throw new BadRequestException(`El campo ${field} debe ser texto.`);
  const normalized = uppercase ? value.trim().toUpperCase() : value.trim();
  if (!normalized || normalized.length > maximum || /\p{Cc}/u.test(normalized)) {
    throw new BadRequestException(`El campo ${field} debe tener entre 1 y ${maximum} caracteres, sin controles.`);
  }
  return normalized;
}

export function uuid(value: unknown, field: string): string {
  if (typeof value !== 'string' || value.length !== 36 || !uuidPattern.test(value)) {
    throw new BadRequestException(`El campo ${field} debe ser un UUID.`);
  }
  return value.toLowerCase();
}

export const pageSize = 25;

export function pageNumber(value: unknown): number {
  if (typeof value !== 'string' || !/^[1-9]\d{0,5}$/.test(value)) {
    throw new BadRequestException('Página inválida.');
  }
  return Number(value);
}
