# ADR 0004 · Aislamiento entre organizaciones

**Estado propuesto** · 12 de diciembre de 2026 · Validar en v0.3.0.

## Contexto y alternativas

Una misma persona puede comprar en una empresa y tener solo lectura en otra. Cada operación debe pertenecer a una única organización. Una base por empresa facilitaría restauraciones individuales y un esquema por empresa separaría objetos, pero ambos multiplicarían las migraciones. Un esquema compartido permite probar todas las organizaciones con una sola versión del modelo.

## Decisión propuesta

1. Mantener identidad y sesiones globales. Asignar roles a la membresía del usuario en cada organización. La selección de empresa solo indica en cuál se quiere operar.
2. En cada petición de negocio, NestJS valida sesión, membresía activa, permiso, recurso y condiciones de la acción. El servidor construye el contexto para esa petición y rechaza operaciones sin contexto, incluso al recuperar una respuesta idempotente.
3. Exigir la organización en filtros, uniones, agregados y escrituras. Para cada relación entre entidades de una empresa, incluir la organización en ambos extremos de la clave foránea. Por ejemplo, una recepción de A solo puede referenciar una orden de A. El par de columnas referenciado debe ser único. Véase [PostgreSQL sobre claves foráneas compuestas](https://www.postgresql.org/docs/current/ddl-constraints.html).

## Consecuencias y prueba de RLS

Las claves compuestas impiden referencias cruzadas, pero una consulta sin filtro aún podría leer filas de otra empresa. Evaluar Row-Level Security (RLS) como segunda barrera en una prueba acotada con PostgreSQL real, el driver, Prisma y el pool elegidos.

- Separar el rol de migraciones del de la API. Este último debe carecer de privilegios de propietario, superusuario y `BYPASSRLS`. Revisar los privilegios efectivos según las [políticas de PostgreSQL](https://www.postgresql.org/docs/current/ddl-rowsecurity.html).
- Pasar la organización validada como parámetro con [alcance local a la transacción](https://www.postgresql.org/docs/current/sql-set.html). Usar el mismo [cliente transaccional de Prisma](https://www.prisma.io/docs/orm/fundamentals/transactions) hasta el final. Las políticas de lectura y escritura deben denegar el acceso si falta el contexto.
- Alternar A, B y una petición sin contexto en una misma conexión reutilizada, tras éxito y tras rollback. Repetir en paralelo con varias conexiones. Verificar lecturas, escrituras y consistencia de respuestas. Medir latencia y ocupación del pool con y sin políticas.

**Criterio de decisión.** Registrar versiones, configuración, resultados y coste. Si la prueba no demuestra aislamiento, mantener RLS pendiente, documentar la limitación y conservar los controles de aplicación. Cualquier fuga en la arquitectura elegida bloquea el avance. Ver la [estrategia de seguridad](../security/security-strategy.md).
