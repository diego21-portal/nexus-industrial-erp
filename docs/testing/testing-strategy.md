# Estrategia de pruebas

Los casos y sus resultados esperados se derivan de los [requisitos funcionales](../requirements/functional-requirements.md), la [SRS](../requirements/SRS.md) y las [metas de calidad](../requirements/non-functional-requirements.md). Para el estado de cada ensayo del MVP, consultá el [informe de v0.6.0](v0.6.0.md).

## Qué probar y dónde

Probar las reglas puras con pruebas unitarias. Para autorización, transacciones, bloqueos y restricciones, usar la API con PostgreSQL real, migraciones de la versión bajo prueba y el rol de aplicación. Reservar Playwright para flujos de usuario. Cada ejecución parte de datos sintéticos aislados y repetibles.

| Caso | Requisito | Nivel y acción | Resultado esperado |
| --- | --- | --- | --- |
| QA-01 | RF-01 | HTTP · Iniciar sesión, cerrarla y volver a usar la sesión anterior. Repetir tras expirar. | Acceso válido al inicio. Tras cierre o expiración, las operaciones protegidas se rechazan sin cambios. |
| QA-02 | RF-02 | Integración · Dar a un usuario membresía en A y B. Revocar A con sesión abierta y reintentar una operación previa de A con la misma clave. | El acceso a A se rechaza incluso al solicitar el resultado guardado. La membresía de B conserva sus permisos propios. |
| QA-03 | RF-03 | HTTP y UI · Consultar y modificar roles o miembros de B como propietario exclusivo de A. Con una persona miembro de ambas, cambiar de organización con la vista abierta y reducir sus permisos durante la misma sesión. | Sin datos ajenos en respuestas o vistas. Una asignación cruzada falla en API y PostgreSQL. Tras reducir el permiso, la siguiente petición lo respeta y el acceso a la otra empresa continúa. |
| QA-04 | RF-04 | Integración · Repetir SKU en A y registrarlo también en B. Combinar material de A con depósito de B. | Se admite el SKU en B. Se rechazan el duplicado local y la referencia cruzada. |
| QA-05 | RF-05 | Unidad e integración · Registrar entradas y salidas. Intentar una salida superior al disponible y reconciliar por organización, material y depósito. | El físico coincide con los movimientos netos. El rechazo deja el saldo intacto. Siempre se cumple `0 ≤ reservado ≤ físico`. |
| QA-06 | RF-06 | Integración · Competir por las mismas unidades, reintentar la reserva ganadora y probar consumo y liberación por encima del remanente. | Una sola reserva efectiva. El reintento idéntico conserva el resultado y no duplica unidades. Se rechazan los excesos. |
| QA-07 | RF-07 | Unidad y HTTP · Intentar recibir una OC pendiente. Probar aprobación por el creador, sin permiso y con límite un centavo menor al total. Aprobar con otro actor autorizado cuyo límite coincida con el total. | Solo la última aprobación cambia el estado. Aprobar aún no incrementa el stock. |
| QA-08 | RF-08 | Integración · Recibir parcialmente, reintentar, completar y exceder el pendiente. Simular una falla antes del commit. | Cada recepción válida genera un solo ingreso por línea. Sin sobreentrega ni efectos parciales. |
| QA-09 | RF-09 | Unidad y HTTP · Recorrer las transiciones de OT por rol. Intentar saltar a cierre, cerrar con una reserva abierta y cancelar otra OT asignada con reserva. | Se impiden los cierres inválidos. La cancelación libera una sola vez, conserva el físico y deja historial. |
| QA-10 | RF-10 | Integración · Comparar una operación confirmada, un reintento idéntico y una transacción revertida. | Una sola acción de negocio confirmada con organización, actor, entidad, acción y fecha. Ningún éxito ficticio ni secretos en registros. |
| QA-11 | RF-11 | E2E · Ejecutar la demo de abajo con perfiles distintos y volver a abrir la OT. | Persisten los saldos y el historial. El perfil de B no ve movimientos de A. |

## Extensión v0.7.0 · Mantenimiento

