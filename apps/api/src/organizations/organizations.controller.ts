import type { IncomingMessage } from 'node:http';
import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Header,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Req,
} from '@nestjs/common';
import { AuthService } from '../auth/auth.service.js';
import { OrganizationsService } from './organizations.service.js';

function textField(body: unknown, key: 'name' | 'email'): string {
  if (body === null || typeof body !== 'object' || Array.isArray(body)) {
    throw new BadRequestException('Se esperaba un objeto JSON.');
  }
  if (!Object.hasOwn(body, key) || Object.keys(body).length !== 1) {
    throw new BadRequestException(`Enviá únicamente el campo ${key}.`);
  }
  const field = (body as Record<string, unknown>)[key];
  if (typeof field !== 'string') {
    throw new BadRequestException(`El campo ${key} debe ser texto.`);
  }
  return field.trim();
}

function organizationName(body: unknown): string {
  const name = textField(body, 'name');
  if (!name || name.length > 120 || /\p{Cc}/u.test(name)) {
    throw new BadRequestException('El nombre debe tener entre 1 y 120 caracteres, sin controles.');
  }
  return name;
}

function memberEmail(body: unknown): string {
  const email = textField(body, 'email').toLowerCase();
  if (email.length > 254 || !/^[^@\s\p{Cc}]+@[^@\s\p{Cc}]+\.[^@\s\p{Cc}]+$/u.test(email)) {
    throw new BadRequestException('Ingresá un correo electrónico válido.');
  }
  return email;
}

@Controller('api/organizations')
export class OrganizationsController {
  constructor(
    private readonly auth: AuthService,
    private readonly organizations: OrganizationsService,
  ) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  async list(@Req() request: IncomingMessage) {
    const { userId } = await this.auth.requireSession(request);
    return this.organizations.list(userId);
  }

  @Post()
  @Header('Cache-Control', 'no-store')
  async create(@Req() request: IncomingMessage, @Body() body: unknown) {
    const { userId } = await this.auth.requireMutation(request);
    return this.organizations.create(userId, organizationName(body));
  }

  @Get(':organizationId')
  @Header('Cache-Control', 'no-store')
  async detail(
    @Req() request: IncomingMessage,
    @Param('organizationId', ParseUUIDPipe) organizationId: string,
  ) {
    const { userId } = await this.auth.requireSession(request);
    return this.organizations.detail(userId, organizationId);
  }

  @Get(':organizationId/members')
  @Header('Cache-Control', 'no-store')
  async listMembers(
    @Req() request: IncomingMessage,
    @Param('organizationId', ParseUUIDPipe) organizationId: string,
  ) {
    const { userId } = await this.auth.requireSession(request);
    return this.organizations.listMembers(userId, organizationId);
  }

  @Post(':organizationId/members')
  @Header('Cache-Control', 'no-store')
  async grantMember(
    @Req() request: IncomingMessage,
    @Param('organizationId', ParseUUIDPipe) organizationId: string,
    @Body() body: unknown,
  ) {
    const { userId } = await this.auth.requireMutation(request);
    return this.organizations.grantMember(userId, organizationId, memberEmail(body));
  }

  @Delete(':organizationId/members/:userId')
  @HttpCode(204)
  @Header('Cache-Control', 'no-store')
  async revokeMember(
    @Req() request: IncomingMessage,
    @Param('organizationId', ParseUUIDPipe) organizationId: string,
    @Param('userId', ParseUUIDPipe) subjectUserId: string,
  ): Promise<void> {
    const { userId } = await this.auth.requireMutation(request);
    await this.organizations.revokeMember(userId, organizationId, subjectUserId);
  }
}
