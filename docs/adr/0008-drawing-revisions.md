# ADR 0008 · Revisiones aprobadas de planos y órdenes de trabajo

**Estado** · Implementado en la candidata v0.8.0.

## Contexto

Una intervención de mantenimiento necesita el mismo plano que recibió el operario al iniciar la OT. Oficina puede preparar una revisión posterior para otros trabajos. El sistema debe conservar la revisión original y limitar su descarga al alcance de la empresa y del trabajo.

## Alternativas

Un enlace a la última versión es sencillo de publicar y cambiaría el archivo disponible en una OT cerrada. Una referencia a la revisión exacta preserva el historial. Un almacenamiento de objetos sería apropiado para archivos grandes o muchas descargas simultáneas. Requeriría coordinar la persistencia de objetos con los metadatos y la recuperación.

## Decisión

1. Registrar código único y nombre del plano por empresa. Numerar cada PDF dentro del plano. Guardar bytes, tamaño, huella y autor de cada revisión en PostgreSQL. Para esta demo, aceptar PDF de hasta 2 MiB y almacenar el contenido en una columna `bytea`. Los listados consultan solo metadatos.
2. Separar los permisos para cargar y aprobar. La aprobación corresponde a otra persona y conserva actor y fecha. La aplicación puede aprobar una revisión pendiente. El contenido, la numeración y los vínculos establecidos quedan inmutables.
3. Vincular una revisión aprobada por plano a cada OT antes del inicio. El comando valida alcance, versión y permiso. Confirma la actualización de la OT, su evento, el vínculo y la auditoría en la misma transacción. La clave foránea identifica la revisión dentro de su empresa y plano.
4. Mantener dos vías de descarga. El catálogo exige el permiso de documentos y reserva las revisiones pendientes para personas con permiso de gestión o aprobación. La orden permite descargar su revisión vinculada si la persona puede ver esa OT. La API verifica sesión y membresía en cada petición, envía el PDF como adjunto y desactiva el almacenamiento en caché.

## Consecuencias

Una nueva aprobación deja disponible otra revisión para trabajos futuros y conserva la anterior en las OT que la usaron. Las copias de PostgreSQL incluyen los PDF. El tamaño y el volumen de archivos deben medirse antes de mover esta solución fuera de la demo. Los controles de tipo, tamaño y marcadores comprueban el formato básico. El procesamiento seguro de archivos reales requerirá una política de contenido y análisis adicional. [Reglas de negocio](../requirements/SRS.md#7-planos-y-revisiones) · [Pruebas](../testing/v0.8.0.md).