| Caso | Requisito | Nivel y acción | Resultado esperado |
| --- | --- | --- | --- |
| QA-16 | RF-12 | API y PostgreSQL · Crear activos en dos empresas. Verificar código normalizado, fechas válidas, permisos, pausa y reanudación. | El mismo código puede existir en otra empresa. Se rechaza el duplicado local y las referencias cruzadas. Pausar conserva el próximo vencimiento. |
| QA-17 | RF-13 | API, PostgreSQL y navegador · Sincronizar dos transacciones sobre el mismo vencimiento. Repetir tras perder la respuesta. Inyectar un fallo antes del commit. | Una sola OT y auditoría por vencimiento. El reintento devuelve la misma OT. Sin confirmar, el plan conserva su fecha. Cada generación válida avanza desde la fecha anterior. |
| QA-18 | RF-14 | API y navegador · Ejecutar y cerrar la OT con perfiles distintos. Recargar el historial, cambiar de empresa, conciliar el consumo. | El historial conserva el origen, cierre y conformidad. El acceso respeta la empresa y el permiso de OT. Una intervención registra sus movimientos una sola vez. |

Ejecutá las pruebas de mantenimiento sobre una base descartable y repetí el flujo anterior de v0.6.0. [Resultados de v0.7.0](v0.7.0.md).

## Extensión v0.8.0 · Planos

| Caso | Requisito | Nivel y acción | Resultado esperado |
| --- | --- | --- | --- |
| QA-19 | RF-15 | API y PostgreSQL · Registrar un plano, cargar un PDF, reintentar la carga con los mismos bytes y con otros bytes. Revisar el tamaño, el formato y la aprobación por otro actor. | La revisión solo se guarda una vez por intento válido. Se rechazan reutilizaciones con otros bytes, archivos fuera del límite y autoaprobaciones. |
| QA-20 | RF-16 | API y navegador · Vincular la revisión 1 aprobada durante la preparación. Aprobar la revisión 2 y cerrar la OT. Consultar su historial y descargar el PDF. | La OT conserva la revisión 1 y sus bytes. El vínculo deja historial por versión. Otra revisión del mismo plano no sustituye la que usó la orden. |
| QA-21 | RF-17 | API y navegador · Descargar desde catálogo y desde una OT asignada. Intentar descargar por una OT distinta, desde otra empresa o tras perder el acceso de la membresía. | Solo se descargan archivos autorizados. Otra empresa, otra asignación y una sesión sin permiso quedan fuera del alcance. |

[Recorrido reproducible](../development/documents.md) · [Resultados de v0.8.0](v0.8.0.md).

## Extensión v0.9.0 · Producción

| Caso | Requisito | Nivel y acción | Resultado esperado |
| --- | --- | --- | --- |
| QA-22 | RF-18 | API, PostgreSQL y navegador · Consultar agenda UTC por empresa. Cambiar de organización, consultar con otro perfil e intentar editar con solo lectura. | Las consultas respetan la empresa y el rango. Hace falta permiso de escritura para cambiar una franja o dependencia. Las referencias ajenas quedan fuera del alcance. |
| QA-23 | RF-19 | API, PostgreSQL y navegador · Disputar el mismo activo y horario con dos conexiones. Reservar otra OT en el extremo final de una franja. Forzar un solapamiento al reprogramar. Liberar y cancelar. | Solo una solicitud concurrente gana la franja disputada. La franja contigua se confirma. Un rechazo o rollback conserva la franja, la versión y el historial anteriores. Liberar o cancelar devuelve disponibilidad. |
| QA-24 | RF-20 | API, PostgreSQL y navegador · Armar una cadena, intentar cerrar un ciclo y competir con relaciones recíprocas. Intentar reprogramar en contra de la precedencia y repetir un cambio confirmado. | El grafo queda acíclico, el cambio incompatible devuelve conflicto y el reintento autorizado recupera el recibo sin otra entrada de historial. |

[Recorrido reproducible](../development/production.md) · [Resultados de v0.9.0](v0.9.0.md).

## Extensión v1.0.0 · Operación web

| Caso | Requisito | Nivel y acción | Resultado esperado |
| --- | --- | --- | --- |
| QA-25 | RF-21 | API y navegador · Asignar, reservar la franja, reintentar y marcar un aviso. Recargar y comprobar revocación. | Un aviso por evento y destinatario, un acuse persistente y acceso limitado a la asignación vigente. |
| QA-26 | RF-22 | PostgreSQL y navegador · Recibir, intervenir, consumir y cerrar una OT con activo y franja. Conciliar informes. | Coinciden cierre, puntualidad y consumo exacto con Kardex y eventos. Una lectura sin permisos queda fuera del informe. |
| QA-27 | RF-23 | Ejecutar el build en modo de producción local. Comprobar salud, recursos web, políticas de sesión y recuperación. | Arranque con configuración explícita. El mismo origen sirve API y web. La migración y el respaldo se ejecutan por separado. |
| QA-28 | RF-23 | Chromium móvil y escritorio · Usar navegación, avisos y panel de indicadores. Leer manifiesto e íconos. | El recorrido conserva acceso, foco y legibilidad. Los metadatos de instalación se sirven con el build. |

