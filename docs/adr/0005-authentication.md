# ADR 0005 · Sesiones revocables para la aplicación web

**Estado propuesto** · 12 de diciembre de 2026 · Validar en v0.2.0.

## Contexto y alternativas

El MVP tendrá un cliente web React y una API REST NestJS bajo el mismo origen HTTPS. Un operario debe poder cerrar sesión en una terminal compartida y un administrador debe poder retirar accesos. Los JWT autónomos exigirían resolver cómo acortar la vigencia de permisos obsoletos. Un proveedor externo de identidad puede tener sentido al incorporar SSO corporativo.

## Decisión propuesta

- **Credenciales.** Usar Argon2id con salt individual generado por la biblioteca. Partir de 19 MiB, dos iteraciones y paralelismo uno, y medir coste bajo carga antes de fijar parámetros. [OWASP sobre almacenamiento de contraseñas](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html).
- **Sesión.** Generar un identificador opaco con un generador criptográfico. Guardar su digest en PostgreSQL junto al usuario, vencimientos por inactividad y absoluto, y estado de revocación. Entregar el identificador únicamente en una cookie con prefijo `__Host-`, `Secure`, `HttpOnly`, `SameSite=Lax`, `Path=/` y sin atributo `Domain`. Rotarlo al autenticar y cambiar privilegios. Al cerrar sesión, revocar en el servidor y expirar la cookie. [OWASP sobre sesiones](https://cheatsheetseries.owasp.org/cheatsheets/Session_Management_Cheat_Sheet.html).
- **CSRF.** Exigir en cada cambio de estado un token impredecible ligado a la sesión, enviado en una cabecera y validado por la API. Proteger también el login con una sesión anónima breve que se descarta al autenticar. Verificar el origen contra el configurado, con `Referer` como respaldo si falta `Origin`. Rechazar si no se puede comprobar. Reservar `GET` para lecturas. [OWASP sobre CSRF](https://cheatsheetseries.owasp.org/cheatsheets/Cross-Site_Request_Forgery_Prevention_Cheat_Sheet.html).

## Consecuencias y evidencia exigida

Cada petición protegida consulta el estado de la sesión. Prever limpieza de sesiones vencidas y denegar acceso si no se puede validar su vigencia. Los permisos se resuelven según la [membresía vigente](0004-tenancy.md).

Antes de aceptar el ADR, documentar los tiempos elegidos para terminales compartidas y medir el coste de autenticación. Probar con reloj controlado ambos vencimientos, rotación y revocación. Verificar en navegador los atributos de cookie y el rechazo de mutaciones con origen ajeno o token ausente, incorrecto o de otra sesión. Comprobar que el rechazo deja el negocio intacto.
