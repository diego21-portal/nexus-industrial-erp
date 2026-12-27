# Roadmap · De la primera instalación a v1.0.0

**Estado del proyecto.** Compras, inventario, OT, mantenimiento preventivo y planos están integrados en `main` hasta **v0.8.0**. La candidata **v0.9.0** incorpora franjas de máquinas y dependencias entre OT. Avisos de cambios e indicadores quedan en los hitos siguientes. [Demo del MVP](demo/README.md) · [Agenda de producción](development/production.md) · [Evidencia de v0.9.0](testing/v0.9.0.md).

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
| v0.10.0 · Eventos y jobs | Avisar al responsable sobre asignación o cambio de horario. | Una notificación persistente por evento y destinatario. Probar reinicio, reintento y actualización de la vista sin duplicados. |
| v0.11.0 · BI | Calcular cumplimiento de OT y consumo por activo. | Definir numerador, denominador, período, zona y unidades. Conciliar con órdenes y movimientos autorizados de la demo. |

Un worker, una cola, un outbox o WebSockets se justificarán con un requisito de entrega, carga o latencia. Sensores predictivos, optimización de producción y analítica avanzada quedan fuera del compromiso inicial.

## Fase 4 · Estabilización y release

| Objetivo | Alcance | Condición de salida |
| --- | --- | --- |
| v0.12.0 | Revisar seguridad, rendimiento, accesibilidad e idiomas. | Registrar resultados frente a [RNF-01 a RNF-09](requirements/non-functional-requirements.md) y resolver desvíos críticos. |
| v0.13.0 | Operar y recuperar el sistema. | Detectar un error, seguirlo por correlación, ensayar restauración en otra base y repetir la demo. |
| v0.14.0 · Condicional | Evaluar infraestructura cloud si existe un destino y presupuesto. | Documentar costo, prueba de despliegue y reversión autorizados. Si no hay necesidad, registrar la decisión y pasar a la candidata local reproducible. |
| v1.0.0 | Primera versión integral estable y demostrable. | Cumplir la lista de salida inferior y aprobar explícitamente la publicación de la release. |

## Criterios para v1.0.0

- [ ] Una instalación limpia permite ejecutar el circuito completo en español e inglés, desde la compra hasta el indicador por activo.
- [ ] Los contratos API, permisos, migraciones, referencias a planos y cambios incompatibles están documentados para la versión candidata.
- [ ] CI pasa sobre el commit candidato. Las pruebas de aislamiento, concurrencia, idempotencia y restauración tienen evidencia. No quedan fallos críticos abiertos.
- [ ] Se registran mediciones de rendimiento, cobertura y accesibilidad, junto con correcciones o desviaciones justificadas y aceptadas. Ninguna excepción permite fuga de datos ni pérdida de integridad.
- [ ] Están disponibles el seed sintético, guía de operación, recuperación y reversión, recorrido de demo, changelog, limitaciones y decisión sobre licencia.
- [ ] Revisar la candidata, elegir el commit aprobado y seguir el [flujo de publicación](development/conventions.md). Publicar código, crear una release y desplegar son decisiones independientes.

El [backlog](backlog.md) convierte los objetivos en trabajo revisable. Si una capacidad opcional no resuelve un problema del recorrido, puede esperar a v1.x.
