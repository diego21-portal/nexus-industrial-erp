import { BadRequestException } from '@nestjs/common';
import { isPasswordInput } from './password.js';

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const UUID = /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i;

function isObject(input: unknown): input is Record<string, unknown> {
  return typeof input === 'object' && input !== null && !Array.isArray(input);
}

export function readCredentials(input: unknown): { email: string; password: string } {
  if (!isObject(input) || Object.keys(input).length !== 2
    || typeof input.email !== 'string' || !isPasswordInput(input.password)) {
    throw new BadRequestException('An email and a password are required.');
  }

  const email = input.email.trim().toLowerCase();
  if (Buffer.byteLength(email) > 254 || !EMAIL.test(email)) {
    throw new BadRequestException('An email and a password are required.');
  }
  return { email, password: input.password };
}

export function readOrganizationId(input: unknown): string {
  if (!isObject(input) || Object.keys(input).length !== 1
    || typeof input.organizationId !== 'string' || !UUID.test(input.organizationId)) {
    throw new BadRequestException('A valid organization ID is required.');
  }
  return input.organizationId.toLowerCase();
}
