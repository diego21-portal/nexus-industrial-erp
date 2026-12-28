import type { IncomingMessage } from 'node:http';
import { Body, Controller, Get, Header, Param, ParseUUIDPipe, Put, Query, Req, UseFilters } from '@nestjs/common';
import { AuthService } from '../auth/auth.service.js';
import { BusinessErrors } from '../validation/business-errors.js';
import { OperationsService } from './operations.service.js';

@Controller('api/organizations/:organizationId/operations')
@UseFilters(BusinessErrors)
export class OperationsController {
  constructor(private readonly auth: AuthService, private readonly operations: OperationsService) {}

  @Get('inbox')
  @Header('Cache-Control', 'no-store')
  async inbox(
    @Req() request: IncomingMessage, @Param('organizationId', ParseUUIDPipe) organizationId: string,
    @Query() query: Record<string, unknown>,
  ) {
    const { userId } = await this.auth.requireSession(request);
    return this.operations.inbox(userId, organizationId, query);
  }

  @Put('inbox/:eventId/read')
  @Header('Cache-Control', 'no-store')
  async markRead(
    @Req() request: IncomingMessage, @Param('organizationId', ParseUUIDPipe) organizationId: string,
    @Param('eventId', ParseUUIDPipe) eventId: string, @Body() body: unknown,
  ) {
    const { userId } = await this.auth.requireMutation(request);
    return this.operations.markRead(userId, organizationId, eventId, body);
  }

  @Get('metrics')
  @Header('Cache-Control', 'no-store')
  async metrics(
    @Req() request: IncomingMessage, @Param('organizationId', ParseUUIDPipe) organizationId: string,
    @Query() query: Record<string, unknown>,
  ) {
    const { userId } = await this.auth.requireSession(request);
    return this.operations.metrics(userId, organizationId, query);
  }
}
