import 'reflect-metadata';
import { stat } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { join, relative, sep } from 'node:path';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from './app.module.js';
import { readRuntimeConfig, RuntimeConfigurationError } from './runtime-config.js';

async function bootstrap(): Promise<void> {
  const { port, host, isProduction, staticDirectory } = readRuntimeConfig(process.env);
  if (staticDirectory) {
    const index = await stat(join(staticDirectory, 'index.html')).catch(() => null);
    if (!index?.isFile()) {
      throw new RuntimeConfigurationError('APP_STATIC_DIR debe contener el index.html generado por Vite.');
    }
  }

  const app = await NestFactory.create<NestExpressApplication>(AppModule, { abortOnError: false });
  app.enableShutdownHooks();
  app.getHttpAdapter().getInstance().disable('x-powered-by');

  if (isProduction) {
    app.use((_request: IncomingMessage, response: ServerResponse, next: () => void) => {
      response.setHeader('X-Content-Type-Options', 'nosniff');
      response.setHeader('X-Frame-Options', 'DENY');
      response.setHeader('Referrer-Policy', 'same-origin');
      response.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
      response.setHeader('Content-Security-Policy',
        "default-src 'self'; manifest-src 'self'; img-src 'self' data: blob:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'");
      next();
    });
  }

  if (staticDirectory) {
    app.useStaticAssets(staticDirectory, {
      dotfiles: 'ignore',
      redirect: false,
      setHeaders(response, path) {
        const name = relative(staticDirectory, path);
        // Only content-hashed Vite files can be cached across versions.
        const hashed = name.startsWith('assets' + sep) && /-[A-Za-z0-9_-]{8,}\.[a-z]+$/.test(name);
        response.setHeader('Cache-Control', hashed ? 'public, max-age=31536000, immutable' : 'no-cache');
      },
    });
  }

  try {
    await app.listen(port, host);
  } catch (error) {
    await app.close();
    throw error;
  }
}

await bootstrap().catch((error: unknown) => {
  console.error(error instanceof RuntimeConfigurationError ? error.message : 'No se pudo iniciar Nexus API.');
  process.exitCode = 1;
});
