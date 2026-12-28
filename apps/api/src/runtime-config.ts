import { isAbsolute } from 'node:path';
import { readAuthConfig } from './auth/auth-security.js';

export class RuntimeConfigurationError extends Error {}

const hosts = new Set(['127.0.0.1', '::1', '0.0.0.0', '::']);

export function readRuntimeConfig(env: NodeJS.ProcessEnv) {
  const value = env.API_PORT ?? '3000';
  const port = Number(value);
  if (!/^\d+$/.test(value) || port < 1 || port > 65_535) {
    throw new RuntimeConfigurationError('API_PORT debe ser un puerto entre 1 y 65535.');
  }

  const host = env.API_HOST ?? '127.0.0.1';
  if (!hosts.has(host)) {
    throw new RuntimeConfigurationError('API_HOST debe ser 127.0.0.1, ::1, 0.0.0.0 o ::.');
  }

  const isProduction = env.NODE_ENV === 'production';
  if (isProduction) {
    if (!readAuthConfig(env)?.secure || env.AUTH_ALLOW_INSECURE_LOCAL_HTTP === 'true') {
      throw new RuntimeConfigurationError('Producción requiere un APP_ORIGIN HTTPS y autenticación segura.');
    }
    const database = URL.parse(env.DATABASE_URL ?? '');
    if (!database?.hostname || !['postgres:', 'postgresql:'].includes(database.protocol) || database.pathname.length < 2) {
      throw new RuntimeConfigurationError('Producción requiere una DATABASE_URL de PostgreSQL.');
    }
  }

  const staticDirectory = env.APP_STATIC_DIR;
  if (staticDirectory !== undefined && !isAbsolute(staticDirectory)) {
    throw new RuntimeConfigurationError('APP_STATIC_DIR debe ser una ruta absoluta al build de Vite.');
  }

  return { port, host, isProduction, staticDirectory };
}
