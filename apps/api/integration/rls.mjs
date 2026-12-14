import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { test } from 'node:test';
import { PrismaPg } from '@prisma/adapter-pg';
import { Prisma, PrismaClient } from '../dist/generated/prisma/client.js';

const transactionOptions = { maxWait: 15_000, timeout: 20_000 };
const loopbackHosts = new Set(['127.0.0.1', 'localhost', '[::1]']);

function testUrl(value, role) {
  const url = URL.parse(value ?? '');
  if (
    !url ||
    !['postgres:', 'postgresql:'].includes(url.protocol) ||
    !loopbackHosts.has(url.hostname) ||
    url.username !== role ||
    url.pathname.length <= 1
  ) {
    throw new Error('El probe RLS requiere URLs locales con los roles de pruebas.');
  }
  return url;
}

function client(url, max) {
  return new PrismaClient({
    adapter: new PrismaPg({ connectionString: url.href, max, connectionTimeoutMillis: 10_000 }),
  });
}

async function setOrganization(transaction, organizationId) {
  await transaction.$queryRaw`
    SELECT pg_catalog.set_config('nexus.organization_id', ${organizationId}, true)
  `;
}

async function snapshot(transaction) {
  const [result] = await transaction.$queryRaw`
    SELECT
      pg_catalog.pg_backend_pid() AS pid,
      NULLIF(pg_catalog.current_setting('nexus.organization_id', true), '') AS "organizationId",
      ARRAY(
        SELECT marker FROM public.nexus_rls_probe_v03 ORDER BY marker
      ) AS markers
  `;
  return result;
}

function inOrganization(db, organizationId, operation) {
  return db.$transaction(async (transaction) => {
    await setOrganization(transaction, organizationId);
    return operation(transaction);
  }, transactionOptions);
}

function deniedByPolicy(error) {
  return error?.code === 'P2010' && (
    error.meta?.code === '42501' ||
    error.meta?.driverAdapterError?.cause?.originalCode === '42501' ||
    /row-level security policy/i.test(error.message)
  );
}

async function overlappingSnapshots(db, organizationIds) {
  const barrier = Promise.withResolvers();
  let arrived = 0;
  let timeout;
  try {
    const results = await Promise.allSettled(organizationIds.map((organizationId) =>
      db.$transaction(async (transaction) => {
        if (organizationId) await setOrganization(transaction, organizationId);
        const first = await snapshot(transaction);
        arrived += 1;
        if (arrived === 1) {
          timeout = setTimeout(() => barrier.reject(new Error('El pool no abrió dos transacciones en paralelo.')), 12_000);
        }
        if (arrived === organizationIds.length) barrier.resolve();
        await barrier.promise;
        const second = await snapshot(transaction);
        assert.deepEqual(second, first, 'la conexión conserva solo su propio contexto local');
        return second;
      }, transactionOptions),
    ));
    return results.map((result) => {
      if (result.status === 'rejected') throw result.reason;
      return result.value;
    });
  } finally {
    clearTimeout(timeout);
  }
}

async function averageQueryTime(db, organizationId, usePolicy) {
  const run = () => db.$transaction(async (transaction) => {
    if (usePolicy) await setOrganization(transaction, organizationId);
    const rows = await transaction.$queryRaw`
      SELECT marker FROM public.nexus_rls_probe_v03
      WHERE organization_id = ${organizationId}::uuid ORDER BY marker
    `;
    assert.deepEqual(rows, [{ marker: 'A-seed' }]);
  }, transactionOptions);

  await run();
  const samples = 5;
  const start = performance.now();
  for (let sample = 0; sample < samples; sample += 1) await run();
  return ((performance.now() - start) / samples).toFixed(1);
}

