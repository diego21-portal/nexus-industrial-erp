# Alcance del MVP · v0.6.0

**Resultado buscado.** Completar con perfiles distintos una compra, su recepción y el trabajo que usa esos materiales. Repetir la prueba desde datos sintéticos y verificar los efectos con dos organizaciones independientes.

| Área | Incluido hasta v0.6.0 | Diferido |
| --- | --- | --- |
| Identidad | Inicio y cierre de sesión, expiración, revocación, organizaciones, membresías y permisos por rol. Usuarios de demo reproducibles. | Registro público, invitaciones por correo, recuperación autoservicio, MFA y SSO. |
| Inventario | Material, SKU, unidad, depósito, entradas, salidas, reservas, liberación, consumo, Kardex y conciliación. | Lotes, series, transferencias, QR, conversiones de unidades y valorización contable. |
| Compras | Proveedor, OC directa por líneas, precio, aprobación por permiso y límite, recepciones parciales y totales. | Solicitudes y cotizaciones comparadas, impuestos, devoluciones, presupuestos y PDF. |
| OT | Evaluación, aprobación, planificación básica, asignación, materiales, ejecución, control, cierre, cancelación e historial. | Horas y costos detallados, múltiples cuadrillas, Gantt y programación avanzada. |
| Transversal | Interfaz en español, estados de carga y error, autorización en API, auditoría, idempotencia, migraciones, datos sintéticos y CI. | Operación offline, multimoneda, servicios distribuidos y administración de infraestructura cloud. |

Los recortes propuestos permiten comprobar el circuito con una sola unidad por material y una moneda por organización. Una OC directa sustituye temporalmente la ronda de cotizaciones. Se revisarán estas decisiones con el flujo real de compras antes de ampliar el alcance.

## Aceptación del MVP

Usá esta lista para repetir la evaluación en cada instalación candidata. El informe registra los resultados y las limitaciones de v0.6.0. [Evidencia del MVP](../testing/v0.6.0.md).

- [ ] Desde una instalación limpia, crear o cargar dos organizaciones ficticias y perfiles con distintos permisos. La misma persona puede tener funciones diferentes en cada empresa.
- [ ] Ejecutar la [demo de aceptación](../testing/testing-strategy.md) por la web y explicar las entregas, la reserva ganadora, el consumo y el saldo final desde el historial.
- [ ] Repetir los casos RF-01 a RF-11 con evidencia según su nivel. Un replay, un rechazo de permiso o un fallo antes del commit no pueden duplicar el movimiento.
- [ ] Probar con conexiones independientes la concurrencia que la demo visual no demuestra. Conciliar movimientos y saldos tras las operaciones.
- [ ] Revisar [riesgos abiertos](../risk-register.md), documentar los límites de uso y adjuntar evidencia al PR del hito.

La OT se amplía en los hitos siguientes. Mantenimiento llega en v0.7.0 y las revisiones de planos en v0.8.0. Planificación, notificaciones e indicadores siguen en el [roadmap](../roadmap.md).
