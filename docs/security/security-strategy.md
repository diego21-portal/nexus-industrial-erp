# Seguridad del MVP

Controles del MVP y sus extensiones hasta v0.8.0. La prioridad es proteger el aislamiento entre empresas, preservar el stock y atribuir los cambios a una persona autorizada. [Verificaciones del MVP](../testing/v0.6.0.md) · [Verificaciones de planos](../testing/v0.8.0.md).

## Límites de confianza

| Límite y riesgo | Control previsto | Evidencia para el PR |
| --- | --- | --- |
| Navegador → API. Suplantación o petición involuntaria. | HTTPS, [sesiones revocables y CSRF](../adr/0005-authentication.md), respuestas genéricas de login y límite de intentos por cuenta y origen. | Pruebas HTTP de expiración, cierre y límite de intentos. Prueba de navegador con dos sesiones. |
| React → API. Cambio de organización con datos anteriores en pantalla. | Incluir usuario y organización en claves de caché. Al salir o cambiar de empresa, limpiar datos anteriores y descartar respuestas tardías. | Demorar una respuesta de A y cambiar a B. Ninguna fila, cantidad ni nombre de A reaparece. |
| API → dominio. Acción fuera de rol o sobre un objeto ajeno. | Denegar por defecto y aplicar el [contexto por organización](../adr/0004-tenancy.md) a cada petición. Verificar también monto, estado, asignación y demás condiciones de la [SRS](../requirements/SRS.md). | Probar tanto el caso permitido como su rechazo por rol, empresa y membresía revocada. Incluir listados, totales e historial. |
| Entrada → almacenamiento → pantalla. Datos inesperados, SQL injection o XSS. | Validar tipos, tamaños y campos permitidos. Parametrizar consultas y limitar columnas de ordenamiento. Mostrar las descripciones como texto y evitar HTML sin sanitizar. | Rechazar campos reservados al servidor. Verificar que el texto de una OT se muestra literalmente y no altera el documento. |
| API → PostgreSQL. Reintentos, concurrencia o fallo parcial. | Aplicar restricciones, idempotencia y transacciones con auditoría. Separar permisos de migración y ejecución. | Repetir una recepción, competir por stock e interrumpir una transacción. Reconciliar documentos, movimientos, saldos y auditoría. |
| Carga y descarga de planos. Acceso cruzado, archivo demasiado grande o tratamiento como contenido web. | Aceptar PDF pequeños y comprobar tipo y marcadores. Verificar empresa y alcance para cada revisión. Servir como adjunto privado con nombre controlado y sin caché. | QA-19 a QA-21 con archivos sintéticos, otra empresa, permisos de catálogo y OT asignada. |
| Repositorio → CI → entorno. Exposición de secretos o datos industriales. | Usar datos sintéticos, secretos por entorno, permisos mínimos de CI, lockfile y revisión de dependencias. Excluir credenciales, dumps y archivos privados. | Revisar el diff y los artefactos de CI antes de publicar. Verificar que el build web solo incluye configuración pública. |

## Qué debe quedar registrado

**Cambios confirmados.** El historial de OT y su evento de auditoría registran actor, organización, acción y fecha UTC. El historial vincula la entidad, la versión y los movimientos. Si falla la escritura de auditoría, se revierte la operación. El reintento autorizado conserva el mismo evento de negocio. La API acota la lectura del historial por organización y permiso. El rol de aplicación puede insertar eventos y carece de permisos para editarlos o borrarlos.

**Accesos y rechazos.** Los errores de OT registran estado HTTP, código e identificador de correlación fuera de la transacción de negocio. Usar la referencia del error para seguir ese rechazo en los logs de API. Excluir de logs, trazas y auditoría las contraseñas, los hashes de credenciales, las cookies, los tokens, las cadenas de conexión y los cuerpos completos de las peticiones. Omitir detalles internos en las respuestas de error. La política de retención y la observabilidad centralizada se definirán al preparar la operación con datos reales.

## Criterio para avanzar

Cada función nueva debe identificar su acción, recursos, autorización, fallo esperado y evidencia en la [estrategia de testing](../testing/testing-strategy.md). Un acceso cruzado, un efecto sin permiso, una filtración de secretos o una mutación crítica sin auditoría bloquean la entrega afectada. Los PDF de demo se validan por tipo, tamaño y marcadores. Para operar con archivos reales, revisar la política de formatos, el análisis de contenido y la retención de copias. Revisar también los límites y el aislamiento antes de incorporar jobs o exportaciones. [Decisión de planos](../adr/0008-drawing-revisions.md).

## Referencias

Fuentes consultadas el 12 de diciembre de 2026, incluidas las enlazadas en ambos ADR. Se propone usar [OWASP ASVS](https://asvs.owasp.org/) para seleccionar verificaciones por versión, junto con las guías OWASP de [autenticación](https://cheatsheetseries.owasp.org/cheatsheets/Authentication_Cheat_Sheet.html), [autorización](https://cheatsheetseries.owasp.org/cheatsheets/Authorization_Cheat_Sheet.html) y [registro seguro](https://cheatsheetseries.owasp.org/cheatsheets/Logging_Cheat_Sheet.html).
