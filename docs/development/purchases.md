# Compras · v0.5.0

Ejecutá `pnpm db:migrate` y elegí una organización. Usá cuentas sintéticas distintas para preparar la orden, decidir su aprobación y registrar la recepción. El propietario puede asignar permisos de Compras y un límite de aprobación a cada persona. Creá un proveedor y una orden por 10 unidades de un material del catálogo. Enviá la orden, aprobala desde otra cuenta autorizada y registrá dos entregas de 6 y 4 unidades. Consultá Inventario para verificar el saldo y las dos entradas del Kardex. [Roles y permisos](rbac.md).

El monto de esta entrega se expresa en ARS. Cada línea usa una cantidad de hasta tres decimales y un precio unitario de hasta dos. Se redondea el importe de cada línea a centavos, con mitades hacia arriba, y se suman los importes para obtener el total de la orden. Los importes y cantidades viajan como cadenas decimales.

## Estados

| Estado actual | Acción y resultado |
| --- | --- |
| Borrador | La persona creadora con permiso de gestión puede editar o cancelar con motivo. Una persona con permiso de gestión de compras puede enviarlo con al menos una línea. |
| Pendiente | Supervisión puede aprobar o rechazar, con un límite igual o superior al total. El rechazo requiere un motivo. Supervisión puede cancelar con motivo. |
| Aprobada | Depósito puede recibir. Supervisión puede cancelar con motivo mientras siga aprobada. |
| Parcial | Depósito puede seguir recibiendo cantidades pendientes. |
| Recibida, rechazada o cancelada | Son estados terminales. |

La persona que creó la orden requiere a otra persona para aprobarla o rechazarla. La aprobación registra actor y fecha, y el stock se actualiza cuando se recibe mercadería.

## Rutas HTTP

La base es `/api/organizations/:organizationId/purchases`. Cada operación comprueba sesión, membresía y permiso de la empresa. Las escrituras requieren protección CSRF. [Contrato de identidad](identity.md#contrato-http).

| Ruta | Operación |
| --- | --- |
| `GET /catalog` | Materiales y depósitos utilizables por compras. |
| `GET /suppliers`, `POST /suppliers` | Consulta y alta de proveedores con `code` y `name`. |
| `GET /orders`, `GET /orders/:id` | Lista y detalle, con líneas, recepciones e historial en el detalle. |
| `POST /orders`, `PUT /orders/:id` | Alta y edición de borrador con `supplierId` y líneas de `materialId`, `quantity` y `unitPrice`. |
| `POST /orders/:id/submit`, `POST /orders/:id/approve` | Envío a supervisión y aprobación. |
| `POST /orders/:id/reject`, `POST /orders/:id/cancel` | Rechazo y cancelación. Enviá `reason`. |
| `POST /orders/:id/receive` | Recepción con `warehouseId`, `reference`, `requestId` y líneas de `orderLineId` y `quantity`. |
| `GET /approval-limits`, `PUT /approval-limits/:userId` | Consulta y asignación de `maxAmount` por el propietario. |

## Recepción y reintentos

Usá un UUID de solicitud por recepción. Si se pierde la respuesta, reenviá el mismo UUID con la misma orden, depósito, comprobante y cantidades. El servidor devuelve la recepción confirmada y comprueba los permisos vigentes antes de recuperarla. Reutilizar el UUID con un contenido distinto devuelve `409`. Cada recepción usa un depósito y puede incluir varias líneas.

PostgreSQL bloquea la orden mientras se comprueban las cantidades pendientes. El comprobante, sus líneas, los ingresos del Kardex y el nuevo estado se confirman juntos. El ingreso de inventario usa la misma transacción de Compras. Los saldos se bloquean en orden de material cuando una recepción incluye varias posiciones, para que dos órdenes sigan el mismo orden de bloqueo. [Bloqueos de PostgreSQL](https://www.postgresql.org/docs/18/explicit-locking.html).

Con las migraciones aplicadas en un PostgreSQL descartable, ejecutá `pnpm --filter @nexus/api test:purchases` con `NEXUS_IDENTITY_TEST_DB=disposable` y ambas URLs de base. La prueba cubre límites de aprobación, aislamiento, reintentos, competencia por el remanente y rollback justo antes del commit. [Criterios QA-07 y QA-08](../testing/testing-strategy.md).
