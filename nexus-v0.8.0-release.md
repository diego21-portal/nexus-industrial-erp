## Planos versionados

La v0.8.0 incorpora el catálogo de planos PDF por empresa y la aprobación de revisiones por una persona distinta de quien las carga. Oficina técnica puede vincular a una orden de trabajo una revisión que ya esté aprobada. Cuando se aprueba un PDF nuevo, la orden conserva y descarga el archivo que se usó en la intervención.

- Carga de archivos PDF de hasta 2 MiB con reintento por identificador de solicitud.
- Descarga autenticada según empresa, permiso y acceso a la OT.
- Dos migraciones aditivas que conservan las órdenes y datos de v0.7.0.
- Contratos HTTP, guía de demostración, migración y recuperación, y casos de QA.

En esta versión el PDF se conserva en PostgreSQL y se ofrece como descarga. La validación comprueba tamaño y delimitadores de formato. Para archivos de terceros en producción, el diseño de operación debe contemplar análisis de archivos y capacidad de almacenamiento.

## Actualización

Conservá tu clon, tu `.env` y los datos de PostgreSQL. Si querés conservar datos, guardá una copia antes de migrar. Desde la raíz de la versión integrada, ejecutá `pnpm install --frozen-lockfile` y `pnpm db:migrate`. Reiniciá API y web. Consultá el [recorrido y la guía de actualización](https://github.com/diego21-portal/nexus-industrial-erp/blob/v0.8.0/docs/development/documents.md).

[Informe de QA](https://github.com/diego21-portal/nexus-industrial-erp/blob/v0.8.0/docs/testing/v0.8.0.md) · [OpenAPI](https://github.com/diego21-portal/nexus-industrial-erp/blob/v0.8.0/docs/api/documents.openapi.yaml) · [Changelog](https://github.com/diego21-portal/nexus-industrial-erp/blob/v0.8.0/CHANGELOG.md).
