# SRS · Comportamiento del MVP

Especificación del MVP y las extensiones de mantenimiento preventivo, planos y producción. Las reglas de negocio definen los contratos y los casos de prueba. [Requisitos funcionales](functional-requirements.md) · [Calidad](non-functional-requirements.md) · [OpenAPI de OT](../api/work-orders.openapi.yaml) · [OpenAPI de mantenimiento](../api/maintenance.openapi.yaml) · [OpenAPI de planos](../api/documents.openapi.yaml) · [OpenAPI de producción](../api/production.openapi.yaml).

## 1. Identidad y autorización

La identidad es global. El usuario elige una organización entre sus membresías activas. La API vuelve a comprobar sesión, pertenencia, permiso y alcance del objeto para cada operación, incluido recuperar un resultado previo. Un cambio de empresa cancela o descarta las consultas anteriores y limpia formularios y cachés de la vista.

Los perfiles de demo agrupan permisos que concede una membresía. Administrar miembros no otorga por sí solo capacidad para aprobar o recibir. Los perfiles sintéticos del recorrido tienen estas responsabilidades.

| Perfil | Acciones dentro de la organización |
| --- | --- |
| Administración | Mantener membresías, roles y límites de aprobación. Revocar accesos. |
| Compras | Mantener proveedores, crear y enviar OC, cancelar borradores propios. |
| Supervisión | Aprobar o rechazar OC dentro de su límite y cancelar OC sin ingresos. Aprobar, controlar, devolver, reasignar, cerrar o cancelar OT y consultar su historial. Consultar la agenda de producción. |
| Depósito | Recibir compras y consultar inventario. El permiso de gestión de inventario también habilita catálogo y movimientos manuales. |
| Oficina técnica | Solicitar, evaluar, planificar, asignar OT y reservar o liberar materiales de las OT asignadas. Gestionar franjas y dependencias de OT en preparación. |
| Operación | Iniciar la OT propia, consumir lo reservado, liberar remanentes y pasarla a control. |

La ausencia de permiso deniega la acción. Los datos de otra organización se excluyen de búsquedas, totales, historial y documentos individuales. Las sesiones y los límites de confianza se detallan en [Seguridad](../security/security-strategy.md).

El propietario administra los roles y puede delegar permisos de miembros, inventario, compras, OT, mantenimiento, planos y producción. Una membresía con solo el permiso `WORK_ORDERS_EXECUTE` ve sus OT asignadas. La API comprueba el permiso en cada operación. La [guía de roles y permisos](../development/rbac.md) describe la matriz aplicada y los estados de rechazo.

## 2. Materiales y cantidades

- SKU y código de depósito se recortan y normalizan a mayúsculas antes de comprobar su unicidad en una organización. Los códigos vacíos son inválidos.
- Una unidad por material. Aceptar cantidades positivas con hasta tres decimales dentro de `decimal(18,3)`. Rechazar fracciones si la unidad es indivisible. Transportar decimales como cadenas para evitar redondeos implícitos.
- Un saldo por organización, depósito y material. `disponible = físico − reservado` y `0 ≤ reservado ≤ físico`. Conciliar ambos valores con el [registro de movimientos](../database/conceptual-model.md).
- Entradas y salidas manuales requieren motivo. La salida libre solo afecta al disponible. Las correcciones se registran con movimientos compensatorios que respeten los mismos límites. Conservar el original.
- Reservar aparta unidades. Consumir descuenta la misma cantidad del físico y del reservado. Liberar solo disminuye el reservado. Ningún consumo o liberación supera el remanente de su reserva. Si falla una línea, falla la operación completa.

## 3. Orden de compra

Una OC pertenece a un proveedor. Cada línea identifica material, cantidad y precio unitario positivo. El MVP opera con ARS y dos decimales. Redondear el importe de cada línea a centavos, con mitades hacia arriba. El total es la suma de las líneas. La API lo compara con el límite vigente del aprobador.

