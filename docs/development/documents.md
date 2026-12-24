# Planos y revisiones · v0.8.0

Oficina técnica carga un PDF pendiente. Supervisión revisa y aprueba el archivo. Una OT vincula la revisión aprobada que se usará en la intervención. Publicar otra revisión conserva la anterior en el historial de la orden. [Reglas de negocio](../requirements/SRS.md#7-planos-y-revisiones) · [Contrato del catálogo](../api/documents.openapi.yaml) · [Contrato de OT](../api/work-orders.openapi.yaml).

## Demo con dos empresas

Generá dos PDF sintéticos distintos desde la raíz del proyecto. Guardalos al lado del repositorio y hacé el recorrido en una base descartable.

```bash
mkdir -p ../nexus-demo-pdfs
node apps/api/integration/drawing-fixture.mjs 1 > ../nexus-demo-pdfs/plano-nexus-r1.pdf
node apps/api/integration/drawing-fixture.mjs 2 > ../nexus-demo-pdfs/plano-nexus-r2.pdf
```

1. Levantá PostgreSQL, ejecutá `pnpm db:migrate` y cargá un seed con identificador nuevo, por ejemplo `v08`. Arrancá la API y la web según la guía local. Si usaste otro identificador, reemplazá `v08` en las cuentas y en el nombre visible de la empresa. [Instalación](local-setup.md) · [Datos de demostración](../demo/README.md#preparar-la-demo-local).
2. Como `oficina.v08@example.invalid`, elegí **Taller Norte · v08**. En **Planos**, pulsá **Registrar plano**, completá el código `PRENSA-01` y el nombre **Conjunto del eje de prensa**, y guardalo. Abrí el plano, seleccioná **Subir revisión**, elegí el PDF de la revisión 1 y cargalo. El archivo queda **Pendiente de aprobación**.
3. Como `control.v08@example.invalid`, abrí el mismo plano. Descargá la revisión 1 para revisarla y elegí **Aprobar revisión 1**. La revisión queda **Aprobada**. Usá otro perfil del navegador para mantener ambas sesiones abiertas o cerrá sesión al alternar cuentas.
4. Volvé a oficina técnica. Creá una OT manual para revisar el eje de la prensa o usá una OT preventiva que todavía esté en preparación. En el detalle, seleccioná **Adjuntar plano** y elegí **Revisión 1** de `PRENSA-01`. Comprobá la entrada en **Planos vinculados** y el cambio de versión de la OT. [Recorrido preventivo](maintenance.md).
5. Cargá la revisión 2 como oficina y aprobala como supervisión. Consultá el catálogo para verificar que ambas revisiones existen. Volvé a la OT original y descargá su PDF. El contenido debe seguir diciendo **Revisión 1**. Una OT nueva puede elegir la revisión 2.
6. Completá la evaluación, aprobación, planificación y asignación al `operario.v08@example.invalid`. Para una inspección de demo podés planificar la OT sin materiales. Como operario, descargá el PDF desde la orden asignada, iniciá el trabajo y pasalo a control. Como supervisión, cerrá la OT y comprobá de nuevo el vínculo con la revisión 1. [Estados y permisos de OT](../requirements/SRS.md#4-orden-de-trabajo).
7. Como `sur.v08@example.invalid`, elegí **Taller Sur · v08** y comprobá que el plano y la OT de Norte quedan fuera de su catálogo. La prueba automatizada comprueba el rechazo también con los identificadores de la orden y revisión exactos. [Resultados](../testing/v0.8.0.md).

## Permisos, archivos y reintentos

| Operación | Regla |
| --- | --- |
| Registrar plano y cargar PDF | Requiere `DOCUMENTS_MANAGE`. El código normalizado es único en la empresa. La numeración se asigna al confirmar la carga. |
| Revisar y aprobar | La aprobación exige `DOCUMENTS_APPROVE` y una persona distinta de quien cargó la revisión. Un reintento de aprobación conserva la fecha original. |
| Vincular en una OT | Requiere `WORK_ORDERS_PLAN` y `DOCUMENTS_READ`. Seleccionar una revisión aprobada antes del inicio. Cada orden admite hasta 20 planos, con una revisión por plano. |
| Descargar desde el catálogo | Exige lectura de documentos en la empresa. Las revisiones pendientes requieren gestión o aprobación. |
| Descargar desde la OT | Exige acceso vigente a esa orden y un vínculo a la revisión solicitada. El operario asignado puede usar esta vía con permiso de ejecución. |

Si se corta la carga, **Reintentar carga** conserva el archivo y la clave de intención. Por API, reenviá el mismo PDF con el mismo `requestId`. Si querés cargar otro PDF, iniciá otra carga con otra clave. Los comandos de OT también respetan la versión esperada. Si aparece un conflicto de versión, volvé a consultar la orden antes de confirmar un cambio. [Permisos completos](rbac.md#permisos-de-planos) · [Decisión de almacenamiento](../adr/0008-drawing-revisions.md).

El proyecto sirve el PDF como descarga privada, con un nombre generado por el servidor. La validación de formato y tamaño no analiza el contenido del documento. Usá archivos sintéticos y consultá las limitaciones en el ADR antes de considerar archivos de empresas reales.

## Actualización desde v0.7.0

Conservá tu clon, `.env` y el volumen de Compose. Detené las escrituras antes de hacer copia si querés preservar la base. Después de incorporar v0.8.0, reinstalá con el lockfile, levantá PostgreSQL, aplicá `pnpm db:migrate` y reiniciá la API y la web. Los datos y permisos existentes se conservan y los vínculos a planos se crean a partir de esta versión. El propietario ya dispone de los nuevos permisos. Para cuentas de demo, ejecutá un seed con identificador nuevo o actualizá los roles de las existentes.

Si la migración falla, guardá los mensajes y la base del intento. Restaurá la copia en otra base vacía y verificá con el código v0.7.0 antes de volver a intentar. Las copias de v0.8.0 incluyen también los archivos de planos. [Procedimiento de copia y restauración](upgrade-v0.6.md) · [Evidencia de v0.8.0](../testing/v0.8.0.md).
