# Requisitos no funcionales

Metas de calidad del proyecto. Cada medición registra versión, entorno, datos y resultado conforme a la [estrategia de pruebas](../testing/testing-strategy.md). [Resultados iniciales de v0.6.0](../testing/v0.6.0.md).

| ID | Criterio de aceptación | Evidencia prevista |
| --- | --- | --- |
| RNF-01 · Reproducibilidad | Clonar en limpio, instalar con lockfile congelado, comprobar TypeScript estricto, lint, pruebas y build sin cambios en el lockfile. | Desde v0.1.0, scripts documentados y misma secuencia en CI. |
| RNF-02 · Seguridad | Cero lecturas o escrituras cruzadas, accesos revocados aceptados o secretos en logs. Denegar por defecto. | QA-01 a QA-04 y revisión de [límites de confianza](../security/security-strategy.md) en cada módulo. |
| RNF-03 · Integridad | Cero saldos negativos, duplicados de una misma intención o cambios parciales ante fallos. | QA-05 a QA-11 con PostgreSQL real, dos conexiones y conciliación independiente. |
| RNF-04 · Recuperación | Migrar desde cero y desde la versión previa aplicable. Restaurar un backup aislado y reconciliar historial, stock y permisos. | QA-12 con tiempos registrados. Definir objetivos de pérdida de datos y recuperación antes de operar en producción. |
| RNF-05 · Accesibilidad | Objetivo [WCAG 2.2 AA](https://www.w3.org/TR/WCAG22/) para los flujos principales, recorrido con teclado, errores anunciados y foco visible en móvil y escritorio. | QA-13. Lighthouse Accessibility ≥95 es un indicador complementario. |
| RNF-06 · Rendimiento | p95 de API <300 ms por consulta habitual de stock y lista de OT. Lighthouse Performance ≥90 en las vistas representativas. | QA-14. Acordar carga antes de medir, informar errores y separar caché fría y caliente. |
| RNF-07 · Cobertura | Objetivo ≥90 % de ramas en cada módulo de lógica crítica de permisos, inventario, recepción y transiciones. Probar cada invariante aunque se supere el porcentaje. | QA-15 con archivos incluidos, exclusiones razonadas y reporte por módulo. |
| RNF-08 · Trazabilidad | Seguir un cambio por correlación desde la petición hasta su efecto, con fecha UTC y organización validada. Evitar datos sensibles. | QA-10 y revisión de una operación fallida y otra confirmada. |
| RNF-09 · Idiomas | Conservar identificadores y valores exactos al alternar idioma. Formatear fechas en el huso de la organización. | Repetir QA-11 en español e inglés al completar la localización integral y comparar la persistencia. La candidata web v1.0.0 se verificó en español. |

Para la primera medición de RNF-06 se propone una base sintética con dos organizaciones, 1.000 materiales y 10.000 movimientos por organización, 500 OT por empresa, 20 usuarios concurrentes, un minuto de calentamiento y cinco de medición. Usar paginación fija de 25 filas. Documentar equipo, versión de la base, red, build, distribución de peticiones y tasa de errores. Revisar la representatividad antes de fijar un compromiso de servicio.
