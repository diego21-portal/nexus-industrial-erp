## Nexus Industrial ERP v0.8.0 · Planos versionados

Completa NEX-16. Oficina técnica carga un PDF, otro usuario con permiso lo aprueba y la orden de trabajo conserva la revisión exacta. La publicación de una revisión posterior queda disponible en el catálogo y mantiene la referencia anterior en la OT.

### Cambios

- Catálogo por empresa, revisiones PDF y aprobación por un usuario distinto de quien carga.
- Una revisión aprobada por documento y OT. El vínculo, su versión y el evento de auditoría se confirman juntos.
- Descarga privada desde el catálogo o la OT según los permisos vigentes. El operario solo ve el plano si puede ver la orden a la que está vinculado.
- Migraciones aditivas, OpenAPI, guía de actualización, datos de demostración y pruebas de regresión.

### Verificación

Los comandos, alcances y resultados reproducidos están en `docs/testing/v0.8.0.md`. Revisar el resultado de GitHub Actions en el último commit de este PR. La guía de demostración está en `docs/development/documents.md`.

### Integración y recuperación

Conservar el clon y `.env`. Si la base contiene datos que se deben preservar, hacer una copia antes de migrar. Ejecutar `pnpm db:migrate` después de incorporar la versión. Para restaurar una copia de prueba, usar una base vacía separada conforme a la guía.

La etiqueta `v0.8.0` y la release se publican desde el commit que resulte de la integración en `main`.
