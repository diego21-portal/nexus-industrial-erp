import 'reflect-metadata';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { DatabaseService } from '../dist/database/database.service.js';
import { HealthController } from '../dist/health/health.controller.js';

test('health endpoints report liveness, dependency failure, and recovery', async (context) => {
  let checks = 0;
  let databaseAvailable = true;
  class HealthTestModule {}
  Module({
    controllers: [HealthController],
    providers: [
      {
        provide: DatabaseService,
        useValue: {
          async verifyConnection() {
            checks += 1;
            if (!databaseAvailable) {
              throw new Error('PostgreSQL driver error with private connection details');
            }
          },
        },
      },
    ],
  })(HealthTestModule);

  const app = await NestFactory.create(HealthTestModule, { logger: false, abortOnError: false });
  context.after(() => app.close());
  await app.listen(0, '127.0.0.1');
  const url = await app.getUrl();

  const live = await fetch(`${url}/health/live`);
  assert.equal(live.status, 200);
  assert.deepEqual(await live.json(), { status: 'ok' });
  assert.equal(checks, 0);

  const ready = await fetch(`${url}/health/ready`);
  assert.equal(ready.status, 200);
  assert.equal(ready.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await ready.json(), { status: 'ready' });

  databaseAvailable = false;
  const unavailable = await fetch(`${url}/health/ready`);
  assert.equal(unavailable.status, 503);
  assert.equal(unavailable.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await unavailable.json(), { status: 'unavailable' });

  const processStillLive = await fetch(`${url}/health/live`);
  assert.equal(processStillLive.status, 200);
  assert.deepEqual(await processStillLive.json(), { status: 'ok' });
  assert.equal(checks, 2);

  databaseAvailable = true;
  const recovered = await fetch(`${url}/health/ready`);
  assert.equal(recovered.status, 200);
  assert.deepEqual(await recovered.json(), { status: 'ready' });
  assert.equal(checks, 3);
});
