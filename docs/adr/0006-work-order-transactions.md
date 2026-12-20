# ADR 0006 · Versiones, reservas y reintentos de órdenes de trabajo

**Estado** · Implementado en la candidata v0.6.0.

## Contexto

Una orden de trabajo (OT) puede reservar varias líneas de stock, compartir un material con otras OT y recibir dos comandos al mismo tiempo. También se puede perder la respuesta después del commit. La misma decisión debe tener un resultado verificable al reintentar, con los permisos vigentes y sin duplicar inventario.

## Alternativas

La versión esperada detecta decisiones simultáneas sobre una OT. Para resolver la pérdida de una respuesta también hace falta reconocer y recuperar el resultado anterior. Una tabla general de solicitudes podría guardar recibos de varios módulos. El historial de OT ya necesita una fila inmutable por cambio, por lo que esa fila puede cumplir ambas funciones en este módulo.

## Decisión

1. Abrir una transacción `READ COMMITTED` para cada escritura. Comprobar y bloquear en modo compartido la membresía y el rol del actor. Serializar la clave `(organizationId, actorUserId, action, requestId)` con un bloqueo asesor transaccional. La restricción única de PostgreSQL respalda la unicidad de la clave.
2. Para una OT existente, acotar la consulta a la organización y al alcance del actor y bloquear la fila. Comprobar el permiso de la acción y la asignación vigente antes de devolver un recibo guardado. En un reintento válido, devolver el resultado de ese evento. Rechazar una clave reutilizada con contenido diferente.
3. Para una intención nueva, validar la versión esperada, el estado y el actor. Incrementar la versión y anexar el evento. Los saldos de las líneas se bloquean en orden estable por depósito y material. Inventario valida el remanente y aplica cambios condicionales de saldo dentro de la misma transacción.
4. Una referencia al evento de OT reúne los movimientos de la operación y el evento de auditoría. La transacción confirma el resultado completo o revierte todos sus efectos. PostgreSQL conserva la secuencia de versiones y acota las relaciones por organización. [Secuencias](../architecture/sequences.md) · [Modelo conceptual](../database/conceptual-model.md).

## Consecuencias

- Un comando nuevo con versión obsoleta recibe un conflicto. La web vuelve a leer la OT. Si el resultado es incierto por pérdida de red, la web puede repetir el mismo cuerpo y `requestId`.
- Reservar afecta a todos los pendientes juntos. Si una posición carece de unidades, la operación reporta el conflicto y conserva los saldos previos. La cancelación libera todos los remanentes antes del primer inicio. En ejecución, consumir o liberar requiere la reserva de esa OT.
- Las lecturas usan una instantánea `REPEATABLE READ` y filtran por organización. Las OT se listan de a 25. El historial completo de una OT se consulta en su detalle.
- Las pruebas de concurrencia usan conexiones separadas y una barrera de sincronización. Los casos QA-06, QA-09 y QA-10 verifican la exclusión mutua, la versión y el rollback del conjunto. [Evidencia de la versión](../testing/v0.6.0.md).
