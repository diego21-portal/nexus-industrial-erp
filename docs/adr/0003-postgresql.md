# ADR 0003 · PostgreSQL e historial de movimientos

**Estado** · Implementado con PostgreSQL y Prisma. [Versiones verificadas](../development/local-setup.md#versiones-y-requisitos).

## Contexto y alternativas

Un saldo editable por sí solo no explica por qué faltan unidades. Calcularlo sumando todos los movimientos para cada solicitud exige resolver el costo de lectura y la serialización de reservas. Un almacén documental también requeriría coordinar referencias y transacciones entre órdenes, saldos e historial.

## Decisión

Usar PostgreSQL como fuente de verdad. Conservar el historial de movimientos y un saldo por material y depósito, actualizados en la misma transacción. Reforzar límites con restricciones, unicidad y claves compuestas por organización. El [modelo conceptual](../database/conceptual-model.md) fija los invariantes.

Versionar el esquema y las migraciones revisadas en `apps/api/prisma/`. El seed de la demo vive con los datos de integración. [Guía de la demo](../demo/README.md). Permitir SQL parametrizado cuando una operación condicional lo requiera y SQL revisado en migraciones para restricciones que el ORM no exprese.

## Consecuencias

La estrategia exige conciliar saldo e historial. Para dos reservas sobre la misma fila, probar una actualización condicionada al disponible con `READ COMMITTED`. PostgreSQL reevalúa la condición al avanzar sobre una fila actualizada por otra transacción. Un cambio de varias filas requiere además orden de bloqueo estable y rollback del conjunto. Ver [aislamiento transaccional](https://www.postgresql.org/docs/18/transaction-iso.html) y [restricciones](https://www.postgresql.org/docs/18/ddl-constraints.html).

QA-05, QA-06 y QA-08 deben verificar el resultado con conexiones reales. QA-12 debe demostrar que el esquema y los datos se pueden recuperar. Una referencia cruzada entre organizaciones bloquea la entrega incluso si la interfaz oculta el recurso.
