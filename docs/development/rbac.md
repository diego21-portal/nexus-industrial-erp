# Roles, permisos y aislamiento

Cada cuenta puede tener un rol distinto en cada organización. Al crear una empresa, la cuenta creadora conserva su membresía propietaria. Las membresías anteriores mantienen el acceso que tenían.

| Capacidad | Propietario | Miembro básico | Rol con lectura | Rol con gestión |
| --- | --- | --- | --- | --- |
| Consultar su organización | Sí | Sí | Sí | Sí |
| Ver la lista de miembros | Sí | — | Sí | Sí |
| Incorporar una cuenta como miembro básico | Sí | — | — | Sí |
| Revocar un miembro básico | Sí | — | — | Sí |
| Revocar a un miembro con rol personalizado | Sí | — | — | — |
| Crear, editar, asignar y eliminar roles | Sí | — | — | — |

`MEMBERS_READ` permite consultar al equipo. `MEMBERS_MANAGE` incluye lectura y permite administrar membresías básicas. Cada miembro activo admite un rol personalizado. La membresía propietaria tiene un rol fijo. Al revocar una membresía se quita su rol personalizado. Un alta posterior vuelve como miembro básico.

`INVENTORY_READ` permite consultar materiales, depósitos, saldos y Kardex. `INVENTORY_MANAGE` incluye la lectura de inventario y permite registrar materiales, depósitos y movimientos. El propietario tiene ambos permisos y puede incorporarlos a roles personalizados. [Guía de inventario](inventory.md).

`PURCHASES_READ` permite consultar proveedores, órdenes y el catálogo necesario para comprar. `PURCHASES_MANAGE` habilita proveedores, borradores y envíos. `PURCHASES_APPROVE` habilita decisiones de supervisión, sujetas al límite configurado para la persona. `PURCHASES_RECEIVE` permite registrar recepciones. Cada permiso de escritura habilita también la lectura de compras. El propietario configura los límites por persona. La revocación de una membresía también retira su límite. [Guía de compras](purchases.md).

## Permisos de órdenes de trabajo

| Permiso | Acciones |
| --- | --- |
| `WORK_ORDERS_READ` | Listar y abrir las OT de la empresa, con su historial. |
| `WORK_ORDERS_PLAN` | Crear, evaluar, planificar, asignar, reservar y liberar reservas antes del inicio. Incluye lectura. |
| `WORK_ORDERS_SUPERVISE` | Aprobar, devolver a ejecución, cerrar y cancelar antes del inicio. Reasignar una OT asignada o en ejecución si el operario pierde acceso. Incluye lectura. |
| `WORK_ORDERS_EXECUTE` | Ver las OT propias, iniciarlas, consumir, liberar sobrantes y entregar el resultado a control. |

