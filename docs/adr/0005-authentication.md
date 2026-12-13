# ADR 0005 · Sesiones revocables para la aplicación web

**Estado** · Implementado para v0.2.0 con sesión de servidor y autenticación web del mismo origen.

## Contexto y alternativas

El MVP tendrá un cliente web React y una API REST NestJS bajo el mismo origen HTTPS. Un operario debe poder cerrar sesión en una terminal compartida y un administrador debe poder retirar accesos. Los JWT autónomos exigirían resolver cómo acortar la vigencia de permisos obsoletos. Un proveedor externo de identidad puede tener sentido al incorporar SSO corporativo.

## Decisión propuesta

- **Credenciales.** Argon2id asíncrono de Node con salt aleatorio individual, 19 MiB, dos iteraciones y paralelismo uno. El arranque fija Node 24.24.0 y el límite de autenticación acota verificaciones concurrentes. Falta medir el coste bajo carga representativa. [OWASP sobre almacenamiento de contraseñas](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html).
- **Sesión.** PostgreSQL guarda el digest del identificador opaco, el usuario, el contexto, las fechas y la revocación. La inactividad vence en 30 minutos y la duración absoluta en 8 horas. El identificador viaja en una cookie de sesión de servidor. Cambiar de organización reemplaza la cookie y conserva el vencimiento absoluto. Cerrar sesión revoca la sesión en PostgreSQL y expira la cookie. [OWASP sobre sesiones](https://cheatsheetseries.owasp.org/cheatsheets/Session_Management_Cheat_Sheet.html).
- **CSRF.** Las mutaciones requieren un token ligado a la sesión y un origen válido. Se comprueba `Referer` cuando falta `Origin`. El login usa un desafío de un solo uso de hasta 10 minutos. Pedir el desafío, actualizar la inactividad y limpiar el contexto de sesión son operaciones auxiliares del ciclo de vida de la sesión. [OWASP sobre CSRF](https://cheatsheetseries.owasp.org/cheatsheets/Cross-Site_Request_Forgery_Prevention_Cheat_Sheet.html).

## Consecuencias y evidencia exigida

Cada petición protegida comprueba la vigencia de la sesión. Los permisos iniciales se resuelven según la [membresía vigente](0004-tenancy.md). Ante una revocación, se elimina el contexto activo y se mantiene el acceso que la persona conserva en otras empresas.

En HTTPS, las cookies usan prefijo `__Host-`, `Secure`, `HttpOnly`, `SameSite=Lax`, `Path=/` y carecen de `Domain`. El desarrollo puede habilitar HTTP solo en loopback mediante configuración explícita. El límite por proceso de esta versión se deberá revisar antes de operar con varias réplicas. También queda pendiente una política operativa de retención para sesiones revocadas o vencidas.

El [contrato y la demo](../development/identity.md) describen cómo comprobar el flujo. La prueba de integración prepara vencimientos en PostgreSQL, verifica la rotación y revocación y comprueba que los rechazos por CSRF y por origen conservan las organizaciones.
