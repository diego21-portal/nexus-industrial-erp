# Modelo conceptual de datos

Propuesta para el MVP. El modelo describe qué relaciones y reglas deben sobrevivir a cambios en la aplicación. El esquema físico y las migraciones se diseñarán desde `apps/api/prisma` en las entregas correspondientes.

## Identidad y pertenencia

- Un usuario puede tener varias sesiones y pertenecer a varias organizaciones. Una membresía vincula exactamente un usuario y una organización. El par es único y mantiene su estado de acceso.
- Cada organización administra sus roles. Las membresías reciben roles de su organización mediante una relación muchos a muchos. Cada rol obtiene permisos de un catálogo común mediante otra relación muchos a muchos.
- Una sesión identifica al usuario. Para cada operación empresarial se comprueba que la membresía siga activa y tenga permiso en la organización elegida.

## Compras, inventario y trabajo

Diagrama de una sola organización. El saldo reúne un material y un depósito. Puede existir con cantidad cero y acumular movimientos a lo largo del tiempo.

```mermaid
erDiagram
    PROVEEDOR ||--o{ OC : suministra
    OC ||--o{ LINEA_OC : incluye
    OC ||--o{ RECEPCION : recibe
    RECEPCION ||--|{ LINEA_RECEPCION : detalla
    LINEA_OC ||--o{ LINEA_RECEPCION : satisface
    LINEA_RECEPCION |o--|| MOVIMIENTO : origina
    MATERIAL ||--o{ LINEA_OC : identifica
    MATERIAL ||--o{ SALDO : integra
    DEPOSITO ||--o{ SALDO : almacena
    SALDO ||--o{ MOVIMIENTO : registra
    SALDO ||--o{ RESERVA : respalda
    OT ||--o{ RESERVA : solicita
    OT ||--|{ HISTORIAL_OT : conserva
    MEMBRESIA ||--o{ HISTORIAL_OT : ejecuta
```

Cada línea de recepción origina exactamente un ingreso. Una referencia única desde el movimiento a la línea impide duplicarlo. Los movimientos ajenos a compras, como una reserva, carecen de esa referencia.

| Entidad | Reglas que debe preservar |
| --- | --- |
| Material y depósito | SKU normalizado único por organización. Código de depósito único por organización. Una unidad de medida por material, sin conversiones en el MVP. |
| OC y líneas | Un proveedor por OC. Cada línea fija material y cantidad solicitada positiva. Solo un borrador puede prepararse sin líneas. Conservar decisiones de aprobación con actor y fecha. |
| Recepción | Debe corresponder a una OC habilitada. Cada renglón indica línea de esa misma OC, depósito destino y cantidad positiva. El acumulado confirmado por línea nunca supera lo pedido. |
| OT e historial | La OT guarda estado actual, responsable cuando corresponda y versión. Conservar cada cambio con versión única por OT, origen, destino, actor, fecha y motivo cuando corresponda. |
| Reserva | Vincula una OT con un saldo. Cantidad inicial positiva, consumo y liberación acumulados no negativos. La suma de ambos nunca supera la reserva inicial. |
| Auditoría | Registrar organización, actor, acción, entidad, instante y correlación de cada cambio confirmado. El historial de una OT explica su evolución. La auditoría permite revisar acciones de distintos módulos. |
| Idempotencia | Unicidad por organización, actor, operación y clave. Conservar huella de la solicitud y resultado mínimo para reconocer reintentos autorizados. |

## Claves y aislamiento

Propuesta de identificadores internos UUID. Cada entidad de negocio incluye `organization_id` obligatorio y una clave candidata `(organization_id, id)`. Usar referencias compuestas en las relaciones internas. Por ejemplo, una reserva referencia tanto `(organization_id, work_order_id)` como `(organization_id, balance_id)`. Si la OT y el saldo pertenecen a empresas distintas, una de las referencias debe fallar.

En las líneas de recepción conviene compartir también la OC en ambas referencias para impedir mezclar líneas de órdenes distintas de la misma empresa. Validar que el material de la línea coincida con el del saldo destino. Conservar las referencias históricas al desactivar materiales, depósitos o membresías.

El rol de aplicación tendrá permisos de operación acotados. Otro rol aplicará migraciones. RLS queda sujeto a una prueba de aislamiento con Prisma, contexto por transacción, conexiones reutilizadas y el rol real de la API.

## Saldos y movimientos

Usar cantidades exactas `decimal(18,3)` y rechazar entradas con más de tres decimales antes de persistirlas. Para unidades indivisibles exigir valores enteros. El saldo es único por `(organization_id, warehouse_id, material_id)`. Aplicar en la base `0 ≤ reservado ≤ físico` y calcular `disponible = físico − reservado`.

Cada movimiento registra cantidades con signo para reconstruir el saldo. Para una cantidad positiva `q` se esperan estos cambios.

| Operación | Cambio físico | Cambio reservado | Condición |
| --- | ---: | ---: | --- |
| Entrada | +q | 0 | Origen válido y trazable |
| Salida libre | −q | 0 | Disponible ≥ q |
| Reserva | 0 | +q | OT asignada y disponible ≥ q |
| Consumo de reserva | −q | −q | OT en ejecución y remanente de la reserva ≥ q |
| Liberación | 0 | −q | Remanente de la reserva ≥ q |

Las reservas, consumos y liberaciones referencian la reserva concreta. Un consumo reduce simultáneamente ambos saldos. Una liberación devuelve disponibilidad sin ingresar material físico. Cerrar una OT requiere remanente cero en todas sus reservas.

Las restricciones de fila cubren límites locales. Las [transacciones de negocio](../architecture/sequences.md) coordinan las reglas entre filas, como la suma de entregas o la cancelación de una OT. Documentos, movimientos, saldos, historial y auditoría se confirman en la misma transacción según corresponda. Las correcciones deberán generar movimientos compensatorios trazables.

## Índices y conciliación

Además de las claves únicas, evaluar índices por organización y saldo con fecha e identificador para el Kardex, por organización y OT para reservas, y por organización y línea de OC para recepciones. Medir consultas y costo de escritura con datos representativos antes de agregar índices adicionales.

Para cada organización, depósito y material, partir de cero y registrar el saldo inicial como entrada si lo hubiera. Comparar la suma de los cambios físicos con el físico actual. Comparar la suma de los cambios reservados con el reservado actual y con los remanentes de las reservas. Ante diferencias, identificar documentos y movimientos afectados antes de corregir. La [demo de aceptación](../testing/testing-strategy.md) debe terminar con las tres comprobaciones consistentes.

## Extensiones futuras

Lotes y números de serie modificarían la granularidad del stock. CMMS asociaría activos y planes con OT. Documentación vincularía cada OT con la revisión exacta utilizada. Planificación añadiría dependencias y asignaciones de recursos. Estas relaciones se diseñarán al abordar cada flujo.
