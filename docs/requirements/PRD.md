# PRD · De la compra al trabajo terminado

## Problema a validar

Un comprador sabe lo que encargó. El depósito conoce lo que recibió. Oficina técnica necesita saber cuánto puede comprometer sin interrumpir otros trabajos. Si cada área usa un saldo distinto, una compra repetida o dos reservas simultáneas pueden dejar una OT sin repuestos.

El producto debe mostrar cantidades con su origen, comunicar qué impide avanzar y permitir que cada perfil resuelva el siguiente paso dentro de su organización.

| Perfil | Decisión que necesita tomar | Información o acción prioritaria |
| --- | --- | --- |
| Administración | ¿Quién puede operar en esta empresa? | Membresías, roles y revocación. |
| Compras | ¿Qué falta pedir o recibir? | Proveedor, líneas, importes, aprobación y cantidades pendientes. |
| Supervisión | ¿Corresponde aprobar o cerrar? | Monto, responsable, estado de la OT y resultado del control. |
| Depósito | ¿Qué llegó y qué puedo entregar? | OC aprobada, cantidades por línea, saldo físico, reservado y disponible. |
| Oficina técnica | ¿Qué trabajo está listo para asignar? | Prioridad, plan, responsable, materiales y faltantes. |
| Operación | ¿Qué debo ejecutar y cuántos repuestos usé? | OT asignada, reserva, consumo, liberación y envío a control. |

## Experiencia mínima

1. Elegir empresa entre las habilitadas. Mostrarla durante toda la operación, incluso al confirmar acciones.
2. Preparar y aprobar una orden de compra (OC). El personal de depósito debe reconocer qué líneas admiten recepción parcial.
3. Registrar la entrega una sola vez aunque se pierda la respuesta. Mostrar el comprobante persistido y lo pendiente.
4. Asignar una orden de trabajo (OT). Al reservar, mostrar lo disponible. Si otra OT obtiene primero las unidades, conservar la solicitud para revisarla y actualizar el saldo.
5. Consumir, liberar sobrantes y cerrar tras revisión. Desde la OT se debe poder explicar la salida de material y rastrear sus movimientos de inventario. La trazabilidad por lote queda para una ampliación.

## Cómo se validará

Observar una demo con los perfiles anteriores y preguntar cuánto queda por recibir, cuánto se puede prometer a otra OT y quién autorizó el cierre. Registrar en qué pantalla se obtiene cada respuesta, pasos bloqueados, errores y correcciones manuales. La hipótesis queda pendiente si para responder hace falta editar la base o consultar un registro técnico privado.

La [definición del MVP](MVP.md) fija el corte funcional. La [SRS](SRS.md) describe los estados que respaldan estas pantallas.
