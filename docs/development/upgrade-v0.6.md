# Actualización y recuperación de v0.6.0

Usá el mismo clon y el mismo archivo `.env` que en v0.5.0. Las migraciones agregan cuatro permisos, tres tablas de OT y vínculos opcionales en reservas, Kardex y auditoría. Los datos anteriores mantienen sus referencias. El propietario puede abrir el módulo y conceder permisos de OT a roles existentes.

## 1. Guardá una copia de la base

Detené la API para que el último cambio confirmado quede en la copia. Con PostgreSQL levantado en el proyecto Compose local, ejecutá desde la raíz. Si elegiste un nombre de base distinto de `nexus`, ajustalo en los comandos.

```powershell
docker compose exec -T db pg_dump -U postgres -d nexus -Fc -f /tmp/nexus-antes-v06.dump
docker compose cp db:/tmp/nexus-antes-v06.dump ./nexus-antes-v06.dump
docker compose exec -T db pg_restore --list /tmp/nexus-antes-v06.dump
```

Guardá el archivo en un lugar privado. Puede contener datos de negocio y sesiones. El formato personalizado de PostgreSQL funciona con `pg_restore`. El listado comprueba que PostgreSQL reconoce la copia.

## 2. Incorporá el cambio y aplicá las migraciones

Tras integrar el PR en GitHub, actualizá tu rama local `main`. Los comandos dejan tu configuración y volumen en el mismo proyecto Compose.

```powershell
git switch main
git pull --ff-only origin main
pnpm install --frozen-lockfile
docker compose up --wait db
pnpm db:migrate
```

Arrancá de nuevo `pnpm dev:api` y `pnpm dev:web` en terminales distintas. Comprobá que podés iniciar sesión, ver un saldo o compra de v0.5.0 y abrir **Órdenes de trabajo**. Para probar las cuatro etapas desde compras hasta cierre, seguí la [demo](../demo/README.md) con usuarios sintéticos.

## 3. Ensayá una restauración en una base vacía

Los siguientes comandos asumen PostgreSQL 18.7 Compose local. Elegí un nombre de base restaurada único en ese contenedor. Las contraseñas y los roles se inicializan en el clúster con Docker Compose. En otro clúster local, inicializá primero ambos roles con la misma configuración antes de restaurar los permisos de la copia.

```powershell
docker compose cp ./nexus-antes-v06.dump db:/tmp/nexus-antes-v06.dump
docker compose exec -T db psql -X -U postgres -d postgres -v ON_ERROR_STOP=1 -c 'CREATE DATABASE nexus_restore_v05'
docker compose exec -T db psql -X -U postgres -d postgres -v ON_ERROR_STOP=1 -c 'REVOKE ALL ON DATABASE nexus_restore_v05 FROM PUBLIC; GRANT CONNECT ON DATABASE nexus_restore_v05 TO nexus_app, nexus_migrator'
docker compose exec -T db pg_restore -U postgres -d nexus_restore_v05 --exit-on-error /tmp/nexus-antes-v06.dump
```

Para ensayar la actualización de esa copia, apuntá `DATABASE_URL` y `MIGRATION_DATABASE_URL` al nombre restaurado y ejecutá `pnpm db:migrate`. Las variables de la terminal tienen prioridad sobre `.env`. Conservá la copia original, junto con el commit anterior, para poder repetir el ensayo.

Para comparar una copia de **v0.6.0** con su restauración, repetí los pasos de copia y restauración con archivos y nombre de base nuevos. Con la API detenida, guardá los resultados de ambas bases y comparalos en una terminal Bash.

```bash
docker compose exec -T db psql -X -U postgres -d nexus -Atq \
  < infrastructure/docker/verify-recovery.sql > original.tsv
docker compose exec -T db psql -X -U postgres -d nexus_restore_v06 -Atq \
  < infrastructure/docker/verify-recovery.sql > restored.tsv
cmp original.tsv restored.tsv
```

El SQL compara recuentos y huellas por conjunto de filas. Comprueba que el Kardex y las reservas cuadran con saldos y que cada versión de OT conserva su evento y auditoría. En una copia **sintética y descartable**, verificá de nuevo los permisos desde la raíz con las dos URLs apuntando a la base restaurada.

```powershell
$env:NEXUS_IDENTITY_TEST_DB = 'disposable'
pnpm --filter @nexus/api exec node --env-file=../../.env --test integration/rbac.mjs
Remove-Item Env:NEXUS_IDENTITY_TEST_DB
```

## Si la actualización falla

Guardá los mensajes de Prisma y detené la API. Conservá la base con el intento y restaurá la copia anterior en una base vacía. Arrancá el código del commit de v0.5.0 contra la copia restaurada y comprobá inicio de sesión, inventario y compras. Las escrituras hechas después de la copia quedan en la base con el intento. Revisalas antes de reintroducirlas. Para el ensayo realizado y sus tiempos consultá el [informe de QA](../testing/v0.6.0.md).
