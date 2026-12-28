# Roadmap · De la primera instalación a v1.0.0

**Estado del proyecto.** v0.9.0 está integrada. La candidata v1.0.0 reúne la evolución web de portafolio, los avisos, los indicadores y la preparación operativa. El trabajo en móvil nativo, la traducción integral y el despliegue en una cuenta cloud continúan después de la candidata. [Recorrido v1.0](development/operations-v1.md) · [Base móvil](architecture/mobile.md) · [Despliegue](development/deployment.md).

## Cómo acelerar sin perder el control del stock

- Trabajar en un flujo activo por vez. Completar datos, API, interfaz y prueba del mismo caso antes de abrir otro módulo.
- Demostrar algo al terminar cada versión. En v0.1.0 ya habrá una señal visible de conectividad y en v0.4.0 se podrá probar la regla de inventario más arriesgada.
- Llevar aislamiento, seguridad, accesibilidad, logs básicos y CI con cada entrega. Reservar las fases de estabilización para ampliar mediciones y corregir resultados.
- Usar los dos primeros incrementos para medir capacidad real. Registrar horas disponibles, trabajo terminado y bloqueos. Estimar fechas con esa evidencia y revisar el alcance cuando una entrega crezca.

## Fase 0 · Diseño y plan

La salida es un PR de documentación revisable, con el [caso de producto](requirements/PRD.md), [alcance](requirements/MVP.md), [reglas](requirements/SRS.md), [arquitectura](architecture/c4.md), [datos](database/conceptual-model.md), [riesgos](risk-register.md), [pruebas](testing/testing-strategy.md), [diagnóstico](development/environment-diagnosis.md) y [primer sprint](development/sprint-01.md). La revisión de este PR no equivale a una release.

## Fase 1 · Plataforma y acceso

| Objetivo | Incremento demostrable | Condición de salida |
| --- | --- | --- |
| v0.1.0 | Abrir la web y comprobar disponibilidad de la API y la base. | Instalación limpia, lockfile congelado, CI y prueba de dependencia disponible y caída. |
| v0.2.0 | Iniciar sesión, elegir empresa y revocar una membresía. | QA-01, QA-02 y auditoría de identidad con sesiones abiertas. |
| v0.3.0 | Cambiar entre dos empresas con permisos distintos. | QA-03 en API y web. Decisión documentada sobre RLS tras probar el pool real. |

**Punto de decisión.** Mientras se valida Docker se puede avanzar con la configuración del workspace y la web. La conectividad con PostgreSQL real sigue siendo condición de cierre de v0.1.0. Una fuga entre empresas detiene la incorporación de datos de negocio.

## Fase 2 · MVP operativo

| Objetivo | Incremento demostrable | Condición de salida |
| --- | --- | --- |
| v0.4.0 | Crear materiales y depósitos, consultar Kardex y disputar las últimas unidades. | QA-04 a QA-06 con PostgreSQL real. Reservas internas bajo prueba hasta disponer de OT. |
| v0.5.0 | Emitir, aprobar y recibir una OC en dos entregas. | QA-07 y QA-08. Repetir una entrega y simular un fallo antes del commit. |
| v0.6.0 | Asignar dos OT, reservar, consumir, liberar sobrantes y cerrar. | QA-01 a QA-11 integrados, historial y saldos conciliados. Revisión de QA-12 a QA-15 y límites documentados. |

**Primera demostración para el portafolio.** La guía reúne el seed y el recorrido con perfiles separados. La prueba de conexión doble acredita la disputa por insumos. [Guía de la demo](demo/README.md) · [Evidencia de concurrencia](testing/v0.6.0.md).

## Fase 3 · Una OT industrial completa

Cada hito agrega un uso concreto al escenario de los rodamientos. Antes de implementarlo, ampliar la SRS, el modelo y los casos de QA del módulo.

| Objetivo | Uso elegido para la primera versión | Condición de salida |
| --- | --- | --- |
| v0.7.0 · CMMS | Registrar una prensa, programar un cambio de rodamiento periódico y generar la OT al vencer. | Reintentos y acciones simultáneas generan una sola OT por vencimiento. El historial del activo muestra la intervención cerrada. |
| v0.8.0 · Documentos | Adjuntar la revisión aprobada de un plano a la OT. | Publicar una nueva revisión conserva la usada en el trabajo. Otra empresa no puede descargarla. |
| v0.9.0 · Producción | Reservar y reprogramar una franja de máquina para la intervención. | Rechazar solapamientos y ciclos al planificar mediante la API y la interfaz. Conservar la planificación previa y verificar carreras con conexiones independientes. |
| Avisos · v1.0.0 | Mostrar al responsable los cambios de asignación y franja. | La bandeja conserva un aviso por evento y destinatario. Los acuses persisten y el acceso se revalida. |
| Indicadores · v1.0.0 | Calcular puntualidad de OT y consumo por activo. | Conciliar numerador, denominador, período UTC y unidades con órdenes y movimientos autorizados. |

Un worker, una cola, un outbox o WebSockets se justificarán con un requisito de entrega, carga o latencia. Sensores predictivos, optimización de producción y analítica avanzada quedan fuera del compromiso inicial.

## Fase 4 · Cierre web y preparación operativa

La candidata v1.0.0 agrupa los incrementos previstos de avisos, indicadores y estabilización para la primera web de portafolio. El [informe de v1.0.0](testing/v1.0.0.md) registra qué se verificó y qué objetivos requieren trabajo posterior.

| Control | Criterio |
| --- | --- |
| Recorrido web | La misma OT llega desde compra y recepción hasta cierre, aviso e indicador, con datos reproducibles en español. |
| Integridad | CI ejecuta migraciones, permisos, concurrencia, reintentos, conciliaciones SQL y flujos de navegador. El ensayo de restauración se registra por separado. |
| Operación | El runtime local sirve web y API, tiene verificación de salud y documenta actualización y recuperación. |
| Publicación | El propietario revisa el PR, elige el commit integrado y decide cuándo crear la release y el despliegue. |

## Próximos incrementos

- **Idiomas y accesibilidad.** Inglés de extremo a extremo, formatos de organización y verificación con dispositivos y tecnologías de asistencia reales.
- **Móvil.** Evaluar instalación, cámara, datos offline y distribución antes de crear un cliente nativo.
- **Cloud.** Elegir destino, región, capacidad, coste, dominio y responsables. Ensayar respaldo, reversión y monitorización en un entorno de pruebas.
- **Avisos externos.** Evaluar entrega programada, recuperación y deduplicación de un worker cuando haga falta enviar avisos fuera del ERP.

[Backlog](backlog.md) · [Requisitos de calidad](requirements/non-functional-requirements.md).
