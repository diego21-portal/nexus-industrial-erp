# Secuencias críticas del MVP

Diseño previsto para [Compras, Inventario y Órdenes de trabajo](c4.md). Los mensajes entre módulos son llamadas internas del monolito. Los tres diagramas muestran un comando nuevo. Los reintentos siguen el contrato común.

## Contrato común

1. La API valida la entrada, la sesión, la membresía y el permiso sobre el recurso en la organización activa. Repite estos controles antes de devolver un resultado guardado.
2. En una transacción, reclama una clave única por `(organización, actor, operación, clave)` y guarda una huella del destino y los datos normalizados. Un segundo intento concurrente con la misma clave espera la resolución del primero.
3. Si ya hubo commit y la huella coincide, devuelve el resultado original sin ejecutar otra vez el comando. Si la huella difiere, devuelve `409`. Una intención nueva usa una clave nueva.
4. El cambio de negocio, sus movimientos, el historial aplicable, la auditoría y el resultado se confirman juntos. Un error antes del commit revierte todo, incluida la reclamación de la clave. Si se pierde la respuesta, el cliente reintenta con la misma clave.

## 1. Recibir una orden de compra

Una orden de compra (OC) aprobada tiene una línea de 10 unidades. Llegan 6 y, más tarde, 4. La cantidad pendiente se valida mientras la OC está bloqueada para evitar que dos entregas distintas superen lo comprado.

```mermaid
sequenceDiagram
    actor D as Depósito
    participant C as API de Compras
    participant I as Inventario
    participant P as PostgreSQL
    D->>C: Registrar entrega por OC y línea
    C->>P: Abrir transacción y reclamar clave
    C->>P: Bloquear OC y consultar líneas en la organización
    P-->>C: Estado y cantidades pendientes
    alt Estado incompatible o entrega excesiva
        C->>P: ROLLBACK
        C-->>D: Conflicto sin cambios de stock
    else Entrega admitida
        C->>P: Registrar recepción y sus líneas
        C->>I: Ingresar cantidades por material y depósito
        I->>P: Insertar movimientos y sumar al stock físico
        C->>P: Actualizar pendientes y estado de la OC
        C->>P: Guardar auditoría y resultado
        C->>P: COMMIT
        C-->>D: Devolver recepción y estado
    end
```

Tras la primera entrega, la OC queda `PARCIAL`. Repetir esa petición con la misma clave conserva 6 unidades y una recepción. La segunda entrega, con otra clave, deja 10 unidades y la OC `RECIBIDA`. Si falla una línea, se revierte la entrega completa.

## 2. Reservar material para dos órdenes de trabajo

Dos órdenes de trabajo (OT) en estado `ASIGNADA` compiten por el mismo material y depósito. Cada una pide 7 unidades. Hay 10 físicas y 0 reservadas. Se ilustra el caso en que A obtiene el saldo primero.

```mermaid
sequenceDiagram
    participant A as Transacción de OT A
    participant P as PostgreSQL
    participant B as Transacción de OT B
    par Solicitud A
        A->>P: Reclamar clave A y bloquear OT A asignada
    and Solicitud B
        B->>P: Reclamar clave B y bloquear OT B asignada
    end
    A->>P: Sumar 7 a reservado si disponible es al menos 7
    P-->>A: Una fila actualizada
    B->>P: Intentar la misma actualización condicional
    Note over B,P: B espera por la fila del saldo
    A->>P: Crear reserva, movimiento, auditoría y resultado
    A->>P: COMMIT
    P-->>B: Cero filas actualizadas con 3 disponibles
    B->>P: ROLLBACK
    Note over B: Conflicto por stock insuficiente
```

El cambio condicional compara y actualiza en una sola sentencia. Se propone probarlo en PostgreSQL con `READ COMMITTED` y conexiones independientes. La reserva solo afecta al stock reservado. Con varias líneas, bloquear los saldos en orden estable de organización, depósito y material. Si cualquier línea falla, revertir el conjunto.

## 3. Cambiar el estado de una OT

La interfaz envía la versión de la OT que vio el usuario. Una segunda decisión sobre esa misma versión debe detectar que la primera cambió la orden.

```mermaid
sequenceDiagram
    actor U as Usuario autorizado
    participant O as API de OT
    participant I as Inventario
    participant P as PostgreSQL
    U->>O: Solicitar transición con versión esperada
    O->>P: Abrir transacción y reclamar clave
    O->>P: Bloquear OT en la organización y leer versión
    O->>I: Consultar reservas pendientes de la OT
    I-->>O: Cantidades abiertas
    alt Versión obsoleta, transición inválida o cierre con reservas
        O->>P: ROLLBACK
        O-->>U: Conflicto y solicitud de actualización
    else Transición permitida
        opt Cancelación previa a la ejecución
            O->>I: Liberar todas las reservas abiertas
            I->>P: Actualizar reservas y saldos, registrar liberaciones
        end
        O->>P: Cambiar estado, incrementar versión y anexar historial
        O->>P: Guardar auditoría y resultado
        O->>P: COMMIT
        O-->>U: Devolver estado y nueva versión
    end
```

Toda reserva, liberación o consumo para una OT debe bloquear primero esa OT. Así se evita que una reserva llegue después de cancelarla. El consumo es un comando explícito en `EN_EJECUCION`. En la demo se consumen 6 de las 7 unidades reservadas y se libera 1 antes del control. Cerrar la OT deja 4 físicas, 0 reservadas y 4 disponibles.

Las transiciones permitidas se especifican en la [SRS](../requirements/SRS.md). La [conciliación de saldos](../database/conceptual-model.md) sirve como comprobación independiente al terminar la demo.
