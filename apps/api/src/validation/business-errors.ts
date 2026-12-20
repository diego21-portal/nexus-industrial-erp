import { randomUUID } from 'node:crypto';
import type { ServerResponse } from 'node:http';
import { type ArgumentsHost, Catch, type ExceptionFilter, HttpException, Logger } from '@nestjs/common';

const errors: Record<number, [string, string]> = {
  400: ['INVALID_INPUT', 'Revisá los datos de la solicitud.'],
  401: ['SESSION_EXPIRED', 'Volvé a iniciar sesión.'],
  403: ['FORBIDDEN', 'No tenés permiso para esta operación.'],
  404: ['NOT_FOUND', 'El recurso solicitado no está disponible.'],
  409: ['CONFLICT', 'Actualizá la orden antes de continuar.'],
  429: ['RATE_LIMITED', 'Esperá antes de volver a intentar.'],
  500: ['INTERNAL_ERROR', 'No se pudo completar la operación.'],
  503: ['UNAVAILABLE', 'El servicio no está disponible.'],
};

@Catch()
export class BusinessErrors implements ExceptionFilter {
  catch(error: unknown, host: ArgumentsHost) {
    const correlationId = randomUUID();
    const status = error instanceof HttpException ? error.getStatus() : 500;
    const detail = error instanceof HttpException ? error.getResponse() : null;
    const [fallback, description] = errors[status] ?? errors[500];
    const code = status === 409 && detail && typeof detail === 'object' && 'code' in detail
      && typeof detail.code === 'string' ? detail.code : fallback;
    const message = (status === 400 || status === 409) && error instanceof HttpException ? error.message : description;
    Logger.warn({ code, correlationId, status }, 'BusinessApi');
    const response = host.switchToHttp().getResponse<ServerResponse>();
    response.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    response.end(JSON.stringify({ code, message, correlationId }));
  }
}
