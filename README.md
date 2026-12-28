# Nexus Industrial ERP

Plataforma de operaciones industriales para conectar compras, inventario, órdenes de trabajo, mantenimiento, planos y producción en empresas metalúrgicas y electromecánicas.

**v1.0.0 · Candidata web de portafolio.** Una intervención industrial vincula la compra, el activo, la revisión aprobada, la franja de máquina y el consumo real. El responsable recibe avisos dentro de Nexus. La interfaz renovada funciona en escritorio y pantalla angosta. [Recorrido v1.0](docs/development/operations-v1.md) · [Cambios](CHANGELOG.md) · [Pruebas](docs/testing/v1.0.0.md).

![Indicadores por activo en el recorrido de Nexus Industrial ERP v1.0.0](docs/demo/v1/indicadores-v1.png)

[Acceso de escritorio](docs/demo/v1/acceso-v1.png) · [Avisos en móvil](docs/demo/v1/avisos-movil.png).

## Arranque local

Usá Node.js **24.24.0 LTS**, pnpm **12.29.0** y Docker con Compose. Desde la raíz, en PowerShell:

```powershell
pnpm install --frozen-lockfile
if (!(Test-Path -LiteralPath .env)) { Copy-Item -LiteralPath .env.example -Destination .env }
docker compose up --wait db
pnpm db:migrate
```

Creá `.env` una sola vez y conservá tus valores si ya existe. Si actualizás una base con datos persistentes, hacé la copia antes de migrar. [Guía de arranque](docs/development/local-setup.md) · [Actualización y despliegue](docs/development/deployment.md).

En terminales separadas, ejecutá `pnpm dev:api` y `pnpm dev:web`. Abrí [Nexus local](http://127.0.0.1:5173). Para recorrer el circuito con perfiles separados, cargá los datos sintéticos con `pnpm db:seed-demo` siguiendo la [guía de la demo](docs/demo/README.md).

## Web, móvil y despliegue

- El recorrido de v1.0 conecta los módulos sobre la misma OT. [De la compra al indicador](docs/development/operations-v1.md).
- La web incluye una base adaptable e instalable desde navegadores compatibles. [Base móvil y próximos pasos](docs/architecture/mobile.md).
- El runtime de producción sirve la web y la API en el mismo origen detrás del ingreso HTTPS. La guía cubre migraciones, respaldo, verificación y reversión. [Operación y arquitectura cloud](docs/development/deployment.md).

## Demo de compras, inventario y órdenes de trabajo

Un taller compra **10 rodamientos**. Depósito recibe 6, reintenta esa primera entrega sin duplicarla y luego recibe 4. Dos órdenes de trabajo solicitan 7 rodamientos cada una. Solo una puede reservarlos porque quedan 3 disponibles.

El operario asignado consume 6 y libera 1. Supervisión revisa el resultado y cierra la orden. El saldo final queda en **4 físicas, 0 reservadas y 4 disponibles**. Otra empresa queda aislada del pedido, de las órdenes y de sus movimientos. [Demo paso a paso](docs/demo/README.md) · [Casos QA-01 a QA-15](docs/testing/testing-strategy.md).

## Entregas

| Versión | Qué se puede demostrar | Estado |
| --- | --- | --- |
| v0.1.0 · Base técnica | Comprobar la web, la API y PostgreSQL desde una instalación limpia. | Integrada en `main` |
| v0.2.0–v0.3.0 · Acceso | Cambiar de empresa y verificar los permisos de cada membresía. | Integrada en `main` |
| v0.4.0 · Inventario | Mantener el catálogo, registrar movimientos y conciliar Kardex con saldos. | Integrada en `main` |
| v0.5.0 · Compras | Aprobar una orden y recibirla en dos entregas. | Integrada en `main` |
| v0.6.0 · OT y demo integrada | Asignar, reservar, consumir, liberar y cerrar una OT con historial. | Integrada en `main` |
| v0.7.0 · Mantenimiento | Generar una OT preventiva por vencimiento y consultar el historial del activo. | Integrada en `main` |
| v0.8.0 · Planos | Aprobar revisiones, vincularlas a OT y descargar el archivo utilizado. | Integrada en `main` |
| v0.9.0 · Producción | Reservar y reprogramar franjas, validar dependencias y comprobar la agenda por empresa. | Integrada en `main` |
| v1.0.0 · Web de portafolio | Avisos persistentes, indicadores, diseño adaptable y preparación para despliegue. | Candidata |

El roadmap fija los criterios de salida. El backlog ordena las tareas por dependencia. [Roadmap](docs/roadmap.md) · [Backlog](docs/backlog.md).

## Arquitectura y documentación

El monorepo usa pnpm y TypeScript estricto. La web React se conecta con una API modular NestJS respaldada por PostgreSQL. Compras y OT coordinan sus transacciones con Inventario, el módulo que registra los cambios de stock. Mantenimiento genera OT a partir de planes preventivos y conserva su origen en el historial del activo. Documentos conserva revisiones de planos y las comparte con el circuito de OT según permisos. Producción coordina la agenda de máquinas y las dependencias con el historial de cada OT.

| Tema | Documentación |
| --- | --- |
| Caso de producto y alcance | [Project Charter](docs/project-charter.md) · [PRD](docs/requirements/PRD.md) · [Alcance del MVP](docs/requirements/MVP.md) |
| Comportamiento y contrato | [SRS](docs/requirements/SRS.md) · [Requisitos funcionales](docs/requirements/functional-requirements.md) · [OpenAPI de OT](docs/api/work-orders.openapi.yaml) · [OpenAPI de mantenimiento](docs/api/maintenance.openapi.yaml) · [OpenAPI de planos](docs/api/documents.openapi.yaml) · [OpenAPI de producción](docs/api/production.openapi.yaml) |
| Guías por módulo | [Identidad](docs/development/identity.md) · [Roles y permisos](docs/development/rbac.md) · [Inventario](docs/development/inventory.md) · [Compras](docs/development/purchases.md) · [Mantenimiento](docs/development/maintenance.md) · [Planos](docs/development/documents.md) · [Producción](docs/development/production.md) |
| Arquitectura y datos | [Vistas C4](docs/architecture/c4.md) · [Secuencias](docs/architecture/sequences.md) · [Modelo conceptual](docs/database/conceptual-model.md) |
| Decisiones técnicas | [Monolito](docs/adr/0001-modular-monolith.md) · [Monorepo](docs/adr/0002-monorepo.md) · [PostgreSQL](docs/adr/0003-postgresql.md) · [Aislamiento](docs/adr/0004-tenancy.md) · [Sesiones](docs/adr/0005-authentication.md) · [Transacciones de OT](docs/adr/0006-work-order-transactions.md) · [Generación preventiva](docs/adr/0007-preventive-maintenance.md) · [Revisiones de planos](docs/adr/0008-drawing-revisions.md) · [Franjas y dependencias](docs/adr/0009-production-scheduling.md) |
| Evidencia y riesgos | [Testing](docs/testing/testing-strategy.md) · [Calidad](docs/requirements/non-functional-requirements.md) · [Seguridad](docs/security/security-strategy.md) · [Riesgos](docs/risk-register.md) |
| Desarrollo y publicación | [Convenciones](docs/development/conventions.md) · [Guía de agentes](AGENTS.md) |

La licencia está pendiente de decisión. Los ejemplos y las pruebas usan datos sintéticos.
