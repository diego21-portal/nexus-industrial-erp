# Requisitos funcionales

Cada fila define un criterio de aceptación. La SRS especifica las reglas y la estrategia describe cómo comprobarlas. [SRS](SRS.md) · [Estrategia](../testing/testing-strategy.md) · [Resultados de v0.6.0](../testing/v0.6.0.md) · [Resultados de v0.7.0](../testing/v0.7.0.md) · [Resultados de v0.8.0](../testing/v0.8.0.md) · [Resultados de v0.9.0](../testing/v0.9.0.md).

| ID | Entrega | Capacidad y criterio observable | Prueba |
| --- | --- | --- | --- |
| RF-01 | v0.2.0 | Autenticar a un usuario de demo. Al cerrar, revocar o expirar su sesión, una nueva petición protegida falla sin cambiar datos. | QA-01 |
| RF-02 | v0.2.0 | Crear organizaciones y gestionar membresías. Una persona que pierde acceso a A conserva su acceso válido a B y deja de obtener resultados de A inmediatamente en su próxima petición. | QA-02 |
| RF-03 | v0.3.0 | Resolver roles por membresía. Rechazar operaciones sin permiso y excluir datos de otra empresa de detalle, listas, totales y estado web. | QA-03 |
| RF-04 | v0.4.0 | Registrar materiales y depósitos. Un SKU normalizado puede existir en dos empresas, una sola vez por empresa. Impedir referencias cruzadas. | QA-04 |
| RF-05 | v0.4.0 | Mostrar físico, reservado, disponible y Kardex por material y depósito. Rechazar salidas superiores al disponible y reconstruir saldos desde movimientos. | QA-05 |
| RF-06 | v0.4.0 → v0.6.0 | Reservar, consumir y liberar. Con 10 disponibles y dos solicitudes de 7 solo una se confirma. Repetir la reserva con la misma clave no altera la cantidad. Integrar con OT en v0.6.0. | QA-06 |
| RF-07 | v0.5.0 | Mantener proveedores y emitir OC. Con permiso y límite igual al total, otro actor puede aprobar. Sin permiso, con límite menor o como creador, no puede hacerlo. | QA-07 |
| RF-08 | v0.5.0 | Recibir 6 de 10, repetir la entrega con la misma clave y recibir 4. Persisten dos recepciones que suman 10 unidades. Se rechaza la sobreentrega. | QA-08 |
| RF-09 | v0.6.0 | Recorrer el ciclo de OT con transiciones autorizadas y control de versión. Cancelar antes del inicio libera reservas una vez. Cerrar con remanente falla. | QA-09 |
| RF-10 | Desde v0.2.0 | Atribuir cada cambio crítico confirmado a su actor y organización. Conservar historial y distinguir reintentos, rechazos y reversiones sin almacenar secretos. | QA-10 |
| RF-11 | v0.6.0 | Completar el circuito con dos empresas, recargar la vista y comprobar 4 unidades físicas, 0 reservadas, 4 disponibles en A e historial aislado de B. | QA-11 |
| RF-12 | v0.7.0 | Registrar activos con códigos únicos por empresa y planes con vencimiento e intervalo válidos. Pausar y reanudar conservando el vencimiento. Restringir cada operación al permiso y la empresa vigentes. | QA-16 |
| RF-13 | v0.7.0 | Generar una OT `SOLICITADA` una vez por plan y vencimiento, incluso ante reintentos y concurrencia. Avanzar el plazo desde la fecha atendida en la misma transacción y revertir toda la operación si falla. | QA-17 |
| RF-14 | v0.7.0 | Completar una OT preventiva con perfiles distintos. El historial del activo conserva origen, estado y conformidad según el alcance de OT de quien consulta. Otra empresa queda aislada de la intervención. | QA-18 |
| RF-15 | v0.8.0 | Registrar un código normalizado por plano y empresa. Cargar un PDF de hasta 2 MiB, reintentar la misma carga sin duplicarla y aprobarlo como otra persona autorizada. | QA-19 |
| RF-16 | v0.8.0 | Vincular a la OT una revisión aprobada antes de ejecutarla. Conservar esa revisión al cerrar la orden y aprobar una revisión posterior del mismo plano. | QA-20 |
| RF-17 | v0.8.0 | Autorizar cada descarga por permiso en el catálogo o alcance de OT. Impedir la descarga a otra empresa o si se perdió la autorización. | QA-21 |
| RF-18 | v0.9.0 | Consultar franjas UTC de máquinas y OT por empresa con los dos permisos de lectura. Rechazar accesos ajenos y edición por un perfil de consulta. | QA-22 |
| RF-19 | v0.9.0 | Reservar, reprogramar y liberar la franja de una OT. Admitir contigüidad y rechazar solapamientos ante concurrencia. Al fallar un cambio conservar la franja y la versión previas. La cancelación libera en la misma transacción. | QA-23 |
| RF-20 | v0.9.0 | Registrar dependencias acíclicas entre órdenes de la misma empresa. Si ambas tienen franja, exigir precedencia al vincularlas y al reprogramar. Conservar un evento por cambio confirmado y recuperar su recibo al repetirlo. | QA-24 |

RF-06 se verifica en el servicio interno de Inventario y en la integración de OT. La ruta de reserva requiere una OT asignada de la organización autorizada.

| ID | Versión | Requisito | Prueba |
| --- | --- | --- | --- |
| RF-21 | v1.0.0 | Mostrar al responsable avisos persistidos de asignación o franja. Cada evento y destinatario admiten un solo acuse de lectura. Revalidar la membresía y la asignación al consultar o acusar. | QA-25 |
| RF-22 | v1.0.0 | Conciliar cierres puntuales y consumo exacto por activo, material y unidad en un período UTC. Proteger la consulta por empresa y permisos de OT, Producción e Inventario. | QA-26 |
| RF-23 | v1.0.0 | Recorrer la intervención con una interfaz adaptable y metadatos web instalables. Servir el build y la API en el mismo origen en despliegues configurados. | QA-27, QA-28 |
