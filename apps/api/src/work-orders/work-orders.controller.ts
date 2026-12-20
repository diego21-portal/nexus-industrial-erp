import { randomUUID } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import {
  type ArgumentsHost, Body, Catch, Controller, type ExceptionFilter, Get, Header,
  HttpException, Logger, Param, ParseUUIDPipe, Post, Query, Req, UseFilters,
} from '@nestjs/common';
import { AuthService } from '../auth/auth.service.js';
import { WorkOrdersService } from './work-orders.service.js';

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
class WorkOrderErrors implements ExceptionFilter {
  catch(error: unknown, host: ArgumentsHost) {
    const correlationId = randomUUID();
    const status = error instanceof HttpException ? error.getStatus() : 500;
    const detail = error instanceof HttpException ? error.getResponse() : null;
    const [fallback, description] = errors[status] ?? errors[500];
    const code = status === 409 && detail && typeof detail === 'object' && 'code' in detail
      && typeof detail.code === 'string' ? detail.code : fallback;
    const message = (status === 400 || status === 409) && error instanceof HttpException ? error.message : description;
    Logger.warn({ code, correlationId, status }, 'WorkOrders');
    const response = host.switchToHttp().getResponse<ServerResponse>();
    response.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    response.end(JSON.stringify({ code, message, correlationId }));
  }
}

@Controller('api/organizations/:organizationId/work-orders')
@UseFilters(WorkOrderErrors)
export class WorkOrdersController {
  constructor(
    private readonly auth: AuthService,
    private readonly orders: WorkOrdersService,
  ) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  async list(
    @Req() request: IncomingMessage,
    @Param('organizationId', ParseUUIDPipe) organizationId: string,
    @Query() query: Record<string, unknown>,
  ) {
    const { userId } = await this.auth.requireSession(request);
    return this.orders.list(userId, organizationId, query);
  }

  @Get('catalog')
  @Header('Cache-Control', 'no-store')
  async catalog(
    @Req() request: IncomingMessage,
    @Param('organizationId', ParseUUIDPipe) organizationId: string,
  ) {
    const { userId } = await this.auth.requireSession(request);
    return this.orders.catalog(userId, organizationId);
  }

  @Get(':id')
  @Header('Cache-Control', 'no-store')
  async detail(
    @Req() request: IncomingMessage,
    @Param('organizationId', ParseUUIDPipe) organizationId: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    const { userId } = await this.auth.requireSession(request);
    return this.orders.detail(userId, organizationId, id);
  }

  @Post()
  @Header('Cache-Control', 'no-store')
  async create(
    @Req() request: IncomingMessage,
    @Param('organizationId', ParseUUIDPipe) organizationId: string,
    @Body() body: unknown,
  ) {
    const { userId } = await this.auth.requireMutation(request);
    return this.orders.create(userId, organizationId, body);
  }

  @Post(':id/:action')
  @Header('Cache-Control', 'no-store')
  async act(
    @Req() request: IncomingMessage,
    @Param('organizationId', ParseUUIDPipe) organizationId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('action') action: string,
    @Body() body: unknown,
  ) {
    const { userId } = await this.auth.requireMutation(request);
    return this.orders.act(userId, organizationId, id, action, body);
  }
}
