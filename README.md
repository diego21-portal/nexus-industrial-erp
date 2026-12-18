# Nexus Industrial ERP

Plataforma de operaciones industriales para conectar compras, inventario y órdenes de trabajo en empresas metalúrgicas y electromecánicas.

**Estado · v0.5.0.** La web incorpora proveedores, órdenes de compra, aprobación por monto y recepciones parciales. Cada recepción confirmada actualiza el saldo y el Kardex de su organización. Las reservas de inventario quedan disponibles para la futura integración con órdenes de trabajo. [Guía de compras](docs/development/purchases.md) · [Guía de inventario](docs/development/inventory.md).

## Arranque local

Usá Node.js **24.24.0 LTS**, pnpm **12.29.0** y Docker con Compose. Desde la raíz, en PowerShell:

```powershell
pnpm install --frozen-lockfile
if (!(Test-Path -LiteralPath .env)) { Copy-Item -LiteralPath .env.example -Destination .env }
docker compose up --wait db
pnpm db:migrate
```

Creá `.env` una sola vez y conservá tus valores si ya existe. Agregá las variables nuevas desde `.env.example` si venís de v0.1.0. Para probar el login, provisioná cuentas de demo con el comando documentado. En terminales separadas, ejecutá `pnpm dev:api` y `pnpm dev:web`. [Guía de arranque](docs/development/local-setup.md) · [Identidad](docs/development/identity.md) · [Roles y permisos](docs/development/rbac.md).

## El caso que guía el desarrollo

Un taller compra **10 rodamientos**. El depósito recibe 6 y luego 4. Al registrar la primera entrega se corta la conexión y el operario vuelve a enviarla. El inventario debe mostrar 10 unidades al completar ambas entregas.

Dos órdenes de trabajo solicitan 7 rodamientos cada una al mismo tiempo. Solo una puede reservarlos. El operario consume 6, libera 1 y cierra el trabajo tras el control de calidad. Deben quedar **4 disponibles**, con historial de cada movimiento y sin que otra empresa pueda consultar esos datos.

Este flujo define la [demo de aceptación](docs/testing/testing-strategy.md) y conecta las decisiones de arquitectura con un resultado que se puede comprobar.

## Plan de entregas

| Objetivo | Qué se podrá demostrar |
| --- | --- |
| v0.1.0 · Base técnica | Abrir la web, consultar la API y comprobar PostgreSQL desde una instalación limpia y en CI. |
| v0.2.0–v0.3.0 · Acceso | Cambiar de organización, aplicar permisos por membresía y comprobar aislamiento. |
| v0.4.0 · Inventario | Mantener el catálogo, registrar movimientos manuales y resolver la competencia por materiales en PostgreSQL. |
| v0.5.0 · Compras | Aprobar una orden, recibirla en dos entregas y verificar su Kardex. |
| v0.6.0 · Órdenes de trabajo | Cerrar una orden de trabajo con saldos conciliados. |
| v0.7.0–v0.11.0 · Operación industrial | Vincular un activo, la revisión de un plano, una máquina, un aviso y un indicador con la misma OT. |
| v0.12.0–v1.0.0 · Estabilización | Medir, recuperar datos y repetir el flujo completo en un entorno reproducible. |

Empezar por el [primer sprint](docs/development/sprint-01.md). El [roadmap](docs/roadmap.md) fija los criterios de salida y el [backlog](docs/backlog.md) ordena el trabajo por dependencia.

## Diseño propuesto

Un monorepo con pnpm y TypeScript estricto contendrá una web React con Vite y una API REST NestJS. Los módulos de la API compartirán PostgreSQL. Inventario será el único responsable de registrar movimientos y modificar saldos. Así, una recepción y su ingreso de stock podrán confirmarse en la misma transacción.

| Para entender… | Leer |
| --- | --- |
| Propósito y usuarios | [Project Charter](docs/project-charter.md) · [PRD](docs/requirements/PRD.md) · [Alcance del MVP](docs/requirements/MVP.md) |
| Reglas y criterios | [SRS](docs/requirements/SRS.md) · [Requisitos funcionales](docs/requirements/functional-requirements.md) · [Calidad](docs/requirements/non-functional-requirements.md) |
| Arquitectura y datos | [Vistas C4](docs/architecture/c4.md) · [Secuencias](docs/architecture/sequences.md) · [Modelo conceptual](docs/database/conceptual-model.md) |
| Decisiones técnicas | [Monolito](docs/adr/0001-modular-monolith.md) · [Monorepo](docs/adr/0002-monorepo.md) · [PostgreSQL](docs/adr/0003-postgresql.md) · [Aislamiento](docs/adr/0004-tenancy.md) · [Sesiones](docs/adr/0005-authentication.md) |
| Evidencia y riesgos | [Testing](docs/testing/testing-strategy.md) · [Seguridad](docs/security/security-strategy.md) · [Riesgos](docs/risk-register.md) |
| Trabajo en el repositorio | [Diagnóstico inicial](docs/development/environment-diagnosis.md) · [Convenciones y releases](docs/development/conventions.md) · [Guía de agentes](AGENTS.md) |

La licencia está pendiente de decisión. Para ejemplos, pruebas y capturas se utilizarán datos sintéticos.
