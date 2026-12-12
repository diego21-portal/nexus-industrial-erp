# Sprint 01 · La primera señal de vida de Nexus

**Objetivo de v0.1.0** · Una persona clona el repositorio, inicia el entorno documentado, abre la web y ve si la API puede consultar PostgreSQL. Al interrumpir la conexión, la web explica el fallo y permite recuperarse. El mismo circuito se verifica en CI.

**Punto de partida.** El [diagnóstico](environment-diagnosis.md) registra herramientas y límites observados. Los comandos de proyecto y las rutas HTTP de este sprint son contratos propuestos, pendientes de implementación. Quedan fuera el login, los modelos de negocio y los servicios de mensajería.

## Orden de trabajo

| Orden y PR sugerido | Trabajo acotado | Cómo demostrarlo |
| --- | --- | --- |
| 1 · NEX-01 · `chore: bootstrap pnpm workspace` | Confirmar versiones estables. Crear raíz privada, `packageManager` exacto, archivo de versión de Node, `pnpm-workspace.yaml`, configuración TypeScript estricta y lockfile. Declarar solo paquetes con contenido. | Dos instalaciones limpias con `pnpm install --frozen-lockfile` usan las mismas versiones y dejan el lockfile intacto. Una prueba de compilación confirma `strict`. |
| 2 · NEX-02 · `chore: add isolated postgres development service` | Elegir PostgreSQL 18 en Compose si el motor responde, o una instancia de desarrollo aislada equivalente. Definir variables de ejemplo sin secretos, healthcheck y persistencia. Separar credenciales de aplicación y migración. | Verificar versión del servidor, consulta con rol de aplicación y permanencia de un dato sintético tras reinicio. Ningún cambio sobre bases preexistentes. |
| 3 · NEX-03 · `feat: expose API health and readiness` | Crear `apps/api`, conectar Prisma con PostgreSQL, documentar el contrato mínimo y manejar indisponibilidad con espera limitada. | Probar las dos rutas por HTTP, con base disponible y sin conexión. Comprobar que la respuesta no revela configuración interna. |
| 4 · NEX-04 · `feat: show service status in the web app` | Crear `apps/web` con React, Vite y TypeScript. Ofrecer una vista accesible de estado y reintento. | Verificar carga, disponibilidad, error sin datos internos y recuperación por teclado. El estado proviene de la API. |
| 5 · NEX-05 · `ci: verify workspace on pull requests` | Automatizar instalación, lint, tipos, pruebas, build y smoke test con base efímera. Documentar arranque y diagnóstico en README. | Repetir desde un checkout limpio. Adjuntar la ejecución de CI del commit candidato y los resultados del ensayo. |

NEX-01 es la primera tarea de código. Si PostgreSQL sigue bloqueado, avanzar con el contrato de NEX-03 y los estados de NEX-04 mediante un doble de prueba. Mantener NEX-02 y la integración real abiertos. Incorporar los controles de CI que ya existan con cada PR y completar el circuito en NEX-05.

## Contrato mínimo de integración propuesto

| Consulta | Base disponible | Base inaccesible |
| --- | --- | --- |
| `GET /health/live` | `200`, proceso activo | `200` mientras el proceso siga atendiendo |
| `GET /health/ready` | `200` tras una consulta simple con el cliente de la API | `503` con estado genérico y sin exponer detalles del driver |

Si la propia API es inaccesible, la web debe distinguir un error de red de un `503` y ofrecer reintento. Al recuperarse, debe reemplazar el error por un estado actualizado sin recargar toda la aplicación.

## Verificación del primer PR

- [ ] Registrar versiones de Node y pnpm observadas tanto localmente como en el runner. Confirmar pares compatibles y evitar versiones preliminares accidentales.
- [ ] Comparar las dependencias declaradas con el lockfile y explicar cualquier script de instalación requerido.
- [ ] Verificar que un error de tipos deliberado hace fallar la comprobación en una copia de prueba y que el ejemplo corregido compila.
- [ ] Dejar documentados los comandos realmente disponibles, sus resultados y cómo reproducirlos. No simular checks con scripts vacíos.
- [ ] Registrar lo aprendido sobre compatibilidad de versiones. Revisar la capacidad disponible antes de estimar el siguiente PR.

## Cierre del sprint

La guía de arranque debe servir a un segundo checkout sin pasos ocultos. Conservar evidencia local y de CI, el contrato HTTP y una captura de los estados normal y degradado sin datos privados. Si un check depende de una base inaccesible, registrar el bloqueo y mantener v0.1.0 abierta. Tras la aceptación, pasar a NEX-06 en el [backlog](../backlog.md).
