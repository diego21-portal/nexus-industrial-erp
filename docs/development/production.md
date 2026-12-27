# Agenda de producción · v0.9.0

La agenda reserva la franja de una máquina para una orden de trabajo (OT). Una OT manual puede usar un activo de su empresa. Una OT preventiva usa la máquina del plan que la originó. Los registros se guardan y se muestran en **UTC**.

| Perfil | Acceso en la demo |
| --- | --- |
| Oficina técnica | Consulta la agenda y cambia franjas y dependencias en Taller Norte. En Taller Sur puede consultar los datos de esa empresa. |
| Supervisión | Consulta la agenda y mantiene los permisos de control de OT. |
| Propietario | Dispone de los permisos de producción y puede delegarlos. |

La lectura requiere `PRODUCTION_READ` y `WORK_ORDERS_READ`. Para editar se requieren `PRODUCTION_MANAGE` y `WORK_ORDERS_PLAN`, con la orden en estado `PLANIFICADA` o `ASIGNADA`. [Permisos](rbac.md) · [OpenAPI de Producción](../api/production.openapi.yaml).

## Recorrido desde el navegador

1. Prepará el [entorno local](local-setup.md) y cargá el [seed sintético](../demo/README.md) con un identificador nuevo, por ejemplo `v09`. Las cuentas de demo existentes conservan sus roles y datos.
2. Con oficina técnica, en **Mantenimiento**, registrá la máquina `PRENSA-01`. Prepará dos órdenes manuales y completá su evaluación, aprobación y plan usando los perfiles de [OT](../demo/README.md). Podés dejar las líneas de material vacías para este ensayo.
3. En **Agenda de producción**, abrí **Órdenes para planificar** y elegí la primera OT. Seleccioná `PRENSA-01` y reservá de 08:00 a 09:00 UTC. En la segunda OT, reservá de 09:00 a 10:00 UTC en la misma máquina.
4. Intentá reprogramar la segunda OT de 08:30 a 09:30. Debería aparecer un conflicto. La franja anterior de 09:00 a 10:00 se mantiene.
5. En la segunda OT, elegí la primera como **OT predecesora**. Volvé a la primera e intentá agregar la segunda como su predecesora. La aplicación rechaza el ciclo y conserva la dependencia válida.
6. Volvé a la agenda y consultá el rango que incluye ambas franjas. Podés abrir una orden desde el resultado. Recargá y verificá la franja y el historial de cambios. Cambiá a Taller Sur para comprobar el alcance independiente.

Los intervalos incluyen el inicio y excluyen el fin. Las franjas duran hasta siete días. El filtro **Hasta (UTC)** termina al comienzo de la fecha elegida. La consulta abarca hasta 31 días. Una dependencia directa ordena dos franjas vigentes. Si una de las OT aún no tiene franja, se verifica la precedencia al reservarla.

**Reintentos.** La interfaz permite repetir una solicitud cuando se pierde la respuesta. Al reintentar, conserva la clave, la versión y los datos originales. Si otra persona cambió la orden, actualizá la vista y revisá antes de enviar una intención nueva.

**Liberación.** Durante la preparación de la OT, **Liberar franja** devuelve la disponibilidad. Si supervisión cancela la orden durante la preparación, la franja se libera en la misma transacción. La bitácora de la OT conserva los cambios. [Decisión técnica](../adr/0009-production-scheduling.md).

## Actualización desde v0.8.0

Antes de migrar una base persistente, detené las escrituras, guardá una copia y conservá el commit anterior. Usá las instrucciones de [copia y restauración](upgrade-v0.6.md#1-guardá-una-copia-de-la-base) con un nombre nuevo para tu archivo. En una copia local, aplicá `pnpm db:migrate` con `MIGRATION_DATABASE_URL` del rol migrador y reiniciá API y web con la misma versión.

Las dos migraciones son aditivas para los datos de v0.8.0. Los permisos de roles personalizados se conservan. Las tablas de agenda se crean vacías y las OT anteriores siguen accesibles. Para restaurar v0.9.0, verificá también los resultados de `infrastructure/docker/verify-production.sql` junto con inventario, mantenimiento y documentos. [Evidencia de actualización](../testing/v0.9.0.md).

## Pruebas del módulo

Con PostgreSQL local descartable, exportá `DATABASE_URL`, `MIGRATION_DATABASE_URL` y `NEXUS_IDENTITY_TEST_DB=disposable`. Desde la raíz:

```bash
pnpm build
pnpm --filter @nexus/api test:production
pnpm exec playwright install --only-shell chromium
pnpm test:e2e e2e/production.spec.mjs
```

La prueba de PostgreSQL usa dos conexiones independientes para competir por una franja y para insertar dependencias opuestas. Chromium comprueba la reprogramación rechazada y la detección del ciclo desde la interfaz. [Resultados](../testing/v0.9.0.md).
