import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig, loadEnv } from 'vite';

export default defineConfig(({ mode }) => {
  const workspaceRoot = fileURLToPath(new URL('../..', import.meta.url));
  const { API_PORT = '3000' } = loadEnv(mode, workspaceRoot, 'API_PORT');
  const apiPort = Number(API_PORT);

  if (!/^\d+$/.test(API_PORT) || apiPort < 1 || apiPort > 65_535) {
    throw new Error('API_PORT debe ser un puerto entre 1 y 65535.');
  }

  const target = `http://127.0.0.1:${apiPort}`;
  const proxy = {
    '^/health/(live|ready)(?:\\?|$)': { target, proxyTimeout: 4_500 },
    '/api/': { target, proxyTimeout: 9_000 },
  };

  return {
    plugins: [react()],
    server: { host: '127.0.0.1', port: 5173, strictPort: true, proxy },
    preview: { host: '127.0.0.1', port: 4173, strictPort: true, proxy },
  };
});
