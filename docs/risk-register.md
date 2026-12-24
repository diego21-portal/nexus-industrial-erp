# Registro de riesgos

Probabilidad e impacto son estimaciones cualitativas. La revisión de v0.6.0 se apoya en datos sintéticos. Diego coordina la revisión al planificar cada versión y antes de publicarla.

**P0** bloquea la entrega de la capacidad afectada si se incumple su condición de salida. **P1** requiere una medida y una revisión en el hito indicado. Los identificadores QA remiten a la [estrategia de pruebas](testing/testing-strategy.md).

| ID | Prioridad | Riesgo y consecuencia | Probabilidad | Impacto | Mitigación y condición de salida | Revisar en | Estado |
| --- | --- | --- | --- | --- | --- | --- | --- |
| R-01 | P0 | Exponer credenciales, trazas privadas o datos reales en GitHub | Media | Crítico | Usar datos sintéticos, excluir secretos y revisar el diff, los archivos nuevos y los artefactos de CI antes de compartirlos. | Cada publicación | Abierto |
| R-02 | P0 | Conservar acceso tras revocar una sesión o membresía | Media | Alto | Revalidar identidad y membresía en el servidor. Verificar revocación con una sesión abierta en QA-01 y QA-02. | v0.2.0 | Abierto |
| R-03 | P0 | Leer o alterar datos de otra organización, o aprobar sin permiso | Media | Crítico | Acotar consultas y referencias por organización, comprobar permisos en la API y separar cachés. Exigir QA-03, QA-04 y QA-07 según el módulo. | v0.3.0 y cada módulo | Abierto |
| R-04 | P0 | Sobreasignar stock por operaciones simultáneas | Alta | Crítico | Condicionar la escritura al disponible dentro de la transacción. Reconciliar movimientos y probar competencia con dos conexiones en QA-05 y QA-06. | v0.4.0 y v0.6.0 | Abierto |
| R-05 | P0 | Duplicar una recepción al reintentar o dejar el stock desfasado ante un fallo | Alta | Crítico | Persistir la clave de idempotencia y su huella junto a los cambios de negocio. Verificar reintentos, sobreentrega y rollback en QA-08. | v0.5.0 | Abierto |
| R-06 | P0 | Perder la trazabilidad de una OT o dejar materiales bloqueados al cancelarla | Media | Alto | Validar transiciones y reservas en una misma transacción. Revisar historial, liberación y cierre con QA-09 a QA-11. | v0.6.0 | Abierto |
| R-07 | P0 | Perder datos por una migración incompatible o un backup inutilizable | Media | Crítico | Revisar SQL y ensayar migración y restauración fuera de producción. Comparar saldos, historial y aislamiento en QA-12. | Primera migración y cada cambio de esquema | Abierto |
| R-08 | P1 | Retrasar la primera demo por incorporar servicios sin un caso de uso | Alta | Alto | Limitar cada incremento al [alcance del MVP](requirements/MVP.md). Requerir un problema medible y una decisión documentada para agregar infraestructura. | Cada sprint hasta v0.6.0 | Abierto |
| R-09 | P1 | Obtener resultados locales que CI no puede reproducir | Media | Alto | Fijar versiones verificadas y lockfile. Comparar instalación limpia, build y prueba de conexión a PostgreSQL en ambos entornos. | v0.1.0 y cambios de dependencias | Abierto |
| R-10 | P1 | Dificultar la operación en planta con formularios inaccesibles o consultas lentas | Media | Alto | Probar teclado y móvil desde la primera pantalla. Medir listados representativos con datos sintéticos y conservar la línea base de QA-13 y QA-14. | Primera UI y antes de v1.0.0 | Abierto |
| R-11 | P0 | Una OT cerrada pierde la revisión utilizada o se expone un PDF a otra empresa | Media | Alto | Conservar una revisión fija por plano y OT. Verificar la descarga contra la sesión, la empresa y el acceso vigente al catálogo o a la orden. Probar QA-19 a QA-21 con PDF sintéticos. | v0.8.0 | Revisar evidencia |

## Revisión de la candidata v0.6.0

- **R-02 y R-03.** QA-01 a QA-04 y QA-09 comprueban revocación y aislamiento mediante la API y PostgreSQL. Conservar las regresiones al ampliar permisos y listados. [Evidencia](testing/v0.6.0.md).
- **R-04 a R-06.** La reserva simultánea, los reintentos de recepción y OT, la cancelación y las reversiones se verifican con conexiones reales. Los próximos tipos de movimiento requieren su propia prueba de conciliación. [Evidencia](testing/v0.6.0.md).
- **R-07 y R-09.** QA-12 ensaya actualización y restauración en una base aislada. CI valida la instalación desde el lockfile, los roles técnicos y la ejecución del circuito. Una futura instalación deberá medir tiempos con sus propios datos. [Evidencia](testing/v0.6.0.md).
- **R-10.** QA-13 a QA-15 registran el alcance de accesibilidad, rendimiento y cobertura. Revisar los hallazgos antes de comprometer metas de operación. [Evidencia](testing/v0.6.0.md).

Para pasar a **mitigado**, enlazar la evidencia, anotar fecha y riesgo residual. Si se acepta un riesgo pendiente, registrar responsable, justificación y próxima revisión. Reabrirlo cuando cambien sus supuestos o falle una prueba asociada.