| Origen | Destino | Condiciones y efecto |
| --- | --- | --- |
| Nueva | `BORRADOR` | Compras elige un proveedor de la empresa. Solo el borrador es editable. |
| `BORRADOR` | `PENDIENTE` | Compras envía al menos una línea válida. Congelar cantidades y precios. |
| `PENDIENTE` | `APROBADA` o `RECHAZADA` | Supervisión con permiso y límite suficiente, distinta del creador. Registrar actor y fecha. Exigir motivo al rechazar. |
| `APROBADA` o `PARCIAL` | `PARCIAL` o `RECIBIDA` | Depósito recibe en uno o varios renglones. Si queda alguna cantidad pendiente, queda parcial. Si todas llegan a cero, queda recibida. |
| `BORRADOR`, `PENDIENTE` o `APROBADA` | `CANCELADA` | Sin ingresos previos y con motivo. Compras puede cancelar su borrador. Supervisión puede cancelar una pendiente o aprobada. |

Una aprobación no mueve stock. En una recepción, validar la suma por línea contra su pendiente dentro de la transacción. Registrar comprobante, cantidades recibidas, entradas y nuevo estado juntos. Una OC rechazada, cancelada o recibida es terminal. En el MVP una recepción parcial no habilita anular el resto. Esa excepción requiere una regla posterior de cierre parcial.

## 4. Orden de trabajo

La reserva, el consumo y la liberación se registran por material y depósito. Reservar una OT intenta cubrir todos los faltantes en un solo commit. Si una línea carece de stock suficiente, se conservan las reservas anteriores y el detalle permite revisar el faltante.

| Origen | Destino | Responsable y condición |
| --- | --- | --- |
| Nueva | `SOLICITADA` | Oficina técnica identifica trabajo, prioridad y solicitante. |
| `SOLICITADA` | `EVALUADA` | Oficina técnica registra alcance y necesidades de material. |
| `EVALUADA` | `APROBADA` | Supervisión autoriza el trabajo. |
| `APROBADA` | `PLANIFICADA` | Oficina técnica define fechas ordenadas y hasta 50 líneas, una por material y depósito. Se admite trabajo sin materiales. |
| `PLANIFICADA` | `ASIGNADA` | Oficina técnica designa un operario con membresía y permiso vigentes. Solo en este estado se crean reservas. |
| `ASIGNADA` | `EN_EJECUCION` | El operario asignado inicia con los materiales requeridos reservados. Se habilita consumo explícito. |
| `EN_EJECUCION` | `EN_CONTROL` | El operario registra el resultado. Cada remanente debe consumirse o liberarse antes de cerrar. |
| `EN_CONTROL` | `EN_EJECUCION` | Supervisión indica el motivo de la corrección. Conservar el historial anterior. |
| `EN_CONTROL` | `CERRADA` | Supervisión registra conformidad y verifica cero reservas abiertas. |
| Cualquier estado anterior al primer inicio | `CANCELADA` | Supervisión indica el motivo. Liberar todas las reservas en el mismo commit. |

