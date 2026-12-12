# Convenciones de desarrollo y publicación

## Del requisito al PR

1. Revisar `git status --short --branch`, los cambios pendientes y el contexto del módulo. Conservar el trabajo local de otras personas.
2. Tomar una tarea del [backlog](../backlog.md). Anotar el requisito, la condición de fallo y qué evidencia confirmará el resultado. Aclarar dependencias antes de modificar datos o contratos.
3. Trabajar en una rama corta derivada de la base acordada. Usar nombres descriptivos como `codex/nex-01-pnpm-workspace` o `feat/stock-reservations`. Mantener `main` estable.
4. Revisar el diff completo, incluidos los archivos nuevos y `git diff --cached --check`. Agregar solo archivos del cambio. Usar Conventional Commits, por ejemplo `feat(inventory): reserve available stock atomically`.
5. Con autorización para publicar, subir la rama y abrir un [PR en borrador](https://docs.github.com/en/pull-requests/reference/pull-requests) hacia `main`. Incluir evidencia, límites y decisiones pendientes. Cambiar a revisión cuando estén cubiertos los criterios acordados. La integración requiere una decisión separada.

## Diseño y código

- Usar TypeScript estricto, identificadores descriptivos en inglés y glosario industrial consistente en español. Separar textos traducibles de identificadores persistidos. Evitar paquetes sin consumidor.
- El servidor es responsable de autorización, reglas de transición y cantidades. La web anticipa errores y conserva el contexto del usuario, pero cada comando debe validarse en la API.
- Cambiar contratos junto con OpenAPI, consumidores y pruebas. Parametrizar SQL y revisar migraciones en `apps/api/prisma/migrations/` antes de aplicarlas en una base descartable.
- Para cambios que afecten límites de módulos, datos o infraestructura, escribir un ADR con contexto, alternativas, decisión, estado y consecuencias. Actualizar [C4](../architecture/c4.md) y [SRS](../requirements/SRS.md) cuando corresponda.
- Usar UTF-8, finales LF y enlaces relativos. Los ejemplos son sintéticos. Versionar solo variables de ejemplo sin credenciales. No registrar tokens, cookies, dumps, planos privados ni información de clientes.

## Definición de terminado

| Cambio | Evidencia mínima en el PR |
| --- | --- |
| Documentación | Enlaces internos válidos, coherencia con el alcance, diagramas revisados y diff sin información privada. |
| Código | Lint, tipos, pruebas y build aplicables. Regresión para defectos corregidos. Indicar controles pendientes o bloqueados. |
| API, permisos o datos | Casos positivos y negativos, integración con PostgreSQL cuando corresponda, migración revisada, compatibilidad y recuperación. |
| Interfaz | Estados de carga, vacío, error y éxito. Navegación por teclado, pantalla angosta y flujo principal comprobado. |
| Entorno o CI | Arranque desde cero, versiones fijadas, permisos mínimos, documentación y procedimiento de reversión. |

Seguir la [plantilla de PR](../../.github/PULL_REQUEST_TEMPLATE.md). Registrar evidencia del commit actual sin atribuirle resultados de otra revisión.

## Releases

Usar versiones `vMAJOR.MINOR.PATCH` y documentar cambios incompatibles también durante v0.x. Una versión del [roadmap](../roadmap.md) representa una meta. Para publicarla, completar su condición de salida y preparar notas de cambios, comandos de arranque, migraciones, recuperación y limitaciones.

Revisar el commit integrado y su CI. Con autorización de publicación de la versión, etiquetar ese commit y preparar la GitHub Release con enlaces a la demo y evidencia. Una release de código no activa por sí sola un despliegue. Para desplegar, acordar destino, acceso, secretos, backup, control posterior y reversión por separado.
