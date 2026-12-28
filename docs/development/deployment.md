# Operación y despliegue de v1.0.0

La entrega incluye el Dockerfile y la configuración para construir una imagen de aplicación que sirve la web compilada y la API en un solo origen. La migración se ejecuta como un proceso separado. El destino, la publicación de imágenes y el despliegue requieren una decisión posterior. [Arquitectura cloud](../architecture/cloud.md).

## Ensayo local

Desde la raíz, con PostgreSQL local descartable ya migrado, exportá `DATABASE_URL` para el rol `nexus_app` y `NEXUS_IDENTITY_TEST_DB=disposable`. Ejecutá:

```bash
pnpm install --frozen-lockfile
pnpm build
node infrastructure/docker/check-runtime.mjs
```

El ensayo arranca el build web y la API en el mismo puerto interno. Verifica disponibilidad, documentos HTML y API, reglas de caché, manifiesto y un icono de la aplicación. También comprueba que la configuración para un origen HTTPS emite una cookie segura. El ensayo usa un origen HTTPS sintético sin solicitar un certificado público. El [informe de pruebas](../testing/v1.0.0.md#runtime-y-alcance-de-la-entrega) detalla el alcance de la comprobación.

## Preparar los artefactos

Construí las dos imágenes desde el mismo commit. Conservá en el destino las credenciales de lectura del registro de imágenes y las URLs de PostgreSQL para cada rol.

```bash
nexus_revision="$(git rev-parse HEAD)"
docker build --target runtime --build-arg NEXUS_REVISION="$nexus_revision" -t nexus-erp:1.0.0 .
docker build --target migrate --build-arg NEXUS_REVISION="$nexus_revision" -t nexus-migrate:1.0.0 .
```

El build usa BuildKit e instala dependencias a partir del lockfile. Si tu organización usa un proxy TLS con una autoridad propia, suministrá el certificado CA aprobado con `--secret id=nexus_build_ca,src=/ruta/al/ca.pem` en ambos builds. BuildKit monta el certificado solo durante la instalación de dependencias Node. La imagen de aplicación contiene el build de NestJS, dependencias de ejecución y el build de Vite. Se ejecuta como usuario sin privilegios. La imagen de migración conserva Prisma CLI y los SQL versionados. Para promoverlas entre entornos, registrá el digest de cada imagen y el commit antes de cambiar la configuración. [Verificación de imágenes](https://docs.docker.com/reference/cli/docker/image/inspect/).

## Configurar el destino

- Prepará una base PostgreSQL **18.7** con acceso de red privado. El administrador aprovisiona el rol migrador como propietario del esquema y el rol de aplicación con permiso de conexión y uso del esquema. Las migraciones conceden los permisos de datos. Conservá los nombres `nexus_migrator` y `nexus_app` que usan los SQL. La [inicialización local](../../infrastructure/docker/init-postgres.sh) muestra los privilegios esperados. Adaptá las instrucciones al servicio administrado y aplicalas únicamente en la base dedicada.
- Usá una URL distinta por rol. Configurá TLS hacia PostgreSQL con verificación del certificado y del nombre del servidor según el servicio elegido. Codificá los caracteres reservados de la contraseña en la URL.
- Guardá una copia de [`.env.runtime.example`](../../.env.runtime.example) como `.env.runtime` en el destino y completá `APP_ORIGIN` y `DATABASE_URL`. `APP_ORIGIN` debe ser el origen HTTPS público completo, sin ruta ni credenciales. La app valida esta condición al iniciar. Entregá el secreto del migrador solo al job que usa [`.env.migrate.example`](../../.env.migrate.example). También podés inyectar las variables mediante el gestor de secretos del destino.
- Usá TLS en el ingreso. Ambos clientes, web y API, conservan el mismo origen. Mantené el puerto interno de la app y el de PostgreSQL fuera de internet. El [ejemplo para Caddy](../../infrastructure/docker/Caddyfile.example) supone que Caddy corre en el mismo host que Compose y que el hostname de `NEXUS_DOMAIN` resuelve hacia ese host. Con entrada administrada, usá las comprobaciones de salud del proveedor y enrutá todo el origen a la app.

No incluyas archivos de configuración con credenciales en Git, en la imagen ni en un artefacto de CI. El [contexto de build](../../.dockerignore) permite solo los archivos necesarios para compilar.

## Orden de publicación

1. Elegí el commit, revisá los checks y verificá las dos imágenes. Probá la versión sobre una copia de staging con datos sintéticos.
2. Antes de una migración de un entorno con datos, registrá el artefacto anterior, frená escrituras según la ventana acordada y tomá una copia. Probá el procedimiento de restauración en una base separada.
3. Ejecutá únicamente un job de migración. Continuá cuando su código de salida indique éxito.

   ```bash
   docker compose --env-file .env.migrate -f compose.migrate.yaml run --rm migrate
   ```

4. Arrancá o reemplazá la aplicación. El ejemplo publica el puerto solamente en loopback para el ingreso del mismo host.

   ```bash
   docker compose --env-file .env.runtime -f compose.runtime.yaml up -d --wait --wait-timeout 90
   ```

5. Comprobá la página en el origen HTTPS, `/health/live` y `/health/ready`. Confirmá login, acceso limitado por empresa y una consulta del módulo nuevo con cuentas sintéticas. Conservá el digest y fecha del despliegue en el registro de la entrega.

`/health/live` indica si el proceso HTTP responde. `/health/ready` comprueba PostgreSQL y devuelve 503 cuando la aplicación pierde la base. Configurá en el ingreso alertas separadas para ambos estados. Un estado de disponibilidad por sí solo no acredita que todos los flujos estén operativos.

## Registros, recuperación y reversión

Usá el colector del destino para conservar los registros de la API con acceso restringido. Si la aplicación devuelve un identificador de correlación, buscalo con la hora UTC y el estado HTTP. Evitá imprimir encabezados de sesión o volcar variables del contenedor.

Ante un error, registrá el último cambio, los digests de las imágenes y el estado del job de migración. Si las migraciones nuevas conservan el contrato usado por la versión anterior, se puede revertir solo la imagen de la app y comprobar de nuevo las rutas de salud y los flujos. Para otro tipo de cambio, detené escrituras y recuperá en otra base antes de redirigir tráfico. Una restauración a una copia anterior puede perder las escrituras posteriores a esa copia. Evitá aplicar un reset sobre datos persistentes.

Activá copias y recuperación al punto en el tiempo si el proveedor lo ofrece. Definí frecuencia, retención y tiempos de recuperación con el dueño del destino. Ensayá el proceso con el [procedimiento local de recuperación](upgrade-v0.6.md) y aplicá también las comprobaciones de conciliación de las [versiones posteriores](../testing/v0.9.0.md).
