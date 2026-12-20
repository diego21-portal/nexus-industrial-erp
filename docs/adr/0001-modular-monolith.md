# ADR 0001 · Monolito modular

**Estado** · Implementado para el circuito del MVP v0.6.0.

## Contexto

Recibir una compra modifica el comprobante, los pendientes, el saldo y la auditoría. Cancelar una OT debe liberar las reservas aunque haya más de una línea. Las primeras entregas necesitan una forma concreta de comprobar la atomicidad de esos cambios.

## Alternativas

Un único conjunto de controladores con acceso libre a las tablas abarata el inicio y dificulta identificar quién cambia el stock. Separar servicios por dominio desde el principio obliga a resolver errores de red, consistencia distribuida y recuperación antes de demostrar la primera recepción.

## Decisión

Usar una API NestJS con módulos de identidad, inventario, compras y OT. Cada caso de uso coordina una transacción. Compras y OT delegan los movimientos en Inventario. La web accede a la API mediante REST. [Contrato OpenAPI de OT](../api/work-orders.openapi.yaml) · [Vistas C4](../architecture/c4.md).

## Consecuencias

La API se despliega como unidad. Mantener límites mediante interfaces internas, pruebas y revisión de dependencias. Si un módulo necesita escalar o fallar de forma independiente, medir esa demanda antes de separarlo. Las pruebas de recepción y de OT inducen un fallo y verifican el rollback completo. [Evidencia de v0.6.0](../testing/v0.6.0.md).
