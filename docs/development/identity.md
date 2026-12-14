# Identidad y organizaciones · v0.2.0

## Provisionar cuentas locales

Desde la raíz, arrancá PostgreSQL con Compose y aplicá las migraciones con `pnpm db:migrate`. Usá correos y contraseñas sintéticos. Este comando de provisión usa el rol local `nexus_migrator`. Si el correo ya existe conserva sus datos y su contraseña.

```powershell
$env:NEXUS_SEED_EMAIL = 'gestor@example.invalid'
$env:NEXUS_SEED_DISPLAY_NAME = 'Gestor de demo'
$env:NEXUS_SEED_PASSWORD = Read-Host -MaskInput 'Contraseña de demo (mínimo 15 caracteres)'
try {
    pnpm db:provision-user
} finally {
    Remove-Item Env:\NEXUS_SEED_PASSWORD
}
```

Repetí con otro correo como `operario@example.invalid`. Iniciá sesión en [Nexus local](http://127.0.0.1:5173) y seguí este recorrido.

1. Creá dos empresas con la cuenta gestora. Cada creación asigna el rol `OWNER` al actor en esa empresa.
2. Elegí cada empresa y agregá la cuenta operaria por correo. La persona recibe el rol `MEMBER`.
3. Abrí la cuenta operaria en otro perfil del navegador. Elegí la primera empresa y dejá la sesión abierta.
4. Revocá la membresía en la primera empresa desde la cuenta gestora. En la sesión operaria, actualizá la pantalla. La primera empresa deja de aparecer y la segunda conserva su acceso.
5. Cerrá sesión con el botón de la cuenta operaria. La sesión anterior queda invalidada en el servidor.

La membresía propietaria se conserva. Desde la v0.3.0, el propietario puede asignar un rol personalizado por organización a cada miembro activo. La [guía de roles y permisos](rbac.md) documenta el contrato, la delegación y el paso de verificación entre empresas.

## Contrato HTTP

El navegador trabaja desde el mismo origen mediante el proxy de Vite. Todas las mutaciones usan `X-CSRF-Token` y deben proceder del `APP_ORIGIN` configurado. Si el navegador omite `Origin`, se comprueba el origen de `Referer`.

| Operación | Resultado |
| --- | --- |
| `GET /api/auth/csrf` | Entrega el token del desafío previo al login y su cookie temporal. |
| `POST /api/auth/login` | Recibe correo y contraseña. Devuelve el usuario y el contexto de sesión con un nuevo token CSRF. |
| `GET /api/auth/session` | Recupera el usuario, el contexto vigente y su token CSRF, o devuelve `401`. |
| `POST /api/auth/organization` | Activa una empresa con membresía vigente y sustituye la sesión. El cliente guarda en memoria el nuevo token CSRF de la respuesta. |
| `POST /api/auth/logout` | Revoca la sesión en PostgreSQL, expira la cookie y devuelve `204`. |
| `GET /api/organizations` | Lista las organizaciones de la cuenta con membresía activa. |
| `POST /api/organizations` | Crea una organización y su membresía propietaria en una transacción. |
| `GET /api/organizations/:id` | Consulta el detalle con membresía activa. |
| `GET /api/organizations/:id/members` | Lista membresías vigentes para su propietario. |
| `POST /api/organizations/:id/members` | Agrega o reactiva al miembro existente identificado por correo. |
| `DELETE /api/organizations/:id/members/:userId` | Revoca la membresía del operario. |

La API devuelve `404` para empresas ajenas o inexistentes y `403` para una acción vedada en una empresa accesible. Las credenciales incorrectas y las cuentas desconocidas comparten una respuesta pública. La auditoría de cambios confirmados registra actor, acción y organización cuando corresponde. El rol `nexus_app` puede insertar esos eventos.

## Configuración de seguridad

- Las contraseñas se derivan con Argon2id y salt individual. La sesión dura hasta 8 horas y vence tras 30 minutos de inactividad. El desafío de login vence a los 10 minutos.
- Con HTTPS, las cookies usan prefijo `__Host-`, `Secure`, `HttpOnly`, `SameSite=Lax` y `Path=/`. El HTTP de loopback requiere la opción local explícita `AUTH_ALLOW_INSECURE_LOCAL_HTTP=true`. Usá un único origen para la web y la API y HTTPS en entornos compartidos.
- El límite de intentos se aplica por proceso. Una instalación con varias réplicas requerirá un control compartido y una estrategia de limpieza de sesiones vencidas. Consultá el [ADR de autenticación](../adr/0005-authentication.md).

El workflow reproduce permisos, expiración, CSRF, aislamiento y revocación con PostgreSQL real. `pnpm --filter @nexus/api test:identity` es el comando de integración después del build y de la migración, con URLs de aplicación y migración de una base descartable y `NEXUS_IDENTITY_TEST_DB=disposable`.
