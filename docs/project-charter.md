# Project Charter

**Nexus Industrial ERP · Fase 0 · 12 de diciembre de 2026**

## Propósito

Que un taller pueda responder tres preguntas desde el historial de una orden de trabajo. ¿Qué material se compró? ¿Qué cantidad llegó al depósito? ¿Qué se consumió y qué quedó disponible para el siguiente trabajo?

La hipótesis de producto es que compras, depósito y oficina técnica necesitan compartir documentos y cantidades sin volver a cargar el mismo movimiento. Se validará primero con un escenario ficticio. Aún falta contrastar el flujo con usuarios de planta.

## Objetivos y señales de éxito

| Hito | Evidencia para decidir si avanzar |
| --- | --- |
| Base reproducible | Otra instalación ejecuta web, API y PostgreSQL desde el repositorio siguiendo las instrucciones versionadas. |
| MVP demostrable | Una persona completa la [demo de las dos organizaciones](testing/testing-strategy.md) usando la interfaz. Las pruebas con PostgreSQL reproducen los conflictos y los fallos. |
| v1.0.0 integral | La misma OT vincula material, activo, revisión de documento y planificación. Un indicador se reconcilia con los movimientos originales y el sistema recupera el historial tras restaurar un backup. |
| Aprendizaje y portafolio | Cada entrega permite explicar una decisión, una alternativa descartada, un riesgo y la prueba que lo cubre. Se conservan evidencias reproducibles sin información privada. |

## Responsabilidades

Diego dirige el producto, valida el lenguaje de planta, prioriza el backlog y decide cuándo publicar. Quien implemente cada cambio documenta la regla afectada, las pruebas y sus límites. La revisión debe cubrir tanto la experiencia del operario como el efecto persistido en la base.

El desarrollo se organiza alrededor de un flujo a la vez. Una ampliación entra en el hito actual si resuelve una dependencia o reduce un riesgo que impediría demostrarlo. Las demás van al [backlog](backlog.md) con su justificación. Los hitos son objetivos de alcance, sin fechas comprometidas.

## Límites y decisiones pendientes

- Usar organizaciones y materiales sintéticos. No se presupone una instalación productiva, asesoría fiscal ni integración con maquinaria.
- Español como primer idioma operativo. Preparar cadenas traducibles desde la primera vista y cubrir el recorrido principal en inglés antes de v1.0.0.
- Antes de incorporar usuarios reales, revisar retención y recuperación de datos, alojamiento, soporte, permisos y licencia. MIT es una opción en evaluación.
- [Alcance del MVP](requirements/MVP.md), [roadmap](roadmap.md) y [registro de riesgos](risk-register.md) guían la revisión al final de cada incremento.
