# Backlog priorizado

NEX-01 a NEX-17 están integradas en `main`. Los avisos, indicadores y controles de la candidata web se describen en la [evidencia de v1.0.0](testing/v1.0.0.md).

**P0** cubre la ruta hasta el MVP y la seguridad e integridad de cada incremento. **P1** incorpora el circuito industrial y su estabilización rumbo a v1.0.0. **P2** requiere justificar una necesidad adicional. Cada fila puede dividirse en PR pequeños sin alterar su condición de aceptación.

## P0 · Primer sprint

| ID | Entrega | Depende de | Evidencia para cerrar | Aprendizaje |
| --- | --- | --- | --- | --- |
| NEX-01 | Matriz de versiones y workspace mínimo | Fase 0 revisada para integrar | Versiones fijadas, instalación limpia con pnpm y lockfile estable. | Diferenciar compatibilidad declarada y comprobada. |
| NEX-02 | Base PostgreSQL local aislada | Acceso a un motor operativo | Datos descartables, healthcheck, conexión y reinicio documentados. | Separar disponibilidad y persistencia. |
| NEX-03 | API mínima y acceso a datos | NEX-01, NEX-02 | Liveness independiente, readiness con consulta real y fallo controlado. | Modelar dependencias y contratos HTTP. |
| NEX-04 | Web mínima con estado de servicio | NEX-01, contrato de NEX-03 | Carga, éxito, fallo, reintento y recuperación desde el navegador. | Diseñar una vista accesible ante errores. |
| NEX-05 | CI y ensayo desde cero | NEX-01 a NEX-04 | Build, tipos, lint, pruebas, conexión y guía reproducida en limpio. | Mantener paridad local y CI. |

Ver [Sprint 01](development/sprint-01.md) para el orden de ejecución, las verificaciones y la salida de v0.1.0.

## P0 · De identidad a demo integrada

| ID | Versión y tarea | Depende de | Evidencia de aceptación | Aprendizaje |
| --- | --- | --- | --- | --- |
| NEX-06 | v0.2.0 · Sesión y auditoría inicial | NEX-05 | RF-01 y RF-10 con expiración y revocación. | Distinguir identidad, sesión y registro de acciones. |
| NEX-07 | v0.2.0 · Organizaciones y membresías | NEX-06 | RF-02 con dos empresas y revocación en caliente. | Construir el contexto de organización en la API. |
| NEX-08 | v0.3.0 · RBAC, caché y evaluación RLS | NEX-07 | RF-03, prueba de acceso cruzado y ADR 0004 revisado. | Separar autorización de la protección en base. |
| NEX-09 | v0.4.0 · Catálogo, depósitos y Kardex | NEX-08 | RF-04 y RF-05, saldos reconstruibles. | Modelar cantidades y claves compuestas. |
| NEX-10 | v0.4.0 · Reserva, consumo y liberación | NEX-09 | RF-06 con dos transacciones independientes y un solo ganador. | Distinguir lecturas previas de escrituras atómicas. |
| NEX-11 | v0.5.0 · Proveedor y aprobación de OC | NEX-09 | RF-07 con roles distintos y límite de monto. | Representar aprobación como transición autorizada. |
| NEX-12 | v0.5.0 · Recepción parcial e idempotencia | NEX-10, NEX-11 | RF-08 con reintento y rollback inducido. | Reconocer la misma intención tras perder la respuesta. |
| NEX-13 | v0.6.0 · Máquina de estados de OT | NEX-08, NEX-10 | RF-09 con historial de versiones y cancelación. | Coordinar estado y reservas sin carreras. |
| NEX-14 | v0.6.0 · Integración y demo de portafolio | NEX-12, NEX-13 | RF-01 a RF-11, QA-12 a QA-15 revisados y guía de reproducción. | Defender invariantes con evidencia de extremo a extremo. |

## P1 y P2 · Evolución

| ID | Prioridad y objetivo | Depende de | Demostración y aprendizaje |
| --- | --- | --- | --- |
| NEX-15 | P1 · v0.7.0 · Activo y mantenimiento | NEX-14 | Generar una OT desde un plan preventivo vigente. Reintentar y competir por el mismo vencimiento, cerrar la OT y consultar el historial del activo. |
| NEX-16 | P1 · v0.8.0 · Planos | NEX-15 | Cargar una revisión, aprobarla con otro actor y vincularla antes de ejecutar la OT. Cerrar la orden, aprobar otra revisión y recuperar el PDF original desde su historial. Verificar aislamiento por empresa. |
| NEX-17 | P1 · v0.9.0 · Planificación | NEX-15 | Reservar franjas contiguas, rechazar el solapamiento entre OT de una máquina y rechazar dependencias cíclicas. Conservar franja, versión e historial ante una reprogramación fallida. |
| NEX-18 | P1 · Avisos | NEX-17 | Recuperar un aviso de la bandeja y su acuse tras reinicio. Evaluar entrega externa solo cuando haga falta. |
| NEX-19 | P1 · Indicadores | NEX-15, NEX-17 | Conciliar el indicador con las filas de origen. Explicar granularidad y filtros. |
| NEX-20 | P1 · Calidad y operación | NEX-16, NEX-18, NEX-19 | Verificar la candidata web. Medir, diagnosticar y recuperar. Mantener los objetivos pendientes en el roadmap. |
| NEX-21 | P2 · Infraestructura | NEX-20 y necesidad justificada | Ensayar despliegue autorizado y reversión, o documentar por qué se omite. Evaluar costo operativo. |
| NEX-22 | P1 · Candidata y v1.0.0 | NEX-20 y decisión sobre NEX-21 | Completar la lista del [roadmap](roadmap.md). Preparar una release reproducible. |

**Entrada a desarrollo.** Seleccionar una fila, fijar la regla de negocio y su fallo observable, revisar dependencias y registrar la prueba esperada. **Salida.** Adjuntar evidencia, actualizar contratos y riesgos, y anotar qué quedó pendiente. Si se detecta un defecto, vincular una prueba de regresión con el requisito afectado.
