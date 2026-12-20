# ADR 0007 · Recurrencia preventiva y origen de la OT

**Estado** · Implementado en la candidata v0.7.0.

## Contexto

El equipo necesita programar tareas periódicas por activo y reconocer cuáles ya se convirtieron en órdenes de trabajo. Si dos personas generan la misma intervención o la primera pierde la respuesta, la fecha debe terminar asociada a una sola OT. Cada orden generada sigue el circuito de evaluación, aprobación, planificación, ejecución y control.

## Alternativas

Un job despertaría cada día para generar trabajo en todas las empresas. Requiere decidir cuándo ejecutar el lote, cómo notificar y cómo seguir los fallos y atrasos. Para este hito, la operación observable es que oficina técnica identifica un vencimiento y genera su orden. La generación iniciada por el usuario permite verificar las reglas con el sistema existente.

## Decisión

1. Persistir el activo y el plan en su organización. Representar el vencimiento como fecha de calendario. Evaluar si está vencido respecto al día UTC. La periodicidad se expresa en días entre vencimientos.
2. Usar el par plan y vencimiento dentro de la empresa como identidad de la intervención. Al generar, revalidar membresía y permisos, serializar escrituras del plan y consultar si esa intervención ya tiene una OT. Si la tiene, devolver su referencia a un actor autorizado.
3. Para una intervención nueva, exigir un plan activo y que la fecha solicitada sea su próximo vencimiento y ya haya llegado. Crear la OT en `SOLICITADA`, guardar su vínculo con el activo y el vencimiento, registrar el evento inicial y la auditoría y avanzar la próxima fecha en una sola transacción. La unicidad en PostgreSQL respalda la regla de una OT por intervención.
4. Avanzar desde la fecha atendida. Pausar conserva el calendario. Al reanudar, un vencimiento pendiente vuelve a estar disponible para generación manual y se atiende primero.

## Consecuencias

La misma intervención tiene una sola referencia para el historial del activo y la OT. El plan avanza solo cuando se confirma la orden. Los cambios de stock y los controles quedan en el ciclo existente de OT. Los atrasos se atienden uno a uno, lo que permite a oficina técnica revisar el trabajo de cada vencimiento. El historial consulta el permiso de OT además del permiso sobre el activo. [Permisos](../development/rbac.md#permisos-de-mantenimiento) · [Transacciones de OT](0006-work-order-transactions.md) · [Evidencia](../testing/v0.7.0.md).