Quien tiene lectura general y ejecución puede leer todas las OT, pero sigue necesitando ser el operario asignado para ejecutar una. El propietario tiene todos los permisos de la empresa y también está sujeto a la asignación para ejecutar. La planificación permite consultar faltantes de los materiales de la OT. Consultar el inventario completo requiere su propio permiso. [Reglas de OT](../requirements/SRS.md#4-orden-de-trabajo) · [Contrato](../api/work-orders.openapi.yaml).

## Permisos de mantenimiento

| Permiso | Acciones |
| --- | --- |
| `MAINTENANCE_READ` | Consultar activos y planes de la empresa. El historial de intervenciones también exige acceso a las OT consultadas. |
| `MAINTENANCE_MANAGE` | Registrar activos y planes, pausar y reanudar. Incluye lectura. Con `WORK_ORDERS_PLAN`, habilita generar la OT de un vencimiento. |

Los permisos se resuelven en la organización de la ruta. Un perfil que tiene solo lectura de mantenimiento consulta el activo y el plan. Para leer las intervenciones necesita `WORK_ORDERS_READ` o acceso a las OT asignadas mediante `WORK_ORDERS_EXECUTE`. Oficina técnica puede generar con ambos permisos de escritura. Las transiciones posteriores quedan sujetas a los permisos de OT. [Recorrido de mantenimiento](maintenance.md) · [Contrato](../api/maintenance.openapi.yaml).

## Permisos de planos

| Permiso | Acciones |
| --- | --- |
| `DOCUMENTS_READ` | Consultar el catálogo de la empresa y descargar revisiones aprobadas. |
| `DOCUMENTS_MANAGE` | Registrar planos y cargar revisiones. Incluye lectura y acceso a revisiones pendientes. |
| `DOCUMENTS_APPROVE` | Revisar y aprobar revisiones cargadas por otra persona. Incluye lectura y acceso a revisiones pendientes. |

Vincular un plano a una OT en preparación requiere `WORK_ORDERS_PLAN` y `DOCUMENTS_READ`. Con acceso vigente a la orden, se permite descargar el PDF exacto de la revisión vinculada. Por ejemplo, `WORK_ORDERS_EXECUTE` permite al operario descargar los planos de su OT asignada. La descarga desde la OT no habilita el catálogo general. [Guía de planos](documents.md) · [OpenAPI](../api/documents.openapi.yaml).

## Permisos de producción

| Permiso | Acciones |
| --- | --- |
| `PRODUCTION_READ` | Consultar la agenda, las máquinas y la planificación de la empresa con `WORK_ORDERS_READ`. |
| `PRODUCTION_MANAGE` | Incluye lectura de producción. Con `WORK_ORDERS_PLAN`, permite reservar, reprogramar, liberar y cambiar dependencias de OT planificadas o asignadas. |

Otorgá los permisos de producción y de OT dentro de la misma empresa. Los permisos de la sesión se revalidan en cada cambio, incluso al recuperar el resultado de un comando previo. [Agenda de producción](production.md) · [OpenAPI](../api/production.openapi.yaml).

## Probar el cambio entre empresas

1. Levantá el entorno, ejecutá `pnpm db:migrate` y creá cuentas sintéticas siguiendo la [guía de identidad](identity.md).
2. Creá dos organizaciones. Agregá la misma cuenta de operario en ambas.
3. En una empresa asignale un rol de gestión de miembros. En la otra, asignale uno de lectura.
4. Entrá como operario en otro perfil del navegador y alterná entre empresas. Al cambiar, el panel anterior se desmonta y cancela sus consultas. Cada panel muestra las acciones del contexto vigente.
5. Con la sesión del operario abierta, reducí el rol de gestión a lectura desde el perfil propietario. La próxima petición de escritura en esa empresa será rechazada. Al actualizar, la interfaz recupera los permisos vigentes.

## Contrato HTTP

Estas rutas usan `/api/organizations/:organizationId` como base. Las mutaciones siguen el contrato de sesión y CSRF de la [guía de identidad](identity.md#contrato-http). El detalle de la organización incluye el rol básico, el rol personalizado y los permisos efectivos.

| Operación | Respuesta |
| --- | --- |
| `GET /roles` | Lista de roles personalizados para el propietario. |
| `POST /roles` | Crea un rol con `name` y `permissions`. |
| `PUT /roles/:roleId` | Edita nombre y permisos. El cambio se aplica a sus miembros en la siguiente petición. |
| `DELETE /roles/:roleId` | Elimina un rol sin asignaciones. Devuelve `409` si sigue en uso. |
| `PUT /members/:userId/role` | Asigna un rol de la empresa mediante `roleId`. Con `null`, vuelve a miembro básico. |

Un miembro sin el permiso necesario recibe `403`. Un recurso inexistente o ajeno recibe `404`. PostgreSQL usa una clave foránea compuesta para impedir asignar roles de otra empresa. Cada cambio de rol confirmado registra actor y organización en auditoría.

## Compatibilidad al actualizar

La migración agrega las tablas y columnas de roles. Las membresías previas conservan su rol básico y empiezan con el rol personalizado vacío. Si ya hay roles asignados, volver solo al binario de v0.2.0 impediría revocar esas membresías porque el flujo anterior no limpia la asignación. Para una instalación con datos persistentes, el plan de reversión debe contemplar el esquema y los datos.

## Verificaciones

Con el build listo y las migraciones aplicadas en un PostgreSQL descartable con ambos roles técnicos, ejecutá `pnpm --filter @nexus/api test:rbac` y `pnpm --filter @nexus/api test:rls` con `NEXUS_IDENTITY_TEST_DB=disposable` y las dos URLs de base de ese entorno. La CI corre ambos comandos después de probar la migración y el contrato de identidad. La suite `test:work-orders` añade revocación durante la ejecución, reasignación y aislamiento del historial. La decisión sobre la política de filas está en el [ADR 0004](../adr/0004-tenancy.md).