Las transiciones de estado se limitan a las listadas. `CERRADA` y `CANCELADA` son terminales. Para resolver un remanente detectado en control, devolver a ejecución. Vincular una revisión aprobada aumenta la versión y conserva el estado de la orden. [Reglas de vinculación](#7-planos-y-revisiones).

Si el operario pierde acceso con la OT asignada o en ejecución, supervisión puede reasignarla sin cambiar su estado. Verificar la versión de la OT y la membresía y permisos del sustituto. Incrementar la versión y registrar el cambio de responsable, conservando consumos y reservas. El operario anterior deja de poder ejecutar la OT. La lectura general requiere un permiso independiente.

Cada comando sobre una OT existente exige la versión esperada. El historial registra versión, origen, destino, actor, instante, nota y movimientos vinculados cuando corresponda. Una modificación simultánea sobre la misma versión obliga a releer la OT. Ver [secuencias de transacción](../architecture/sequences.md).

## 5. Comandos, respuestas y reintentos

Los comandos de OT, recepciones de compra y movimientos manuales reciben un `requestId` por intención del usuario. Al reintentar por pérdida de respuesta, conservar la clave y el contenido.

1. Validar entrada y autorización vigentes. Reclamar la clave por organización, actor y operación, asociada a la huella del destino y los datos normalizados.
2. Devolver el resultado confirmado si coincide la huella, antes de evaluar otra vez el estado o versión actual del documento. Rechazar cambios de contenido para la misma clave. Dos intentos idénticos simultáneos deben observar un solo efecto.
3. Para una intención nueva, evaluar los límites y el estado dentro de la transacción. Confirmar modificación, movimientos, historial aplicable, resultado y auditoría juntos. Un rollback no deja la clave consumida ni un éxito registrado.
4. Ante un conflicto, actualizar la vista y permitir una nueva decisión. Si se desconoce el resultado por un corte de red, reintentar con la clave original. Una nueva clave representa otra operación. Prevenir comprobantes duplicados con claves distintas requiere acordar una referencia externa única del proveedor.

| HTTP | Significado y tratamiento en la web |
| --- | --- |
| `200` / `201` | Éxito o creación. Mostrar la referencia confirmada. Un replay autorizado devuelve el resultado original. |
| `400` | Formato o cantidad inválida. Identificar el campo para corregirlo. |
| `401` | Sesión inválida o vencida. Limpiar estado privado y solicitar autenticación. |
| `403` / `404` | Denegar una acción sin permiso en la organización. Para objetos inexistentes o fuera del ámbito visible, responder igual con `404`. |
| `409` | Conflicto de estado, versión, duplicado, clave reutilizada con otra huella, sobreentrega o stock insuficiente. |
| `429` / `5xx` | Limitar reintentos o indicar indisponibilidad. Mostrar referencia de seguimiento sin detalles internos. |

La API de OT responde con un código de error y un identificador de correlación. La web distingue carga, lista vacía, rechazo, fallo recuperable y éxito. La respuesta de cada comando confirmado es un recibo con `id`, `version`, `status` y `requestId`. Para consultar el estado vigente, volver a pedir el detalle. [Esquemas y rutas](../api/work-orders.openapi.yaml).

## 6. Mantenimiento preventivo

Un activo tiene código, nombre y ubicación dentro de una organización. El código se normaliza a mayúsculas y es único por empresa. Cada activo admite planes preventivos. Un plan tiene título, instrucciones, prioridad, estado activo o pausado, intervalo de 1 a 3650 días y primer vencimiento.

- `MAINTENANCE_READ` permite consultar activos y planes. La lista permite buscar por código, nombre o ubicación. El detalle aplica el alcance de OT al consultar las intervenciones. Los listados de activos, planes e intervenciones usan páginas de hasta 25 filas.
- `MAINTENANCE_MANAGE` incluye lectura y permite crear activos, crear planes y pausarlos o reanudarlos. Para generar una OT se requiere también `WORK_ORDERS_PLAN`. La API evalúa estos permisos y la membresía de la empresa en cada petición.
- La fecha solicitada debe ser el próximo vencimiento del plan y ser igual o anterior al día actual en UTC. Las fechas válidas abarcan los años 1900 a 9999. Una generación atiende un vencimiento.
- La transacción vincula una única OT a la empresa, el plan y el vencimiento. La OT nace en `SOLICITADA` e identifica su origen preventivo. El siguiente vencimiento se calcula sumando el intervalo a la fecha atendida. Pausar o reanudar conserva la fecha pendiente.
- La repetición de un vencimiento confirmado devuelve la misma OT tras revalidar la autorización, incluso si la fecha siguiente ya avanzó o el plan fue pausado. Este identificador de negocio permanece estable incluso si dos miembros autorizados envían la misma intervención a la vez. Las demás acciones sobre la OT usan su versión y su `requestId`.
- La OT preventiva sigue la misma máquina de estados que una OT manual. Desde el activo pueden consultarse las intervenciones visibles, su estado actual y la conformidad cuando exista. Se conserva el origen aunque cambie el estado del plan.

La generación se ofrece bajo demanda. Las alertas y los trabajos programados se contemplan en la fase posterior. [ADR de recurrencia](../adr/0007-preventive-maintenance.md) · [Escenario de aceptación](../development/maintenance.md).

## 7. Planos y revisiones

- Cada plano lleva código normalizado y nombre en su empresa. El código admite hasta 64 caracteres y el nombre hasta 120. Un código puede repetirse en otras empresas.
- Cada revisión registra número, archivo PDF, tamaño, huella SHA-256, autor y fecha. Se acepta un PDF de hasta 2 MiB. La entidad de revisión guarda sus bytes en PostgreSQL y los listados devuelven metadatos.
- `DOCUMENTS_MANAGE` permite cargar revisiones y `DOCUMENTS_APPROVE` permite aprobarlas. Ambos incluyen `DOCUMENTS_READ`. La aprobación identifica a una persona distinta del autor. Después de confirmar una carga, el mismo `requestId` y contenido recuperan esa revisión con permiso vigente. La misma clave con otros bytes devuelve un conflicto.
- `WORK_ORDERS_PLAN` y `DOCUMENTS_READ` en conjunto permiten vincular una revisión aprobada a la OT en preparación, desde `SOLICITADA` hasta `ASIGNADA`. Cada OT puede conservar hasta 20 planos y una revisión por plano. La transacción suma una versión, guarda el evento y conserva el vínculo exacto. Las revisiones nuevas permanecen disponibles para otras OT.
- La descarga del catálogo requiere acceso al documento. Para una revisión pendiente se necesita permiso de gestión o aprobación. La descarga desde una orden visible se acota a la revisión vinculada. El operario dispone de los planos de la OT asignada con su permiso de ejecución vigente.
- Las descargas se sirven con nombre controlado por el servidor como adjuntos privados. El sistema revalida el acceso a cada solicitud. Las URLs y los bytes de trabajo quedan acotados a la sesión y empresa autorizadas. [Guía](../development/documents.md) · [ADR de revisiones](../adr/0008-drawing-revisions.md).

## 8. Franjas de producción y dependencias

- La agenda consulta activos y órdenes de la organización. Requiere `PRODUCTION_READ` y `WORK_ORDERS_READ`. La gestión requiere `PRODUCTION_MANAGE` y `WORK_ORDERS_PLAN`, y solo está habilitada para OT `PLANIFICADA` o `ASIGNADA`. La autorización también se verifica al reintentar.
- Cada orden tiene a lo sumo una franja vigente. Una OT preventiva conserva el equipo de origen. El inicio y el fin se envían como instantes UTC terminados en `Z`. El intervalo `[inicio, fin)` dura más de cero y como máximo siete días. Dos franjas del mismo activo pueden tocarse en sus extremos. El solapamiento genera conflicto.
- Cada OT admite hasta 20 dependencias directas únicas. Una predecesora debe pertenecer a la misma empresa y encontrarse vigente al agregarla. Se rechazan las relaciones consigo misma y los ciclos directos o indirectos. Cuando ambas OT de una relación tienen franja, el fin de la predecesora debe ser menor o igual al inicio de la sucesora. Se comprueba al agregar la dependencia y al cambiar cualquiera de las dos franjas.
- Los cambios reutilizan el contrato de OT con `requestId` y `expectedVersion`. Una transacción conserva el evento de OT y la auditoría, y serializa las modificaciones de producción de la misma empresa en PostgreSQL. Un conflicto deja intactos la franja anterior, la versión y el historial. Repetir una solicitud confirmada con los mismos datos devuelve el mismo recibo mientras el actor conserve permiso.
- La cancelación de la OT libera su franja vigente en la misma transacción. Las dependencias registradas se conservan. La precedencia ordena la agenda y el inicio de la OT sigue las reglas de asignación y stock. [Guía](../development/production.md) · [ADR](../adr/0009-production-scheduling.md).


## Operación web v1.0.0

- La bandeja deriva avisos del historial confirmado de OT. Los eventos de asignación, reasignación y cambios de franja conservan su destinatario. El usuario accede mientras tenga permiso de ejecución y siga asignado. La lectura conserva un acuse por empresa, evento y usuario.
- Puntualidad cuenta cierres de OT con franja vigente dentro del período. Un cierre a más tardar al fin de la franja suma un cierre puntual. Consumo suma movimientos de tipo `CONSUME` vinculados con la OT y el activo, agrupando material y unidad. Ambas consultas usan `[desde, hasta)` en UTC.
- La interfaz usa los mismos permisos por organización en escritorio y pantalla angosta. El artefacto de despliegue sirve la web junto a la API en el origen registrado. [Contrato](../api/operations.openapi.yaml) · [Base móvil](../architecture/mobile.md) · [Operación](../development/deployment.md).
