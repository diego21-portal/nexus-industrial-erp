# Desarrollo local

## Versiones y requisitos

| Componente | Versión del proyecto |
| --- | --- |
| Node.js | 24.24.0 LTS en `.node-version` |
| pnpm | 12.29.0, declarado en `packageManager` |
| TypeScript | 6.0.3, con `strict` en `tsconfig.base.json` |
| Web | React 19.3.1, Vite 8.4.2 y plugin React 6.3.1 |
| API | NestJS 12.6.3 y Prisma CLI, cliente y adaptador PostgreSQL 7.10.1 |
| Base de desarrollo y CI | Imagen oficial `postgres:18.7-bookworm` |
| Demo automatizada | Playwright 1.66.1 y axe 4.14.1 |

Comprobá que el CLI de Docker pueda consultar el motor con `docker info`. Solo PostgreSQL corre en Compose. Node ejecuta la web y la API en la máquina de desarrollo. Prisma 7.10.1 rechazó Node 26 durante su script de instalación. El workspace y CI usan la rama 24 LTS. [Release de Node.js 24.24.0](https://nodejs.org/en/blog/release/v24.24.0) · [Requisitos de Prisma 7](https://www.prisma.io/docs/orm/v7/reference/system-requirements) · [Requisitos de Vite](https://vite.dev/guide/) · [Requisitos de NestJS](https://docs.nestjs.com/first-steps).

## Arranque

Desde la raíz del repositorio:

```powershell
pnpm install --frozen-lockfile
if (!(Test-Path -LiteralPath .env)) { Copy-Item -LiteralPath .env.example -Destination .env }
docker compose up --wait db
pnpm db:migrate
```

Usá los valores de ejemplo solo en este entorno descartable. La API toma `DATABASE_URL` y `API_PORT` del entorno del proceso o del `.env` raíz. Las migraciones usan `MIGRATION_DATABASE_URL`. Si cambiás el puerto local de la base, ajustá `NEXUS_DB_PORT` y ambas URLs. Si guardaste un `.env` de v0.1.0, agregá `MIGRATION_DATABASE_URL`, `APP_ORIGIN` y `AUTH_ALLOW_INSECURE_LOCAL_HTTP` sin sobrescribir tus valores.

El workspace permite los scripts de instalación de Prisma y sus motores para las versiones exactas declaradas. Su CLI valida el runtime y prepara componentes de Prisma. La generación del cliente se ejecuta explícitamente en los comandos de la API. [Política de scripts de pnpm](https://pnpm.io/settings/build#allowbuilds).

1. En la primera terminal, ejecutá `pnpm dev:api`. El comando genera Prisma, compila y arranca NestJS. Para actualizar cambios de la API, detenelo y ejecutalo otra vez.
2. En otra terminal, ejecutá `pnpm dev:web`. Vite recarga cambios en la web. Su proxy reenvía `/api/`, `/health/live` y `/health/ready` a la API local, con el mismo `API_PORT`.
3. Abrí [Nexus local](http://127.0.0.1:5173). La vista de estado indica la conectividad. Para entrar al sistema, [creá una cuenta de demo](identity.md#provisionar-cuentas-locales).

La base escucha en `127.0.0.1:55432`. Compose inicializa `nexus` y separa los roles `nexus_app` y `nexus_migrator`. `pnpm db:migrate` aplica las migraciones pendientes conservando el volumen. La v0.9.0 agrega franjas y dependencias de producción y conserva las OT, roles y demás datos existentes. El propietario dispone de los permisos nuevos y puede delegarlos. Si tenés datos que querés conservar, hacé una copia antes de migrar. [Actualización a v0.6.0](upgrade-v0.6.md) · [Actualización a v0.7.0](maintenance.md#actualización-desde-v060) · [Actualización a v0.8.0](documents.md#actualización-desde-v070) · [Actualización a v0.9.0](production.md#actualización-desde-v080). Los cambios de contraseña en `.env` se aplican durante la primera inicialización de un volumen. PostgreSQL 18 monta el directorio padre `/var/lib/postgresql`. [Referencia de la imagen oficial de PostgreSQL](https://github.com/docker-library/docs/tree/master/postgres#pgdata).

Para detener el entorno, interrumpí ambos procesos de Node y ejecutá `docker compose stop db`. El volumen conserva el estado.

## Prueba de integración

Con la API y la web activas, comprobá el estado inicial, detené la base y volvé a levantarla. Ejecutá los comandos desde la raíz. Usá **Volver a comprobar** en la web después de cada cambio.

```powershell
node --env-file=.env infrastructure/docker/check-health.mjs ready
docker compose stop db
node --env-file=.env infrastructure/docker/check-health.mjs unavailable
docker compose up --wait db
node --env-file=.env infrastructure/docker/check-health.mjs ready
```

El contrato está en el [Sprint 01](sprint-01.md#contrato-mínimo-de-integración). Con PostgreSQL detenido, liveness sigue en `200` y readiness devuelve `503`. Si se detiene la API, la web indica que no pudo verificar el servicio.

## Verificaciones del workspace

```powershell
pnpm lint
pnpm typecheck
pnpm test
pnpm build
```

La CI aplica las migraciones sobre PostgreSQL real y comprueba sesiones, permisos por empresa, inventario, compras, OT, mantenimiento, planos, producción, conciliación del historial y el experimento de RLS aislado. Playwright ejecuta los recorridos de negocio. [Demo del MVP](../demo/README.md) · [Demo de mantenimiento](maintenance.md) · [Agenda de producción](production.md). [Workflow del repositorio](../../.github/workflows/ci.yml).

Para probar la demo en Chromium, usá una base local descartable ya migrada y liberá los puertos 3106 y 4173. Ejecutá desde la raíz:

```powershell
pnpm build
pnpm exec playwright install --only-shell chromium
$env:NEXUS_IDENTITY_TEST_DB = 'disposable'
pnpm test:e2e
Remove-Item Env:NEXUS_IDENTITY_TEST_DB
```

En Bash, la variable se puede limitar al comando con `NEXUS_IDENTITY_TEST_DB=disposable pnpm test:e2e`. Playwright lanza su API y web y escribe capturas en `test-results/`. En Linux, si el navegador informa bibliotecas ausentes, instalá los requisitos con `pnpm exec playwright install --with-deps --only-shell chromium`. Si el contenedor de PostgreSQL informa que el script de inicio no es legible, comprobá el permiso de lectura de `infrastructure/docker/init-postgres.sh` antes de reiniciarlo.

Los informes de QA registran los ensayos y resultados por versión. [v0.6.0](../testing/v0.6.0.md) · [v0.7.0](../testing/v0.7.0.md) · [v0.8.0](../testing/v0.8.0.md) · [v0.9.0](../testing/v0.9.0.md).
