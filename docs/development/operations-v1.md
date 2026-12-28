# Recorrido v1.0.0 · de la compra al indicador

La misma intervención recorre compras, inventario, mantenimiento, planos, agenda, ejecución, avisos e indicadores. Usá cuentas sintéticas y una base local descartable. [Instalación](local-setup.md) · [Seed y cuentas](../demo/README.md).

1. Cargá el seed con un identificador nuevo, por ejemplo `v10`. Iniciá sesión en Taller Norte. Con Compras, emití una OC para `REP-01` de dos rodamientos `ROD-001` a ARS 100. Supervisión aprueba y Depósito recibe las dos unidades en `CENTRAL`.
2. Con Oficina técnica, registrá una prensa en **Mantenimiento** y un plan preventivo con primer vencimiento hoy UTC. Generá la OT. Evaluá el trabajo y pedí aprobación a Supervisión.
3. Registrá un plano PDF sintético y subí la revisión. Supervisión la aprueba. Planificá la OT con dos unidades de `ROD-001` y adjuntá la revisión aprobada. [Ejemplo de PDF y permisos](documents.md).
4. Asigná el trabajo a Operario. En **Agenda de producción**, reservá en la máquina del plan una franja que incluya la ejecución y el cierre. Usá fechas UTC. Reservá los dos rodamientos.
5. Con Operario, abrí **Avisos**. Verificá que la asignación y el horario correspondan a la misma OT. Marcá un aviso como leído y recargá. Abrí la OT, descargá el plano, iniciá, consumí uno, liberá el restante y enviá a control.
6. Con Supervisión, cerrá la OT con conformidad. Depósito verifica el saldo **1 físico, 0 reservado y 1 disponible**. Con Administración, abrí **Indicadores** y elegí un período que incluya el momento de cierre y consumo en UTC. La prensa debe mostrar un cierre, puntual si ocurrió hasta el fin de la franja, y `1,000` de `ROD-001` consumido.
7. Cambiá a Taller Sur con Oficina técnica. Comprobá que los datos de la intervención de Taller Norte quedan fuera del panel.

## Reglas visibles

**Avisos.** La bandeja recupera eventos persistentes de asignación, reasignación, reserva o cambio de franja y liberación de franja. Los eventos cuentan como avisos del responsable que los recibió. La lectura requiere que el actor conserve permiso de ejecución y asignación a la OT. Marcar como leído conserva un acuse único por empresa, evento y usuario. El aviso y el acuse sobreviven a reinicios. La bandeja usa consulta desde la interfaz.

**Puntualidad de cierres.** El denominador cuenta OT de un activo cerradas dentro del período UTC y con franja vigente. El numerador cuenta los cierres de ese conjunto hasta el fin de la franja, incluido ese instante. Una franja detectada después del cierre queda sujeta a las reglas de edición de OT. Las OT sin franja quedan fuera del denominador.

**Consumo por activo.** El período se aplica al momento del movimiento `CONSUME`. La atribución usa el activo preventivo o, en una OT manual, la máquina de la agenda. Se suman cantidades exactas por activo y material en la unidad de ese material. Las salidas manuales, reservas y liberaciones quedan fuera. Un activo sin movimientos no aporta filas.

Los dos indicadores requieren lectura de todas las OT y de Producción. El consumo exige además lectura de Inventario. Los períodos se expresan como `[desde, hasta)` en UTC y admiten hasta 90 días. [OpenAPI](../api/operations.openapi.yaml) · [Evidencia de pruebas](../testing/v1.0.0.md).
