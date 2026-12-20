# Mantenimiento preventivo · v0.7.0

Un plan preventivo programa una tarea periódica para un activo. Oficina técnica genera la orden cuando vence la intervención. La OT queda vinculada al activo, al plan y a su fecha de vencimiento. El historial del activo permite revisar el estado del trabajo y la conformidad al cerrarlo. [Reglas de mantenimiento](../requirements/SRS.md#6-mantenimiento-preventivo).

## Probá un cambio de rodamiento

1. Instalá las dependencias, levantá PostgreSQL y aplicá `pnpm db:migrate`. Cargá el seed de la demo con un identificador nuevo, por ejemplo `v07`. Conservá la contraseña sintética durante el recorrido. [Arranque](local-setup.md) · [Comandos del seed](../demo/README.md#preparar-la-demo-local).
2. Iniciá la API y la web en terminales separadas con `pnpm dev:api` y `pnpm dev:web`. Entrá con `oficina.v07@example.invalid`, elegí **Taller Norte · v07** y abrí **Mantenimiento**. Si usaste otro identificador de demo, empleá el sufijo y el nombre de taller que imprimió el seed.
3. Registrá un activo con código `PRENSA-01`, nombre **Prensa hidráulica** y ubicación **Línea A**. Abrí su detalle y creá un plan **Cambio preventivo de rodamiento**, con prioridad media, instrucciones **Revisar el eje y verificar el giro**, intervalo de **30 días** y una fecha inicial vencida. Este comando devuelve la fecha de ayer en UTC para usar en el ejemplo.

   ```bash
   node -p "new Date(Date.now() - 86400000).toISOString().slice(0, 10)"
   ```

4. Pulsá **Pausar plan** y comprobá que mantiene su vencimiento. Usá **Reanudar plan** y luego **Generar orden preventiva**. El plan avanza 30 días desde la fecha de la intervención original. La orden aparece como **Solicitada** dentro de **Órdenes de trabajo** y conserva el activo, el plan y el vencimiento de origen.
5. Desde `deposito.v07@example.invalid`, registrá una entrada de **2** unidades de `ROD-001` en `CENTRAL` con un motivo de demo. En la OT, oficina técnica evalúa el alcance y registra la necesidad de un rodamiento. **Supervisión** aprueba el trabajo desde `control.v07@example.invalid`.
6. Volvé a oficina técnica, planificá las fechas y agregá **1** unidad de `ROD-001` del depósito `CENTRAL`. Asigná la OT a `operario.v07@example.invalid` y reservá el material. El inventario queda con **2 físicas, 1 reservada y 1 disponible**.
7. Como operario, iniciá la OT, consumí **1** rodamiento y enviá el resultado a control. Como supervisión, registrá la conformidad y cerrá. El inventario queda con **1 física, 0 reservadas y 1 disponible**.
8. Desde supervisión, actualizá el detalle del activo. Revisá la conformidad en el **Historial del activo** y usá **Ver OT** para comprobar el resultado del trabajo.
9. Entrá como `sur.v07@example.invalid` y elegí **Taller Sur · v07**. Comprobá que su catálogo e historial excluyen la prensa del Taller Norte.

Abrí cada persona en un perfil separado del navegador o cerrá sesión al cambiar de cuenta. La cuenta de oficina del seed puede gestionar mantenimiento y planificar OT. La cuenta de supervisión dispone de lectura de mantenimiento y supervisión de OT. [Permisos](rbac.md#permisos-de-mantenimiento).

## Vencimientos y reintentos

Cada generación atiende el vencimiento más antiguo del plan. Las fechas usan `AAAA-MM-DD`, se comparan con el día actual en UTC y avanzan por días de calendario desde el vencimiento atendido. Un plan pausado conserva su próximo vencimiento. Si lo reanudás después de varios intervalos, podés atender los vencimientos atrasados uno por uno.

Si la web pierde la respuesta, usá **Reintentar generación**. Si integrás por API, repetí el mismo `dueDate` en el mismo plan. La respuesta conserva el `orderId` y devuelve `generated: false` cuando recupera una intervención confirmada. En una intención nueva se usa el siguiente vencimiento vigente. Si se cancela la OT que ya se generó, el vencimiento conserva su vínculo histórico con esa orden. La generación se activa desde la interfaz o mediante la API con los permisos correspondientes. [Contrato de mantenimiento](../api/maintenance.openapi.yaml) · [ADR de recurrencia](../adr/0007-preventive-maintenance.md).

## Verificación automatizada

Con PostgreSQL local descartable y migrado, liberá los puertos 3106 y 4173 para las aplicaciones que levanta Playwright. Ejecutá desde la raíz.

```powershell
pnpm build
pnpm exec playwright install --only-shell chromium
$env:NEXUS_IDENTITY_TEST_DB = 'disposable'
pnpm test:e2e e2e/maintenance.spec.mjs
```

En Bash, usá `NEXUS_IDENTITY_TEST_DB=disposable pnpm test:e2e e2e/maintenance.spec.mjs`. Playwright crea sus propios datos sintéticos y guarda las evidencias en `test-results/`. La prueba de concurrencia usa conexiones independientes de PostgreSQL. [Resultados y comandos de integración](../testing/v0.7.0.md). [Captura en escritorio](../demo/maintenance/historial-activo-1366.png) · [Captura en móvil](../demo/maintenance/historial-activo-375.png).

## Actualización desde v0.6.0

Conservá tu clon, tu `.env` y el volumen de Compose. Si guardás datos persistentes, detené las escrituras y hacé una copia antes de aplicar la migración. Usá un nombre de archivo nuevo para esa copia y guardá el identificador del commit v0.6.0. [Procedimiento local de copia y restauración](upgrade-v0.6.md#1-guardá-una-copia-de-la-base).

Después de integrar la candidata, actualizá `main` y aplicá los cambios desde la raíz.

```bash
git switch main
git pull --ff-only origin main
pnpm install --frozen-lockfile
docker compose up --wait db
pnpm db:migrate
```

Reiniciá la API y la web. Las OT antiguas conservan estado, versión, historial y reservas, y tienen vacío el origen preventivo. El propietario dispone del nuevo módulo y puede ampliarle los permisos a los roles existentes. Para repetir la demo con los perfiles actualizados, cargá un nuevo identificador de seed.

Si la actualización falla, conservá los mensajes de Prisma y la base del intento. Recuperá la copia previa en otra base vacía y usá el commit v0.6.0 para verificar sesión, compras e inventario en ella. [Ensayo de recuperación de v0.6.0](upgrade-v0.6.md#3-ensayá-una-restauración-en-una-base-vacía) · [Evidencia de la candidata](../testing/v0.7.0.md).
