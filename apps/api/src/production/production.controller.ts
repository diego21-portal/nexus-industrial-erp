import type { IncomingMessage } from 'node:http';
import { Controller, Get, Header, Param, ParseUUIDPipe, Query, Req, UseFilters } from '@nestjs/common';
import { AuthService } from '../auth/auth.service.js';
import { BusinessErrors } from '../validation/business-errors.js';
import { ProductionService } from './production.service.js';

@Controller('api/organizations/:organizationId/production')
@UseFilters(BusinessErrors)
export class ProductionController {
  constructor(private readonly auth: AuthService, private readonly production: ProductionService) {}

  @Get('orders')
  @Header('Cache-Control', 'no-store')
  async orders(
    @Req() request: IncomingMessage, @Param('organizationId', ParseUUIDPipe) organizationId: string,
    @Query() query: Record<string, unknown>,
  ) {
    const { userId } = await this.auth.requireSession(request);
    return this.production.orders(userId, organizationId, query);
  }

  @Get('orders/:id')
  @Header('Cache-Control', 'no-store')
  async order(
    @Req() request: IncomingMessage, @Param('organizationId', ParseUUIDPipe) organizationId: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    const { userId } = await this.auth.requireSession(request);
    return this.production.order(userId, organizationId, id);
  }

  @Get('assets')
  @Header('Cache-Control', 'no-store')
  async assets(
    @Req() request: IncomingMessage, @Param('organizationId', ParseUUIDPipe) organizationId: string,
    @Query() query: Record<string, unknown>,
  ) {
    const { userId } = await this.auth.requireSession(request);
    return this.production.assets(userId, organizationId, query);
  }

  @Get('agenda')
  @Header('Cache-Control', 'no-store')
  async agenda(
    @Req() request: IncomingMessage, @Param('organizationId', ParseUUIDPipe) organizationId: string,
    @Query() query: Record<string, unknown>,
  ) {
    const { userId } = await this.auth.requireSession(request);
    return this.production.agenda(userId, organizationId, query);
  }
}
