import type { IncomingMessage } from 'node:http';
import { Body, Controller, Get, Header, Param, ParseUUIDPipe, Post, Put, Req } from '@nestjs/common';
import { AuthService } from '../auth/auth.service.js';
import { PurchasesService } from './purchases.service.js';

@Controller('api/organizations/:organizationId/purchases')
export class PurchasesController {
  constructor(
    private readonly auth: AuthService,
    private readonly purchases: PurchasesService,
  ) {}

  @Get('suppliers')
  @Header('Cache-Control', 'no-store')
  async listSuppliers(
    @Req() request: IncomingMessage,
    @Param('organizationId', ParseUUIDPipe) organizationId: string,
  ) {
    const { userId } = await this.auth.requireSession(request);
    return this.purchases.listSuppliers(userId, organizationId);
  }

  @Post('suppliers')
  @Header('Cache-Control', 'no-store')
  async createSupplier(
    @Req() request: IncomingMessage,
    @Param('organizationId', ParseUUIDPipe) organizationId: string,
    @Body() body: unknown,
  ) {
    const { userId } = await this.auth.requireMutation(request);
    return this.purchases.createSupplier(userId, organizationId, body);
  }

  @Get('catalog')
  @Header('Cache-Control', 'no-store')
  async catalog(
    @Req() request: IncomingMessage,
    @Param('organizationId', ParseUUIDPipe) organizationId: string,
  ) {
    const { userId } = await this.auth.requireSession(request);
    return this.purchases.catalog(userId, organizationId);
  }

  @Get('orders')
  @Header('Cache-Control', 'no-store')
  async listOrders(
    @Req() request: IncomingMessage,
    @Param('organizationId', ParseUUIDPipe) organizationId: string,
  ) {
    const { userId } = await this.auth.requireSession(request);
    return this.purchases.listOrders(userId, organizationId);
  }

  @Get('orders/:orderId')
  @Header('Cache-Control', 'no-store')
  async getOrder(
    @Req() request: IncomingMessage,
    @Param('organizationId', ParseUUIDPipe) organizationId: string,
    @Param('orderId', ParseUUIDPipe) orderId: string,
  ) {
    const { userId } = await this.auth.requireSession(request);
    return this.purchases.getOrder(userId, organizationId, orderId);
  }

  @Post('orders')
  @Header('Cache-Control', 'no-store')
  async createOrder(
    @Req() request: IncomingMessage,
    @Param('organizationId', ParseUUIDPipe) organizationId: string,
    @Body() body: unknown,
  ) {
    const { userId } = await this.auth.requireMutation(request);
    return this.purchases.createOrder(userId, organizationId, body);
  }

  @Put('orders/:orderId')
  @Header('Cache-Control', 'no-store')
  async updateOrder(
    @Req() request: IncomingMessage,
    @Param('organizationId', ParseUUIDPipe) organizationId: string,
    @Param('orderId', ParseUUIDPipe) orderId: string,
    @Body() body: unknown,
  ) {
    const { userId } = await this.auth.requireMutation(request);
    return this.purchases.updateOrder(userId, organizationId, orderId, body);
  }

  @Post('orders/:orderId/submit')
  @Header('Cache-Control', 'no-store')
  async submit(
    @Req() request: IncomingMessage,
    @Param('organizationId', ParseUUIDPipe) organizationId: string,
    @Param('orderId', ParseUUIDPipe) orderId: string,
    @Body() body: unknown,
  ) {
    const { userId } = await this.auth.requireMutation(request);
    return this.purchases.submit(userId, organizationId, orderId, body);
  }

  @Post('orders/:orderId/approve')
  @Header('Cache-Control', 'no-store')
  async approve(
    @Req() request: IncomingMessage,
    @Param('organizationId', ParseUUIDPipe) organizationId: string,
    @Param('orderId', ParseUUIDPipe) orderId: string,
    @Body() body: unknown,
  ) {
    const { userId } = await this.auth.requireMutation(request);
    return this.purchases.approve(userId, organizationId, orderId, body);
  }

  @Post('orders/:orderId/reject')
  @Header('Cache-Control', 'no-store')
  async reject(
    @Req() request: IncomingMessage,
    @Param('organizationId', ParseUUIDPipe) organizationId: string,
    @Param('orderId', ParseUUIDPipe) orderId: string,
    @Body() body: unknown,
  ) {
    const { userId } = await this.auth.requireMutation(request);
    return this.purchases.reject(userId, organizationId, orderId, body);
  }

  @Post('orders/:orderId/cancel')
  @Header('Cache-Control', 'no-store')
  async cancel(
    @Req() request: IncomingMessage,
    @Param('organizationId', ParseUUIDPipe) organizationId: string,
    @Param('orderId', ParseUUIDPipe) orderId: string,
    @Body() body: unknown,
  ) {
    const { userId } = await this.auth.requireMutation(request);
    return this.purchases.cancel(userId, organizationId, orderId, body);
  }

  @Post('orders/:orderId/receive')
  @Header('Cache-Control', 'no-store')
  async receive(
    @Req() request: IncomingMessage,
    @Param('organizationId', ParseUUIDPipe) organizationId: string,
    @Param('orderId', ParseUUIDPipe) orderId: string,
    @Body() body: unknown,
  ) {
    const { userId } = await this.auth.requireMutation(request);
    return this.purchases.receive(userId, organizationId, orderId, body);
  }

  @Get('approval-limits')
  @Header('Cache-Control', 'no-store')
  async listLimits(
    @Req() request: IncomingMessage,
    @Param('organizationId', ParseUUIDPipe) organizationId: string,
  ) {
    const { userId } = await this.auth.requireSession(request);
    return this.purchases.listLimits(userId, organizationId);
  }

  @Put('approval-limits/:subjectUserId')
  @Header('Cache-Control', 'no-store')
  async updateLimit(
    @Req() request: IncomingMessage,
    @Param('organizationId', ParseUUIDPipe) organizationId: string,
    @Param('subjectUserId', ParseUUIDPipe) subjectUserId: string,
    @Body() body: unknown,
  ) {
    const { userId } = await this.auth.requireMutation(request);
    return this.purchases.updateLimit(userId, organizationId, subjectUserId, body);
  }
}
