# SRS · Comportamiento del MVP

Especificación propuesta para v0.6.0. Las reglas de negocio siguientes permiten diseñar contratos y pruebas. Los nombres de rutas, esquema físico y tiempos de sesión se fijarán durante la implementación. Ver [requisitos funcionales](functional-requirements.md) y [calidad](non-functional-requirements.md).

## 1. Identidad y autorización

La identidad es global. El usuario elige una organización entre sus membresías activas. La API vuelve a comprobar sesión, pertenencia, permiso y alcance del objeto para cada operación, incluido recuperar un resultado previo. Un cambio de empresa cancela o descarta las consultas anteriores y limpia formularios y cachés de la vista.

Los perfiles de demo agrupan permisos que concede una membresía. Administrar miembros no otorga por sí solo capacidad para aprobar o recibir. Para las pruebas se proponen estas responsabilidades.

| Perfil | Acciones dentro de la organización |
| --- | --- |
| Administración | Mantener membresías, roles y límites de aprobación. Revocar accesos. |
| Compras | Mantener proveedores, crear y enviar OC, cancelar borradores propios. |
| Supervisión | Aprobar o rechazar OC dentro de su límite y cancelar OC sin ingresos. Aprobar, controlar, devolver, reasignar, cerrar o cancelar OT y consultar auditoría. |
| Depósito | Mantener materiales y depósitos, ingresar, retirar, recibir y consultar movimientos. |
| Oficina técnica | Solicitar, evaluar, planificar, asignar OT y reservar o liberar materiales de las OT asignadas. |
| Operación | Iniciar la OT propia, consumir lo reservado, liberar remanentes y pasarla a control. |

La ausencia de permiso deniega la acción. Los datos de otra organización se excluyen de búsquedas, totales, historial y documentos individuales. Las sesiones y los límites de confianza se detallan en [Seguridad](../security/security-strategy.md).

En v0.3.0, el propietario conserva la administración de roles. Puede asignar, a un miembro vigente, un rol para leer el equipo o para gestionar miembros básicos de esa empresa. Se vuelve a comprobar el permiso en cada operación. La [guía de roles y permisos](../development/rbac.md) describe la matriz aplicada y los estados de rechazo.

## 2. Materiales y cantidades

- SKU y código de depósito se recortan y normalizan a mayúsculas antes de comprobar su unicidad en una organización. Los códigos vacíos son inválidos.
- Una unidad por material. Aceptar cantidades positivas con hasta tres decimales dentro de `decimal(18,3)`. Rechazar fracciones si la unidad es indivisible. Transportar decimales como cadenas para evitar redondeos implícitos.
- Un saldo por organización, depósito y material. `disponible = físico − reservado` y `0 ≤ reservado ≤ físico`. Conciliar ambos valores con el [registro de movimientos](../database/conceptual-model.md).
- Entradas y salidas manuales requieren motivo. La salida libre solo afecta al disponible. Las correcciones se registran con movimientos compensatorios que respeten los mismos límites. Conservar el original.
- Reservar aparta unidades. Consumir descuenta la misma cantidad del físico y del reservado. Liberar solo disminuye el reservado. Ningún consumo o liberación supera el remanente de su reserva. Si falla una línea, falla la operación completa.

## 3. Orden de compra

Una OC pertenece a un proveedor. Cada línea identifica material, cantidad y precio unitario positivo. Para la demo se propone una moneda por organización con dos decimales. Redondear el importe de cada línea a centavos, con mitades hacia arriba. El total es la suma de las líneas. Se comparará con el límite vigente del aprobador en esa moneda.

| Origen | Destino | Condiciones y efecto |
| --- | --- | --- |
| Nueva | `BORRADOR` | Compras elige un proveedor de la empresa. Solo el borrador es editable. |
| `BORRADOR` | `PENDIENTE` | Compras envía al menos una línea válida. Congelar cantidades y precios. |
| `PENDIENTE` | `APROBADA` o `RECHAZADA` | Supervisión con permiso y límite suficiente, distinta del creador. Registrar actor y fecha. Exigir motivo al rechazar. |
| `APROBADA` o `PARCIAL` | `PARCIAL` o `RECIBIDA` | Depósito recibe en uno o varios renglones. Si queda alguna cantidad pendiente, queda parcial. Si todas llegan a cero, queda recibida. |
| `BORRADOR`, `PENDIENTE` o `APROBADA` | `CANCELADA` | Sin ingresos previos y con motivo. Compras puede cancelar su borrador. Supervisión puede cancelar una pendiente o aprobada. |

