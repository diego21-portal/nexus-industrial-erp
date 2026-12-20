import type { IncomingMessage } from 'node:http';
import { Body, Controller, Get, Header, Param, ParseUUIDPipe, Post, Query, Req } from '@nestjs/common';
import { AuthService } from '../auth/auth.service.js';
import { InventoryService } from './inventory.service.js';

@Controller('api/organizations/:organizationId/inventory')
export class InventoryController {
  constructor(
    private readonly auth: AuthService,
    private readonly inventory: InventoryService,
  ) {}

  @Get('materials')
  @Header('Cache-Control', 'no-store')
  async listMaterials(
    @Req() request: IncomingMessage,
    @Param('organizationId', ParseUUIDPipe) organizationId: string,
  ) {
    const { userId } = await this.auth.requireSession(request);
    return this.inventory.listMaterials(userId, organizationId);
  }

  @Post('materials')
  @Header('Cache-Control', 'no-store')
  async createMaterial(
    @Req() request: IncomingMessage,
    @Param('organizationId', ParseUUIDPipe) organizationId: string,
    @Body() body: unknown,
  ) {
    const { userId } = await this.auth.requireMutation(request);
    return this.inventory.createMaterial(userId, organizationId, body);
  }

  @Get('warehouses')
  @Header('Cache-Control', 'no-store')
  async listWarehouses(
    @Req() request: IncomingMessage,
    @Param('organizationId', ParseUUIDPipe) organizationId: string,
  ) {
    const { userId } = await this.auth.requireSession(request);
    return this.inventory.listWarehouses(userId, organizationId);
  }

  @Post('warehouses')
  @Header('Cache-Control', 'no-store')
  async createWarehouse(
    @Req() request: IncomingMessage,
    @Param('organizationId', ParseUUIDPipe) organizationId: string,
    @Body() body: unknown,
  ) {
    const { userId } = await this.auth.requireMutation(request);
    return this.inventory.createWarehouse(userId, organizationId, body);
  }

  @Get('balances')
  @Header('Cache-Control', 'no-store')
  async listBalances(
    @Req() request: IncomingMessage,
    @Param('organizationId', ParseUUIDPipe) organizationId: string,
    @Query('page') page?: unknown,
  ) {
    const { userId } = await this.auth.requireSession(request);
    return this.inventory.listBalances(userId, organizationId, page);
  }

  @Get('movements')
  @Header('Cache-Control', 'no-store')
  async listMovements(
    @Req() request: IncomingMessage,
    @Param('organizationId', ParseUUIDPipe) organizationId: string,
  ) {
    const { userId } = await this.auth.requireSession(request);
    return this.inventory.listMovements(userId, organizationId);
  }

  @Post('movements')
  @Header('Cache-Control', 'no-store')
  async recordMovement(
    @Req() request: IncomingMessage,
    @Param('organizationId', ParseUUIDPipe) organizationId: string,
    @Body() body: unknown,
  ) {
    const { userId } = await this.auth.requireMutation(request);
    return this.inventory.recordMovement(userId, organizationId, body);
  }
}
