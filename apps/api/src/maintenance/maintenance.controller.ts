import type { IncomingMessage } from 'node:http';
import { Body, Controller, Get, Header, Param, ParseUUIDPipe, Post, Put, Query, Req, UseFilters } from '@nestjs/common';
import { AuthService } from '../auth/auth.service.js';
import { BusinessErrors } from '../validation/business-errors.js';
import { MaintenanceService } from './maintenance.service.js';

@Controller('api/organizations/:organizationId/maintenance')
@UseFilters(BusinessErrors)
export class MaintenanceController {
  constructor(private readonly auth: AuthService, private readonly maintenance: MaintenanceService) {}

  @Get('assets')
  @Header('Cache-Control', 'no-store')
  async list(
    @Req() request: IncomingMessage, @Param('organizationId', ParseUUIDPipe) organizationId: string,
    @Query() query: Record<string, unknown>,
  ) {
    const { userId } = await this.auth.requireSession(request);
    return this.maintenance.list(userId, organizationId, query);
  }

  @Get('assets/:id')
  @Header('Cache-Control', 'no-store')
  async detail(
    @Req() request: IncomingMessage, @Param('organizationId', ParseUUIDPipe) organizationId: string,
    @Param('id', ParseUUIDPipe) id: string, @Query() query: Record<string, unknown>,
  ) {
    const { userId } = await this.auth.requireSession(request);
    return this.maintenance.detail(userId, organizationId, id, query);
  }

  @Post('assets')
  @Header('Cache-Control', 'no-store')
  async asset(
    @Req() request: IncomingMessage, @Param('organizationId', ParseUUIDPipe) organizationId: string, @Body() body: unknown,
  ) {
    const { userId } = await this.auth.requireMutation(request);
    return this.maintenance.createAsset(userId, organizationId, body);
  }

  @Post('assets/:id/plans')
  @Header('Cache-Control', 'no-store')
  async plan(
    @Req() request: IncomingMessage, @Param('organizationId', ParseUUIDPipe) organizationId: string,
    @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown,
  ) {
    const { userId } = await this.auth.requireMutation(request);
    return this.maintenance.createPlan(userId, organizationId, id, body);
  }

  @Put('plans/:id/status')
  @Header('Cache-Control', 'no-store')
  async setActive(
    @Req() request: IncomingMessage, @Param('organizationId', ParseUUIDPipe) organizationId: string,
    @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown,
  ) {
    const { userId } = await this.auth.requireMutation(request);
    return this.maintenance.setActive(userId, organizationId, id, body);
  }

  @Post('plans/:id/generate')
  @Header('Cache-Control', 'no-store')
  async generate(
    @Req() request: IncomingMessage, @Param('organizationId', ParseUUIDPipe) organizationId: string,
    @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown,
  ) {
    const { userId } = await this.auth.requireMutation(request);
    return this.maintenance.generate(userId, organizationId, id, body);
  }
}
