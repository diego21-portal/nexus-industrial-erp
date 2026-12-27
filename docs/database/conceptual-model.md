# Modelo conceptual de datos

Modelo conceptual del MVP, mantenimiento preventivo, planos y producción. El esquema físico y las migraciones de PostgreSQL están en `apps/api/prisma`.

## Identidad y pertenencia

- Un usuario puede tener varias sesiones y pertenecer a varias organizaciones. Una membresía vincula exactamente un usuario y una organización. El par es único y mantiene su estado de acceso.
- Cada organización administra sus roles personalizados. Una membresía activa puede tener un rol personalizado de esa empresa. El rol declara permisos de un catálogo común. El propietario tiene su propia membresía con permisos fijos.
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
    OT ||--o{ LINEA_OT : planifica
    MATERIAL ||--o{ LINEA_OT : requiere
    DEPOSITO ||--o{ LINEA_OT : abastece
    LINEA_OT |o--o{ RESERVA : solicita
    OT ||--|{ HISTORIAL_OT : conserva
    HISTORIAL_OT |o--o{ MOVIMIENTO : origina
    HISTORIAL_OT ||--|| AUDITORIA_OT : vincula
    MEMBRESIA ||--o{ HISTORIAL_OT : ejecuta
```

Cada línea de recepción referencia un único ingreso. Una restricción única impide vincular el mismo movimiento a dos líneas de recepción. Una reserva de OT enlaza la línea que planificó el insumo y sus movimientos enlazan el evento de OT correspondiente. Las reservas internas anteriores a v0.6.0 conservan su origen histórico.

| Entidad | Reglas que debe preservar |
| --- | --- |
| Material y depósito | SKU normalizado único por organización. Código de depósito único por organización. Una unidad de medida por material, sin conversiones en el MVP. |
| OC y líneas | Un proveedor por OC. Cada línea fija material y cantidad solicitada positiva. Solo un borrador puede prepararse sin líneas. Conservar decisiones de aprobación con actor y fecha. |
| Recepción | Debe corresponder a una OC habilitada. Cada renglón indica línea de esa misma OC, depósito destino y cantidad positiva. El acumulado confirmado por línea nunca supera lo pedido. |
| OT e historial | La OT guarda estado actual, responsable cuando corresponda y versión. Conservar cada cambio con versión única por OT, origen, destino, actor, fecha y motivo cuando corresponda. |
| Reserva | Afecta a una posición de saldo y puede corresponder a una línea de OT. Tiene una cantidad inicial positiva y un remanente entre cero y esa cantidad. |
| Auditoría | Registra organización, actor, acción e instante. La auditoría de OT enlaza su evento, que identifica la orden, la versión y los movimientos. |
| Idempotencia | Unicidad por organización, actor, operación y clave. Conservar huella de la solicitud y resultado mínimo para reconocer reintentos autorizados. |

## Activos y mantenimiento preventivo

```mermaid
erDiagram
    ORGANIZACION ||--o{ ACTIVO : registra
    ACTIVO ||--o{ PLAN_PREVENTIVO : programa
    PLAN_PREVENTIVO |o--o{ OT : genera
    ACTIVO |o--o{ OT : contextualiza
    OT ||--|{ HISTORIAL_OT : conserva
```

El vencimiento generado identifica la intervención dentro de un plan y una empresa. La unicidad de ese vínculo impide duplicar la OT ante solicitudes simultáneas. Una OT manual deja el origen preventivo vacío. Las claves compuestas vinculan la orden con su plan y el plan con su activo dentro de la misma empresa. El historial del activo combina la fecha de origen con el estado vigente de la OT y el evento de cierre, cuando existe.

El próximo vencimiento se mantiene como fecha de calendario. Al generar, se escribe la OT y se avanza la fecha del plan en la misma transacción. La pausa conserva la fecha para reanudar el recorrido desde allí. [Reglas de mantenimiento](../requirements/SRS.md#6-mantenimiento-preventivo) · [ADR de recurrencia](../adr/0007-preventive-maintenance.md).

## Planos y revisiones

```mermaid
erDiagram
    ORGANIZACION ||--o{ PLANO : registra
    PLANO ||--o{ REVISION : versiona
    MEMBRESIA ||--o{ REVISION : carga
    MEMBRESIA |o--o{ REVISION : aprueba
    OT ||--o{ PLANO_VINCULADO : utiliza
    REVISION ||--o{ PLANO_VINCULADO : identifica
    HISTORIAL_OT ||--o| PLANO_VINCULADO : registra
```

Cada plano conserva un código normalizado único en la empresa. Cada revisión fija los bytes, su tamaño y su huella. El número de revisión es único por plano. Al aprobar, se guardan la fecha y una membresía distinta de quien cargó el archivo.

La relación de OT almacena el identificador de la revisión exacta. Las claves compuestas preservan empresa, plano y orden. Hay una sola fila por plano y OT, incluso si después se aprueban más revisiones. El evento del vínculo forma parte del historial de la orden y se confirma en la misma transacción. [ADR de revisiones](../adr/0008-drawing-revisions.md).

## Franjas y dependencias de producción

```mermaid
erDiagram
    ACTIVO ||--o{ FRANJA_PRODUCCION : reserva
    OT ||--o| FRANJA_PRODUCCION : programa
    OT ||--o{ DEPENDENCIA_OT : tiene
    OT ||--o{ DEPENDENCIA_OT : precede
```

`production_bookings` guarda por empresa una fila por orden con el activo, los extremos UTC y el instante de liberación cuando corresponde. `production_dependencies` vincula una OT con otra predecesora de la misma empresa. Las claves compuestas impiden mezclar empresas y una restricción local impide el vínculo consigo misma.

La API serializa las escrituras de producción por empresa con un bloqueo transaccional en PostgreSQL. Comprueba solapamientos de los intervalos semiabiertos, detecta ciclos mediante una consulta recursiva y valida la precedencia cuando ambas franjas están vigentes. La modificación de datos, la versión de la OT y su evento se confirman juntos. [ADR de producción](../adr/0009-production-scheduling.md).

## Claves y aislamiento

Los identificadores internos usan UUID. Las claves compuestas acotan las relaciones a una organización. Una línea de OT identifica orden, material y depósito. Una reserva vinculada a OT referencia esa línea con `(organization_id, work_order_id, material_id, warehouse_id)`. El saldo se identifica por organización, material y depósito.

Las líneas de recepción llevan la OC en sus referencias para impedir mezclar líneas de órdenes distintas de una misma empresa. Las referencias a membresías permiten conservar actor y asignación históricos tras una revocación.

El rol de aplicación tiene permisos acotados sobre las tablas y columnas de negocio. Otro rol aplica migraciones. El ensayo de RLS con Prisma y conexiones reutilizadas usa tablas de prueba. [ADR de aislamiento](../adr/0004-tenancy.md).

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

Los índices sostienen las búsquedas por empresa y fecha en el Kardex, empresa y orden en las reservas y empresa y línea de OC en las recepciones. Los listados de OT tienen índices por empresa y por empresa y operario asignado, ambos con orden por fecha e identificador. [Medición de v0.6.0](../testing/v0.6.0.md).

Para cada organización, depósito y material, partir de cero y registrar el saldo inicial como entrada si lo hubiera. Comparar la suma de los cambios físicos con el físico actual. Comparar la suma de los cambios reservados con el reservado actual y con los remanentes de las reservas. Ante diferencias, identificar documentos y movimientos afectados antes de corregir. La [demo de aceptación](../testing/testing-strategy.md) debe terminar con las tres comprobaciones consistentes.

## Extensiones futuras

Lotes y números de serie modificarían la granularidad del stock. El almacenamiento de objetos podrá evaluarse para volúmenes de planos superiores a los del entorno de demostración. Estas relaciones se diseñarán al abordar cada flujo.
