# Demo de Nexus Industrial ERP v0.6.0

En el Taller Norte, una compra de **10 rodamientos** abastece dos órdenes de trabajo (OT) que requieren 7 unidades cada una. El depósito recibe en dos tandas. Solo una OT logra reservar. El operario consume 6, libera 1 y presenta el resultado a supervisión. Al cerrar, el Kardex debe quedar en **4 físicas, 0 reservadas y 4 disponibles**. El Taller Sur sirve como control de aislamiento.

## Recorrido grabado

El video muestra una ejecución real de Chromium con datos sintéticos, en ocho escenas y 37 segundos, sin audio. Se ven la compra, la aprobación, la pérdida de respuesta simulada y el reintento, la reserva rechazada, el consumo, el cierre, el Kardex y el cambio de empresa. [Descargar el video MP4](nexus-v060.mp4?raw=1).

| Pantalla | Qué comprobar |
| --- | --- |
| [Compra recibida](compras.png) | Dos remitos de 6 y 4 unidades para una sola orden. |
| [OT sin stock suficiente](faltante.png) | La orden solicita 7 y el sistema indica un faltante de 4. |
| [OT cerrada](cierre.png) · [Vista móvil](cierre-movil.png) | Conformidad, historial y referencias a la reserva, el consumo y la liberación. |
| [Saldos y Kardex](inventario.png) | Saldo final 4 / 0 / 4 y cinco movimientos. Las tres referencias de OT coinciden con su historial. |

## Preparar la demo local

Seguí los pasos de instalación y migración con Node 24.24.0, pnpm 12.29.0 y Docker Compose. Usá la base local con datos sintéticos. [Guía de instalación](../development/local-setup.md).

Desde la raíz, creá el conjunto de datos de demo. Elegí una contraseña temporal de al menos 15 caracteres y conservála hasta terminar el recorrido.

**PowerShell**

```powershell
$env:NEXUS_IDENTITY_TEST_DB = 'disposable'
$env:NEXUS_DEMO_ID = 'v06'
$env:NEXUS_DEMO_PASSWORD = [System.Net.NetworkCredential]::new('', (Read-Host 'Contraseña temporal para la demo' -AsSecureString)).Password
pnpm db:seed-demo
Remove-Item Env:NEXUS_DEMO_PASSWORD
```

**Bash**

```bash
read -r -s -p 'Contraseña temporal para la demo: ' NEXUS_DEMO_PASSWORD
printf '\n'
NEXUS_IDENTITY_TEST_DB=disposable NEXUS_DEMO_ID=v06 NEXUS_DEMO_PASSWORD="$NEXUS_DEMO_PASSWORD" pnpm db:seed-demo
unset NEXUS_DEMO_PASSWORD
```

El comando imprime los correos de la demo. Si ya existe `v06`, usá un identificador nuevo, por ejemplo `v06-b`. El comando conserva los datos del recorrido anterior. Usá el identificador que elegiste en el nombre del taller y en los correos de la tabla. Iniciá `pnpm dev:api` y `pnpm dev:web` en dos terminales y abrí <http://127.0.0.1:5173>. Para tener varios perfiles abiertos, usá perfiles de navegador separados o cerrá sesión al cambiar de cuenta.

| Cuenta con el identificador `v06` | Tarea |
| --- | --- |
| `compras.v06@example.invalid` | Crea y envía la compra a aprobación. |
| `control.v06@example.invalid` | Aprueba la compra hasta ARS 1.000, aprueba las OT y registra la conformidad. |
| `deposito.v06@example.invalid` | Registra recepciones y revisa saldos y Kardex. |
| `oficina.v06@example.invalid` | Solicita, evalúa, planifica, asigna y reserva. En el Taller Sur puede consultar las OT. |
| `operario.v06@example.invalid` | Ejecuta las OT que tiene asignadas. |
| `suplente.v06@example.invalid` | Está disponible para el caso de reasignación. |
| `admin.v06@example.invalid` | Administra el Taller Norte. |
| `sur.v06@example.invalid` | Administra el Taller Sur. |

## Ejecutar el circuito en pantalla

1. **Compras.** Elegí **Taller Norte · v06**. Creá una orden para **REP-01**, agregá 10 de **ROD-001** a ARS 100 por unidad, guardá el borrador y envialo a aprobación. **Supervisión** aprueba por ARS 1.000.
2. **Depósito.** Abrí la compra aprobada. Recibí 6 en **CENTRAL** con el comprobante **Remito A**. El saldo es **6 / 0 / 6**. Recibí las 4 restantes con **Remito B**. Comprobá **10 / 0 / 10** y dos remitos.
3. **Oficina técnica y supervisión.** Creá dos OT con títulos distintos. En cada una, evaluá el alcance y las necesidades de material. **Supervisión** aprueba y **Oficina técnica** completa la planificación, con fechas, un renglón de 7 unidades de **ROD-001** en **CENTRAL** y el mismo operario asignado.
4. **Oficina técnica.** Reservá **7** en una OT y luego intentá reservar **7** en la otra. La segunda muestra un faltante de **4** y el saldo se mantiene en **10 / 7 / 3**.
5. **Operario.** Abrí la orden con reserva, iniciá el trabajo, registrá un consumo de **6** y revisá **4 / 1 / 3** con **Depósito**. Liberá el sobrante de **1**, ingresá el resultado y envialo a control.
6. **Supervisión.** Ingresá la conformidad, cerrá y volvé a abrir la orden. Revisá el historial y las tres referencias al Kardex. **Depósito** comprueba **4 / 0 / 4** después de recargar.
7. **Oficina técnica.** Cambiá a **Taller Sur · v06** y verificá que sus órdenes no muestran las de Norte. La cuenta **sur** también encuentra vacíos el Kardex, las compras y las OT.

En cada saldo, los números representan **físico / reservado / disponible**. El paso 4 permite observar la regla de disponibilidad a mano. La prueba de integración disputa el saldo en dos conexiones PostgreSQL al mismo tiempo y comprueba un solo ganador. [Casos QA y comandos](../testing/v0.6.0.md).

## Reproducir la prueba con Chromium

Con la base local de pruebas migrada y el puerto **4173** y el **3106** disponibles, ejecutá desde la raíz:

```powershell
pnpm build
pnpm exec playwright install --only-shell chromium
$env:NEXUS_IDENTITY_TEST_DB = 'disposable'
pnpm test:e2e
```

En Bash, usá `NEXUS_IDENTITY_TEST_DB=disposable pnpm test:e2e` en el último paso. En Linux, si Playwright indica que faltan dependencias de Chromium, ejecutá `pnpm exec playwright install --with-deps --only-shell chromium`.

La prueba levanta la API y el build web, crea sus propias empresas de prueba y guarda capturas bajo `test-results/`. Simula la pérdida de respuesta **después** de confirmar la primera recepción y el consumo, repite ambas solicitudes con la misma clave y comprueba que no hay duplicados. Además, valida coincidencias con PostgreSQL, cambio de empresa, teclado y análisis de accesibilidad en las pantallas clave. [Prueba automatizada](../../e2e/mvp.spec.mjs).
