# Trabajo en Nexus Industrial ERP

- Consultar [README](README.md), [roadmap](docs/roadmap.md) y [backlog](docs/backlog.md). Verificar qué módulos existen y cuáles siguen en diseño. Usar los comandos versionados de la [guía local](docs/development/local-setup.md).
- Revisar el estado de Git antes de editar. Conservar los cambios ajenos y limitar cada tarea a su alcance. Si se divide el trabajo, asignar archivos distintos y revisar el resultado integrado.
- Usar la [SRS](docs/requirements/SRS.md) y los [casos de QA](docs/testing/testing-strategy.md) para identificar la regla y su prueba. Si cambia una decisión de arquitectura, actualizar el ADR afectado.
- Para cada operación de negocio verificar organización, membresía y permiso en el servidor. Mantener movimientos de inventario trazables y cambios relacionados en una transacción. Probar concurrencia y aislamiento con PostgreSQL real.
- Utilizar datos sintéticos. No exponer secretos ni modificar datos de producción. No instalar herramientas globales ni hacer operaciones destructivas, commits, push, merge o despliegues sin la autorización correspondiente.
- Ejecutar las verificaciones disponibles para el cambio. Revisar diff y archivos nuevos. Informar en español qué cambió, pruebas ejecutadas, resultados, supuestos y bloqueos. Seguir las [convenciones](docs/development/conventions.md).
