# ADR 0009 · Franjas y dependencias de producción

**Estado.** Implementado para v0.9.0.

## Contexto

Una intervención necesita una máquina en un horario determinado. Dos personas pueden intentar reservar la misma máquina o registrar dependencias en sentidos opuestos. La planificación conserva el activo de una intervención preventiva y forma parte de la trazabilidad de la orden.

## Decisión

- Una OT tiene una franja actual que se puede reprogramar o liberar durante los estados `PLANIFICADA` y `ASIGNADA`. Los activos existentes son los equipos reservables. Una OT preventiva conserva el equipo de origen.
- Los instantes se normalizan a UTC. Se usan intervalos `[inicio, fin)` con un máximo de siete días. Franjas que abren exactamente al fin de otra pueden compartir equipo. Las fechas previstas de v0.6.0 siguen siendo un calendario por día.
- Las mutaciones reutilizan la versión, el identificador de solicitud, el evento y la auditoría de OT. PostgreSQL asegura claves compuestas por empresa. La API adquiere un bloqueo transaccional de producción por empresa antes del bloqueo de la fila de OT. Reserva, reprogramación, liberación, cancelación y edición de dependencias comparten esa disciplina. Los cambios válidos se confirman juntos.
- Una consulta recursiva de ancestros comprueba ciclos. Si las dos OT de una dependencia directa tienen franja vigente, la predecesora debe terminar antes de que empiece la sucesora o coincidir con ese instante. Una cancelación libera la franja dentro de la transacción de OT y conserva su historial y sus dependencias.
- La consulta de agenda requiere lectura de Producción y de OT. Los cambios exigen gestión de Producción y planificación de OT. Cada envío revalida la empresa y la membresía.

## Alternativas y consecuencias

Una restricción de exclusión por equipo resolvería solapamientos en PostgreSQL con `btree_gist`. La solución de esta versión conserva el rol migrador existente y aplica el mismo bloqueo para el grafo y las franjas. Las comprobaciones de solapamiento y ciclos dependen de que todas las escrituras pasen por el servicio. El SQL de verificación detecta inconsistencias en recuperación. El rendimiento de escrituras queda acotado por empresa y se puede revisar cuando haya evidencia de contención.

La precedencia organiza el calendario. El inicio de la OT conserva sus reglas de asignación y stock. Las notificaciones y la programación automática de trabajo quedan en etapas posteriores. [Agenda](../development/production.md) · [Pruebas](../testing/v0.9.0.md).