[Recorrido v1.0](../development/operations-v1.md) · [Evidencia v1.0](v1.0.0.md).

## Demo de aceptación del MVP

En A, empezar con un material sin stock, un depósito y una orden aprobada por diez unidades. Usar B como control independiente. Leer saldos persistidos tras cada paso y contrastarlos con la interfaz.

| Paso en A | Físico | Reservado | Disponible |
| --- | ---: | ---: | ---: |
| Recibir 6 con clave K1 | 6 | 0 | 6 |
| Reintentar K1, mismo actor y contenido | 6 | 0 | 6 |
| Recibir las 4 restantes con K2 | 10 | 0 | 10 |
| Dos OT en estado `ASIGNADA` solicitan 7 cada una. Solo una obtiene la reserva | 10 | 7 | 3 |
| La ganadora pasa a `EN_EJECUCION` y consume 6 de su reserva | 4 | 1 | 3 |
| Liberar 1, pasar por control y cerrar | 4 | 0 | 4 |

**Concurrencia (QA-06).** Usar dos conexiones y transacciones independientes, con claves distintas. Sincronizar el inicio de las escrituras con una barrera. En v0.4.0, probar la competencia en Inventario con referencias de prueba. En v0.6.0, repetir desde dos OT asignadas. Comprobar una aceptación y un rechazo por disponibilidad, sin asumir cuál OT gana. Repetir con datos nuevos. Un timeout o una excepción inesperada es un fallo de prueba. La demo visual por sí sola no acredita concurrencia.

**Reintentos y fallos (QA-08).** En escenarios independientes, enviar K1 en paralelo dos veces y repetir tras perder la respuesta de una operación confirmada. Reutilizar K1 con una cantidad diferente dentro de la misma organización, actor y operación debe producir conflicto. Con solo 4 pendientes, disputar dos recepciones de 4 con claves distintas. Solo una puede confirmarse. Finalmente, inyectar un fallo entre la escritura de la recepción y el fin de la transacción. Verificar que documento, movimiento, saldo y auditoría de éxito vuelven al estado inicial y que el reintento puede completarse una vez.

**Transiciones en conflicto (QA-09).** Desde dos sesiones autorizadas, intentar cancelar e iniciar la misma OT asignada con idéntica versión y claves distintas. Debe confirmarse una sola transición. Verificar un conflicto para la versión obsoleta, un único incremento de versión y liberación de reservas solo si ganó la cancelación.

**Cambio de operario (QA-09).** Revocar la membresía del operario durante la ejecución. Confirmar que no puede seguir consumiendo, reasignar con supervisión y retomar con el nuevo operario. Comprobar la continuidad del historial y de las cantidades ya consumidas y reservadas.

## Evidencia para cada entrega

| Caso | Procedimiento y evidencia requerida |
| --- | --- |
| QA-12 · Migración y recuperación | En bases descartables, migrar desde cero y desde la versión anterior con datos sintéticos. Restaurar un backup en otra base vacía. Registrar tiempos, comparar recuentos, saldos por organización e historial y repetir QA-03. |
| QA-13 · Accesibilidad | Revisar login, recepción y cierre de OT en móvil y escritorio. Combinar análisis automático con teclado, foco visible, etiquetas, errores anunciados y contraste. Registrar hallazgos frente a WCAG 2.2 AA. Una puntuación de Lighthouse por sí sola no certifica accesibilidad. |
| QA-14 · Rendimiento | Fijar antes de medir las rutas, volumen de datos, equipo, red, usuarios concurrentes, calentamiento y duración. Registrar p95 y tasa de errores por ruta. En la web documentar versión de Lighthouse, perfil, pantallas y mediana de tres corridas del mismo build. Contrastar con las metas de calidad. |
| QA-15 · Cobertura | Identificar los archivos de reglas críticas de permisos, reservas, recepción y transiciones. Publicar cobertura por módulo y detalle de ramas sin probar. Una regla crítica que falla bloquea la entrega aunque el promedio cumpla la meta. |

En cada PR ejecutar los controles disponibles de lint, tipos, build y pruebas de las áreas afectadas. Incluir integración ante cambios en permisos, datos o transacciones. Para el MVP, repetir QA-11 desde una instalación limpia. Antes de una release, revisar además recuperación, accesibilidad, rendimiento y cobertura.

Registrar por caso la revisión de código, entorno, seed, comando o pasos, resultado esperado y observado, y enlace a evidencia sin secretos. Distinguir aprobado, fallido, bloqueado y pendiente. Cada defecto corregido debe conservar una prueba de regresión.
