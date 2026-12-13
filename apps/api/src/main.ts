import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module.js';

function readPort(): number {
  const value = process.env.API_PORT ?? '3000';
  const port = Number(value);
  if (!/^\d+$/.test(value) || port < 1 || port > 65_535) {
    throw new Error('API_PORT must be an integer between 1 and 65535.');
  }
  return port;
}

async function bootstrap(): Promise<void> {
  const port = readPort();
  const app = await NestFactory.create(AppModule, { abortOnError: false });
  app.enableShutdownHooks();
  try {
    await app.listen(port, '127.0.0.1');
  } catch (error) {
    await app.close();
    throw error;
  }
}

await bootstrap().catch(() => {
  console.error('Nexus API could not start. Check that API_PORT is valid and the port is available.');
  process.exitCode = 1;
});
