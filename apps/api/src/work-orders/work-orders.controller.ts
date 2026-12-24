import type { IncomingMessage, ServerResponse } from 'node:http';
import { Body, Controller, Get, Header, Param, ParseUUIDPipe, Post, Query, Req, Res, UseFilters } from '@nestjs/common';
import { AuthService } from '../auth/auth.service.js';
import { sendPdf } from '../documents/pdf.js';
import { BusinessErrors } from '../validation/business-errors.js';
import { WorkOrdersService } from './work-orders.service.js';

@Controller('api/organizations/:organizationId/work-orders')
@UseFilters(BusinessErrors)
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

  @Get(':id/documents/options')
  @Header('Cache-Control', 'no-store')
  async documentOptions(
    @Req() request: IncomingMessage,
    @Param('organizationId', ParseUUIDPipe) organizationId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: Record<string, unknown>,
  ) {
    const { userId } = await this.auth.requireSession(request);
    return this.orders.documentOptions(userId, organizationId, id, query);
  }

  @Get(':id/documents/:revisionId/file')
  async documentFile(
    @Req() request: IncomingMessage,
    @Res() response: ServerResponse,
    @Param('organizationId', ParseUUIDPipe) organizationId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('revisionId', ParseUUIDPipe) revisionId: string,
  ) {
    const { userId } = await this.auth.requireSession(request);
    sendPdf(response, await this.orders.documentFile(userId, organizationId, id, revisionId));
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
