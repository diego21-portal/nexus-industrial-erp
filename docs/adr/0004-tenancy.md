# ADR 0004 · Aislamiento entre organizaciones

**Estado** · Autorización por organización adoptada desde v0.3.0. RLS se evalúa en una prueba separada.

## Contexto y alternativas

Una misma persona puede comprar en una empresa y tener solo lectura en otra. Cada operación debe pertenecer a una única organización. Una base por empresa facilitaría restauraciones individuales y un esquema por empresa separaría objetos, pero ambos multiplicarían las migraciones. Un esquema compartido permite probar todas las organizaciones con una sola versión del modelo.

## Decisión

1. Mantener identidad y sesiones globales. Asignar roles a cada membresía. La organización seleccionada orienta a la interfaz. La API verifica la organización de la ruta contra la membresía activa del actor.
2. Resolver los permisos con los datos vigentes en cada petición. Las operaciones sobre miembros y roles verifican la autorización dentro de la transacción que lee o modifica el recurso. La escritura y la auditoría se confirman juntas. [Transacciones de Prisma](https://www.prisma.io/docs/orm/prisma-client/queries/transactions).
3. Exigir la organización en filtros, uniones, agregados y escrituras. La clave foránea `(organization_id, custom_role_id)` evita referenciar roles de otra empresa. La misma regla se aplica al diseñar relaciones de los próximos módulos. [Claves foráneas compuestas de PostgreSQL](https://www.postgresql.org/docs/18/ddl-constraints.html).

## Consecuencias y prueba de RLS

Las claves compuestas impiden referencias cruzadas. El aislamiento de lecturas depende del filtro de la API. La prueba de Row-Level Security (RLS) usa tablas sintéticas, los roles `nexus_app` y `nexus_migrator` y Prisma con el adaptador PostgreSQL del proyecto.

- Comprobar que el rol de la API carece de privilegios de propietario, superusuario y `BYPASSRLS`. [Políticas de filas de PostgreSQL](https://www.postgresql.org/docs/18/ddl-rowsecurity.html).
- Pasar la organización parametrizada mediante `set_config` con alcance de transacción. `USING` delimita las filas visibles y `WITH CHECK` impide escribir una fila de otra empresa. El contexto ausente deniega acceso. [Funciones de configuración de PostgreSQL](https://www.postgresql.org/docs/18/functions-admin.html#FUNCTIONS-ADMIN-SET).
- Alternar A, B y una petición sin contexto en la misma conexión después de commit y rollback. Repetir con dos conexiones en paralelo. Las muestras de latencia son indicativas del entorno de prueba.

**Resultado local.** En PostgreSQL 18.1 con Prisma 7.10.1 se verificó aislamiento de lecturas y escrituras, reutilización después de commit y rollback y dos transacciones en paralelo. Cinco consultas sintéticas promediaron 2,5 ms con filtro explícito y 6,4 ms al sumar la política y la llamada a `set_config`. Estas muestras sirven para comprobar el recorrido. Son insuficientes para estimar el coste con carga de producción.

Inventario v0.4.0 aplica autorización en la API y usa claves compuestas y privilegios mínimos en PostgreSQL. Cada operación resuelve la membresía y consulta las filas de la empresa en la transacción correspondiente, incluso cuando recupera un resultado idempotente. El filtrado de lecturas queda a cargo de la API. La cobertura de aislamiento verifica este contrato contra PostgreSQL. RLS sigue en la prueba técnica hasta que las consultas de negocio compartan un mecanismo de contexto local a la transacción con la integración de compras y órdenes de trabajo. [Guía de roles y permisos](../development/rbac.md) · [Guía de inventario](../development/inventory.md) · [Estrategia de seguridad](../security/security-strategy.md).
