import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readRuntimeConfig, RuntimeConfigurationError } from '../dist/runtime-config.js';

test('runtime · mantiene los defaults locales y rechaza bind, puerto y ruta inválidos', () => {
  assert.deepEqual(readRuntimeConfig({}), {
    host: '127.0.0.1', port: 3000, isProduction: false, staticDirectory: undefined,
  });
  for (const env of [{ API_HOST: 'vpn' }, { API_PORT: '0' }, { API_PORT: '3000.0' }, { APP_STATIC_DIR: './dist' }]) {
    assert.throws(() => readRuntimeConfig(env), RuntimeConfigurationError);
  }
});

test('runtime · producción exige origin HTTPS, una URL de PostgreSQL y autenticación segura', () => {
  const production = {
    NODE_ENV: 'production', APP_ORIGIN: 'https://erp.example',
    DATABASE_URL: 'postgresql://nexus_app@db.example/nexus',
    API_HOST: '0.0.0.0', API_PORT: '3107', APP_STATIC_DIR: '/opt/nexus/web',
  };
  assert.deepEqual(readRuntimeConfig(production), {
    host: '0.0.0.0', port: 3107, isProduction: true, staticDirectory: '/opt/nexus/web',
  });
  for (const overrides of [
    { APP_ORIGIN: 'http://127.0.0.1:5173' }, { APP_ORIGIN: 'https://erp.example/nexus' },
    { DATABASE_URL: '' }, { DATABASE_URL: 'https://db.example/nexus' },
    { AUTH_ALLOW_INSECURE_LOCAL_HTTP: 'true' },
  ]) assert.throws(() => readRuntimeConfig({ ...production, ...overrides }), RuntimeConfigurationError);
});