test('RLS acota la organización a cada transacción PrismaPg, incluso al reutilizar conexiones', { timeout: 120_000 }, async (context) => {
  if (process.env.NEXUS_IDENTITY_TEST_DB !== 'disposable') {
    throw new Error('El probe RLS requiere una base descartable explícita.');
  }
  const migrationUrl = testUrl(process.env.MIGRATION_DATABASE_URL, 'nexus_migrator');
  const applicationUrl = testUrl(process.env.DATABASE_URL, 'nexus_app');
  assert.equal(migrationUrl.host, applicationUrl.host);
  assert.equal(migrationUrl.pathname, applicationUrl.pathname);

  const migration = client(migrationUrl, 1);
  const single = client(applicationUrl, 1);
  const parallel = client(applicationUrl, 2);
  const organizationA = randomUUID();
  const organizationB = randomUUID();
  let fixtureCreated = false;

  try {
    const [role] = await single.$queryRaw`
      SELECT
        current_user AS name,
        rolsuper AS superuser,
        rolbypassrls AS "bypassRls",
        pg_catalog.pg_has_role(current_user, 'nexus_migrator', 'MEMBER') AS "canMigrate",
        pg_catalog.current_setting('server_version') AS version
      FROM pg_catalog.pg_roles WHERE rolname = current_user
    `;
    assert.equal(role.name, 'nexus_app');
    assert.equal(role.superuser, false);
    assert.equal(role.bypassRls, false);
    assert.equal(role.canMigrate, false);

    // CREATE sin IF NOT EXISTS evita reutilizar o borrar una tabla de otra ejecución.
    await migration.$transaction(async (transaction) => {
      await transaction.$executeRaw`
        CREATE TABLE public.nexus_rls_probe_v03 (
          organization_id UUID NOT NULL,
          marker TEXT NOT NULL,
          PRIMARY KEY (organization_id, marker)
        )
      `;
      await transaction.$executeRaw`
        INSERT INTO public.nexus_rls_probe_v03 (organization_id, marker)
        VALUES (${organizationA}::uuid, 'A-seed'), (${organizationB}::uuid, 'B-seed')
      `;
      await transaction.$executeRaw`
        GRANT SELECT, INSERT, UPDATE, DELETE ON public.nexus_rls_probe_v03 TO nexus_app
      `;
    }, transactionOptions);
    fixtureCreated = true;
    const withoutPolicy = await averageQueryTime(single, organizationA, false);

    await migration.$transaction(async (transaction) => {
      await transaction.$executeRaw`ALTER TABLE public.nexus_rls_probe_v03 ENABLE ROW LEVEL SECURITY`;
      await transaction.$executeRaw`ALTER TABLE public.nexus_rls_probe_v03 FORCE ROW LEVEL SECURITY`;
      await transaction.$executeRaw`
        CREATE POLICY nexus_rls_probe_org ON public.nexus_rls_probe_v03
        TO nexus_app
        USING (organization_id = NULLIF(pg_catalog.current_setting('nexus.organization_id', true), '')::uuid)
        WITH CHECK (organization_id = NULLIF(pg_catalog.current_setting('nexus.organization_id', true), '')::uuid)
      `;
    }, transactionOptions);
    const withPolicy = await averageQueryTime(single, organizationA, true);
    context.diagnostic(
      'PostgreSQL ' + role.version + ' y Prisma ' + Prisma.prismaVersion.client
      + '. Medias de 5 consultas con filtro y transacción. Sin política '
      + withoutPolicy + ' ms, con política y set_config local ' + withPolicy + ' ms. Muestra sintética, sin valor de benchmark.',
    );

    const absent = await snapshot(single);
    assert.equal(absent.organizationId, null);
    assert.deepEqual(absent.markers, []);
    const scopedA = await inOrganization(single, organizationA, async (transaction) => {
      assert.equal(await transaction.$executeRaw`
        UPDATE public.nexus_rls_probe_v03 SET marker = 'invisible' WHERE organization_id = ${organizationB}::uuid
      `, 0);
      assert.equal(await transaction.$executeRaw`
        DELETE FROM public.nexus_rls_probe_v03 WHERE organization_id = ${organizationB}::uuid
      `, 0);
      assert.equal(await transaction.$executeRaw`
        INSERT INTO public.nexus_rls_probe_v03 (organization_id, marker)
        VALUES (${organizationA}::uuid, 'A-commit')
      `, 1);
      return snapshot(transaction);
    });
    assert.deepEqual(scopedA, { pid: absent.pid, organizationId: organizationA, markers: ['A-commit', 'A-seed'] });
    assert.deepEqual(await snapshot(single), absent, 'la misma conexión limpia el contexto tras commit');

    const rolledBack = new Error('rollback de prueba');
    await assert.rejects(inOrganization(single, organizationB, async (transaction) => {
      assert.equal(await transaction.$executeRaw`
        INSERT INTO public.nexus_rls_probe_v03 (organization_id, marker)
        VALUES (${organizationB}::uuid, 'B-rollback')
      `, 1);
      assert.deepEqual(await snapshot(transaction), {
        pid: absent.pid, organizationId: organizationB, markers: ['B-rollback', 'B-seed'],
      });
      throw rolledBack;
    }), (error) => error === rolledBack);
    assert.deepEqual(await snapshot(single), absent, 'la misma conexión limpia el contexto tras rollback');
    assert.deepEqual(await inOrganization(single, organizationB, snapshot), {
      pid: absent.pid, organizationId: organizationB, markers: ['B-seed'],
    });

    await assert.rejects(single.$executeRaw`
      INSERT INTO public.nexus_rls_probe_v03 (organization_id, marker)
      VALUES (${organizationA}::uuid, 'sin-contexto')
    `, deniedByPolicy);
    await assert.rejects(inOrganization(single, organizationA, (transaction) => transaction.$executeRaw`
      INSERT INTO public.nexus_rls_probe_v03 (organization_id, marker)
      VALUES (${organizationB}::uuid, 'organizacion-cruzada')
    `), deniedByPolicy);
    await assert.rejects(inOrganization(single, organizationA, (transaction) => transaction.$executeRaw`
      UPDATE public.nexus_rls_probe_v03 SET organization_id = ${organizationB}::uuid
      WHERE marker = 'A-seed'
    `), deniedByPolicy);

    const [parallelA, parallelB] = await overlappingSnapshots(parallel, [organizationA, organizationB]);
    assert.notEqual(parallelA.pid, parallelB.pid);
    assert.equal(parallelA.organizationId, organizationA);
    assert.equal(parallelB.organizationId, organizationB);
    assert.deepEqual(parallelA.markers, ['A-commit', 'A-seed']);
    assert.deepEqual(parallelB.markers, ['B-seed']);
    const reused = await overlappingSnapshots(parallel, [null, null]);
    assert.deepEqual(new Set(reused.map(({ pid }) => pid)), new Set([parallelA.pid, parallelB.pid]));
    for (const result of reused) {
      assert.equal(result.organizationId, null);
      assert.deepEqual(result.markers, []);
    }
  } finally {
    try {
      if (fixtureCreated) await migration.$executeRaw`DROP TABLE public.nexus_rls_probe_v03`;
    } finally {
      await Promise.all([single.$disconnect(), parallel.$disconnect(), migration.$disconnect()]);
    }
  }
});
