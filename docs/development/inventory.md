# Inventario y Kardex

Después de ejecutar `pnpm db:migrate`, iniciá sesión y elegí una organización con acceso a Inventario. Creá un material con SKU `ROD-001`, unidad `unidad` y cantidades enteras. Creá el depósito `CENTRAL`. Registrá una entrada de `10` y una salida de `2`, ambas con motivo. Saldos muestra `8` disponibles. Kardex conserva los dos movimientos del ejemplo. Para corregir una cantidad, registrá un movimiento compensatorio.

El propietario puede delegar la consulta con `INVENTORY_READ` o la operación del depósito con `INVENTORY_MANAGE`. La API comprueba la membresía vigente en la organización de la ruta antes de leer o modificar inventario. [Roles y permisos](rbac.md).

## Contrato HTTP

Las rutas usan `/api/organizations/:organizationId/inventory` como base. Requieren una sesión y las escrituras validan origen y CSRF. [Contrato de identidad](identity.md#contrato-http).

| Operación | Datos |
| --- | --- |
| `GET /materials` | Materiales de la empresa. Cada uno incluye `id`, `sku`, `name`, `unit` e `isDivisible`. |
| `POST /materials` | Crea un material con `sku`, `name`, `unit` e `isDivisible`. |
| `GET /warehouses` | Depósitos de la empresa. Cada uno incluye `id`, `code` y `name`. |
| `POST /warehouses` | Crea un depósito con `code` y `name`. |
| `GET /balances` | Saldos por material y depósito con `physical`, `reserved` y `available`. Desde v0.6.0, `?page=1` devuelve hasta 25 posiciones. Sin `page`, devuelve el listado completo. |
| `GET /movements` | Hasta 50 movimientos recientes. Cada uno conserva tipo, cantidad, variaciones de saldo, referencias, actor y fecha. |
| `POST /movements` | Registra un `IN` o `OUT` con `materialId`, `warehouseId`, `kind`, `quantity`, `reason` y `requestId`. |

Enviá cantidades positivas como cadenas con hasta 15 dígitos enteros y tres decimales con punto. Los materiales indivisibles requieren cantidades enteras. El SKU y el código de depósito admiten hasta 64 caracteres, se recortan, se convierten a mayúsculas y son únicos en su organización. Los nombres admiten hasta 120 caracteres, y la unidad hasta 32. Los movimientos manuales requieren un motivo de hasta 500 caracteres.

El `requestId` es un UUID que identifica la operación por organización y usuario. Un reintento con el mismo ID y los mismos datos recupera el movimiento guardado. Reusar el ID con otros datos devuelve `409`. Una salida superior a lo disponible también devuelve `409`.

## Integridad y concurrencia

El saldo y su movimiento se confirman en la misma transacción. Inventario coordina las escrituras que compiten por el mismo saldo con un bloqueo de fila. La restricción en PostgreSQL mantiene `0 ≤ reservado ≤ físico`, y el disponible se calcula como físico menos reservado. El rol de la API puede insertar y consultar Kardex. Las referencias de material, depósito y reserva se validan mediante claves compuestas que incluyen la empresa. [Aislamiento de transacciones de PostgreSQL](https://www.postgresql.org/docs/18/transaction-iso.html).

El servicio interno permite reservar, consumir y liberar. El consumo reduce físico y reservado. La liberación reduce reservado. Ambos respetan el remanente de la reserva. Desde v0.6.0 las OT llaman al servicio de Inventario dentro de la misma transacción que cambia su versión. Cada movimiento generado por una OT conserva su vínculo con la reserva y el evento de historial de origen. La referencia Kardex aparece en ambas vistas. [Ciclo de OT](../requirements/SRS.md#4-orden-de-trabajo) · [Demo](../demo/README.md).

Con el build y las migraciones listos en PostgreSQL descartable, ejecutá `pnpm --filter @nexus/api test:inventory` con `NEXUS_IDENTITY_TEST_DB=disposable` y las URLs de ambos roles. La prueba verifica catálogo y aislamiento, concilia el saldo con Kardex y sincroniza dos transacciones en conexiones independientes para disputar las últimas unidades. [Criterios QA-04 a QA-06](../testing/testing-strategy.md).