Una aprobación no mueve stock. En una recepción, validar la suma por línea contra su pendiente dentro de la transacción. Registrar comprobante, cantidades recibidas, entradas y nuevo estado juntos. Una OC rechazada, cancelada o recibida es terminal. En el MVP una recepción parcial no habilita anular el resto. Esa excepción requiere una regla posterior de cierre parcial.

## 4. Orden de trabajo

| Origen | Destino | Responsable y condición |
| --- | --- | --- |
| Nueva | `SOLICITADA` | Oficina técnica identifica trabajo, prioridad y solicitante. |
| `SOLICITADA` | `EVALUADA` | Oficina técnica registra alcance y necesidades de material. |
| `EVALUADA` | `APROBADA` | Supervisión autoriza el trabajo. |
| `APROBADA` | `PLANIFICADA` | Oficina técnica define fechas ordenadas y materiales requeridos. Se admite trabajo sin materiales. |
| `PLANIFICADA` | `ASIGNADA` | Oficina técnica designa un operario con membresía y permiso vigentes. Solo en este estado se crean reservas. |
| `ASIGNADA` | `EN_EJECUCION` | El operario asignado inicia con los materiales requeridos reservados. Se habilita consumo explícito. |
| `EN_EJECUCION` | `EN_CONTROL` | El operario registra el resultado. Cada remanente debe consumirse o liberarse antes de cerrar. |
| `EN_CONTROL` | `EN_EJECUCION` | Supervisión indica el motivo de la corrección. Conservar el historial anterior. |
| `EN_CONTROL` | `CERRADA` | Supervisión registra conformidad y verifica cero reservas abiertas. |
| Cualquier estado anterior al primer inicio | `CANCELADA` | Supervisión indica el motivo. Liberar todas las reservas en el mismo commit. |

No se aceptan transiciones distintas a las listadas. `CERRADA` y `CANCELADA` son terminales. Para resolver un remanente detectado en control, devolver a ejecución.

Si el operario pierde acceso con la OT asignada o en ejecución, supervisión puede reasignarla sin cambiar su estado. Verificar la versión de la OT y la membresía y permisos del sustituto. Incrementar la versión y registrar el cambio de responsable, conservando consumos y reservas. El operario anterior pierde el acceso al trabajo.

Cada transición exige la versión esperada y registra origen, destino, actor, instante y motivo aplicable. Una modificación simultánea sobre la misma versión obliga a releer la OT. Ver [secuencias de transacción](../architecture/sequences.md).

## 5. Comandos, respuestas y reintentos

Los comandos que crean movimientos, transiciones o recepciones reciben una clave de idempotencia por intención del usuario. Al reintentar por pérdida de respuesta, conservar la clave y el contenido.

1. Validar entrada y autorización vigentes. Reclamar la clave por organización, actor y operación, asociada a la huella del destino y los datos normalizados.
2. Devolver el resultado confirmado si coincide la huella, antes de evaluar otra vez el estado o versión actual del documento. Rechazar cambios de contenido para la misma clave. Dos intentos idénticos simultáneos deben observar un solo efecto.
3. Para una intención nueva, evaluar los límites y el estado dentro de la transacción. Confirmar modificación, movimientos, historial aplicable, resultado y auditoría juntos. Un rollback no deja la clave consumida ni un éxito registrado.
4. Ante un conflicto, actualizar la vista y permitir una nueva decisión. Si se desconoce el resultado por un corte de red, reintentar con la clave original. Una nueva clave representa otra operación. Prevenir comprobantes duplicados con claves distintas requiere acordar una referencia externa única del proveedor.

| HTTP propuesto | Significado y tratamiento en la web |
| --- | --- |
| `200` / `201` | Éxito o creación. Mostrar la referencia confirmada. Un replay autorizado devuelve el resultado original. |
| `400` | Formato o cantidad inválida. Identificar el campo para corregirlo. |
| `401` | Sesión inválida o vencida. Limpiar estado privado y solicitar autenticación. |
| `403` / `404` | Denegar una acción sin permiso en la organización. Para objetos inexistentes o fuera del ámbito visible, responder igual con `404`. |
| `409` | Conflicto de estado, versión, duplicado, clave reutilizada con otra huella, sobreentrega o stock insuficiente. |
| `429` / `5xx` | Limitar reintentos o indicar indisponibilidad. Mostrar referencia de seguimiento sin detalles internos. |

La API usará un código de error estable y un identificador de correlación. La web podrá traducirlo y distinguir carga, lista vacía, rechazo, fallo recuperable y éxito. Los contratos concretos se versionarán en OpenAPI.
