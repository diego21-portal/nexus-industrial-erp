import { existsSync } from 'node:fs';
import { defineConfig } from '@playwright/test';

if (existsSync('.env')) process.loadEnvFile('.env');
const origin = 'http://127.0.0.1:4173';
const env = { API_PORT: '3106', APP_ORIGIN: origin, AUTH_ALLOW_INSECURE_LOCAL_HTTP: 'true' };

export default defineConfig({
  testDir: './e2e',
  workers: 1,
  timeout: 120_000,
  reporter: 'list',
  use: {
    baseURL: origin,
    actionTimeout: 10_000,
    browserName: 'chromium',
    launchOptions: process.env.NEXUS_CHROMIUM_PATH ? { executablePath: process.env.NEXUS_CHROMIUM_PATH } : {},
  },
  webServer: [
    { command: 'pnpm --filter @nexus/api start', env, url: 'http://127.0.0.1:3106/health/ready' },
    { command: 'pnpm --filter @nexus/web preview --bypass-lock', env, url: origin },
  ],
});
