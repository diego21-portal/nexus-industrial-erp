# Historial de cambios

## v1.0.0 · Candidata web

- Se renovó la interfaz con navegación por módulos, diseño adaptable y manifiesto instalable.
- La bandeja reúne avisos de asignación y de franja a partir de eventos persistidos. Los acuses se guardan una sola vez.
- El panel mide puntualidad de cierres y consumo exacto por activo y material, con períodos UTC y permisos por empresa.
- Se incorporó una migración aditiva para acuses y un runtime de producción con instrucciones de migración, respaldo y reversión.
- La aplicación nativa, la traducción integral y un despliegue en cuenta cloud quedan en el roadmap.

[Guía v1.0](docs/development/operations-v1.md) · [Despliegue](docs/development/deployment.md) · [Pruebas](docs/testing/v1.0.0.md).

## v0.9.0

### Planificación de producción

- Agenda de máquinas por empresa con filtros de equipo y fechas UTC. La oficina técnica puede reservar, reprogramar o liberar la franja de una OT planificada o asignada.
- Franjas de hasta siete días y precedencia entre órdenes. Se admiten franjas contiguas en la misma máquina. La API rechaza solapamientos, dependencias cíclicas y dependencias con horarios incompatibles.
- Protección de cambios concurrentes con un bloqueo transaccional por empresa. Cada modificación confirmada de agenda conserva el evento y la versión de la OT. Los reintentos con la misma clave y los mismos datos recuperan el resultado previo.
- Migraciones aditivas desde v0.8.0, permisos delegables y recorrido para reproducir los rechazos en navegador y PostgreSQL. [Guía](docs/development/production.md) · [OpenAPI](docs/api/production.openapi.yaml) · [Evidencia](docs/testing/v0.9.0.md).

## v0.8.0

### Planos y revisiones

- Catálogo de planos por empresa y revisiones PDF de hasta 2 MiB. El reintento de carga con la misma clave y contenido conserva la revisión.
- Gestión y aprobación con permisos separados. Otra persona autorizada aprueba la revisión y deja registro de la decisión.
- Vínculo permanente de una revisión aprobada en la orden de trabajo. Otra revisión queda disponible para órdenes nuevas y se conserva el PDF utilizado por las órdenes anteriores.
- Descarga privada desde el catálogo o una OT visible. El operario asignado puede consultar archivos vinculados a su propia orden.
- Migraciones aditivas desde v0.7.0. Conservá tu configuración y hacé una copia previa cuando la base contenga datos persistentes. [Guía](docs/development/documents.md) · [OpenAPI](docs/api/documents.openapi.yaml) · [Evidencia](docs/testing/v0.8.0.md).

## v0.7.0

### Mantenimiento preventivo

- Catálogo de activos por organización, planes periódicos y consulta de vencimientos.
- Generación manual de OT en el vencimiento más antiguo de un plan activo. Repetir la misma solicitud o competir por la misma fecha conserva una sola intervención.
- Historial de mantenimiento por activo enlazado a la OT. La orden conserva el contexto de origen y recorre las mismas etapas de oficina técnica, operación y supervisión.
- Referencias opcionales a mantenimiento para mantener compatibles las OT y los flujos de v0.6.0. Aplicá las migraciones con `pnpm db:migrate` usando el procedimiento de copia y recuperación. [Guía](docs/development/maintenance.md) · [Contrato de mantenimiento](docs/api/maintenance.openapi.yaml) · [Evidencia](docs/testing/v0.7.0.md).

## v0.6.0

### Órdenes de trabajo

- Circuito en español desde la solicitud hasta el cierre, con evaluación, aprobación, fechas, asignación, ejecución, control y cancelación previa al inicio.
- Permisos de consulta, planificación, supervisión y ejecución por organización. El permiso de ejecución individual da acceso a las OT asignadas a esa persona.
- Reserva de todos los materiales pendientes en una transacción, consumo y liberación por reserva, y liberación automática al cancelar. El cierre exige cero remanentes abiertos.
- Historial por versión, actor, fecha y acción, con referencias de movimientos que también se muestran en Kardex.
- Comandos idempotentes con control de versión. Una solicitud idéntica que ya se confirmó recupera el resultado original si el actor conserva acceso. Una versión desactualizada obliga a releer.

### Demo y verificaciones

- Datos sintéticos para dos empresas y perfiles de compras, supervisión, depósito, oficina técnica y operación.
- La prueba de integración disputa las mismas unidades con dos conexiones PostgreSQL. Playwright comprueba el recorrido completo, los reintentos al perder una respuesta, los saldos y el cambio de empresa.
- El contrato OpenAPI documenta las rutas y los datos de OT. [Demo](docs/demo/README.md) · [Evidencia](docs/testing/v0.6.0.md) · [Contrato](docs/api/work-orders.openapi.yaml).

### Actualización desde v0.5.0

- Aplicar `pnpm db:migrate` con el rol `nexus_migrator`. Las migraciones agregan los permisos, las tablas de OT y sus referencias de inventario y auditoría. Los roles personalizados existentes conservan sus permisos. El propietario ya dispone de las capacidades nuevas y puede delegarlas.
- `GET /inventory/balances` admite `page` opcional, de 25 saldos por página. La consulta sin ese parámetro mantiene el listado completo.
- Para actualizar datos persistentes, hacer una copia y seguir los pasos de recuperación de QA-12. [Actualización y recuperación](docs/development/upgrade-v0.6.md) · [Ensayo QA-12](docs/testing/v0.6.0.md).

## v0.5.0

- Proveedores, órdenes de compra, aprobación por monto y recepciones parciales y totales vinculadas al Kardex. [Guía de compras](docs/development/purchases.md).

## v0.4.0

- Catálogo, depósitos, saldos, Kardex y operaciones internas de reserva con cantidades exactas. [Guía de inventario](docs/development/inventory.md).

## v0.3.0

- Roles personalizados y permisos por membresía. Prueba separada de políticas por fila en PostgreSQL. [Guía de roles y permisos](docs/development/rbac.md).

## v0.2.0

- Identidad, sesiones, organizaciones y gestión de membresías. [Guía de identidad](docs/development/identity.md).

## v0.1.0

- Workspace, entorno PostgreSQL, estado de servicios y CI. [Arranque local](docs/development/local-setup.md).
