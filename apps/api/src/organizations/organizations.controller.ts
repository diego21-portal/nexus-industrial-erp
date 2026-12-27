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
  Put,
  Req,
} from '@nestjs/common';
import { AuthService } from '../auth/auth.service.js';
import { organizationPermissions } from './organization-permissions.js';
import { OrganizationsService } from './organizations.service.js';

function fields(body: unknown, ...keys: string[]): Record<string, unknown> {
  if (body === null || typeof body !== 'object' || Array.isArray(body)) {
    throw new BadRequestException('Se esperaba un objeto JSON.');
  }
  if (Object.keys(body).length !== keys.length || !keys.every((key) => Object.hasOwn(body, key))) {
    throw new BadRequestException(`Enviá únicamente los campos requeridos (${keys.join(', ')}).`);
  }
  return body as Record<string, unknown>;
}

function textField(field: unknown, key: 'name' | 'email'): string {
  if (typeof field !== 'string') {
    throw new BadRequestException(`El campo ${key} debe ser texto.`);
  }
  return field.trim();
}

function organizationName(body: unknown): string {
  const name = textField(fields(body, 'name').name, 'name');
  if (!name || name.length > 120 || /\p{Cc}/u.test(name)) {
    throw new BadRequestException('El nombre debe tener entre 1 y 120 caracteres, sin controles.');
  }
  return name;
}

function memberEmail(body: unknown): string {
  const email = textField(fields(body, 'email').email, 'email').toLowerCase();
  if (email.length > 254 || !/^[^@\s\p{Cc}]+@[^@\s\p{Cc}]+\.[^@\s\p{Cc}]+$/u.test(email)) {
    throw new BadRequestException('Ingresá un correo electrónico válido.');
  }
  return email;
}

function roleDefinition(body: unknown) {
  const input = fields(body, 'name', 'permissions');
  const name = textField(input.name, 'name');
  if (!name || name.length > 80 || /\p{Cc}/u.test(name)) {
    throw new BadRequestException('El nombre del rol debe tener entre 1 y 80 caracteres, sin controles.');
  }
  const requested = input.permissions;
  if (!Array.isArray(requested) || requested.length === 0 || requested.length > organizationPermissions.length
    || new Set(requested).size !== requested.length
    || !requested.every((value: unknown) => organizationPermissions.some((permission) => permission === value))) {
    throw new BadRequestException('Enviá al menos un permiso válido, sin repetirlo.');
  }
  const permissions = organizationPermissions.filter((permission) =>
    requested.includes(permission)
      || (permission === 'MEMBERS_READ' && requested.includes('MEMBERS_MANAGE'))
      || (permission === 'INVENTORY_READ' && requested.includes('INVENTORY_MANAGE'))
      || (permission === 'PURCHASES_READ'
        && ['PURCHASES_MANAGE', 'PURCHASES_APPROVE', 'PURCHASES_RECEIVE'].some((write) => requested.includes(write)))
      || (permission === 'WORK_ORDERS_READ'
        && (requested.includes('WORK_ORDERS_PLAN') || requested.includes('WORK_ORDERS_SUPERVISE')))
      || (permission === 'MAINTENANCE_READ' && requested.includes('MAINTENANCE_MANAGE'))
      || (permission === 'DOCUMENTS_READ'
        && (requested.includes('DOCUMENTS_MANAGE') || requested.includes('DOCUMENTS_APPROVE')))
      || (permission === 'PRODUCTION_READ' && requested.includes('PRODUCTION_MANAGE')),
  );
  return { name, permissions };
}

function assignedRoleId(body: unknown): string | null {
  const { roleId } = fields(body, 'roleId');
  if (roleId === null) return null;
  if (typeof roleId !== 'string' || roleId.length !== 36
    || !/^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i.test(roleId)) {
    throw new BadRequestException('El rol debe identificarse con un UUID o ser nulo.');
  }
  return roleId.toLowerCase();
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

  @Get(':organizationId/roles')
  @Header('Cache-Control', 'no-store')
  async listRoles(
    @Req() request: IncomingMessage,
    @Param('organizationId', ParseUUIDPipe) organizationId: string,
  ) {
    const { userId } = await this.auth.requireSession(request);
    return this.organizations.listRoles(userId, organizationId);
  }

  @Post(':organizationId/roles')
  @Header('Cache-Control', 'no-store')
  async createRole(
    @Req() request: IncomingMessage,
    @Param('organizationId', ParseUUIDPipe) organizationId: string,
    @Body() body: unknown,
  ) {
    const { userId } = await this.auth.requireMutation(request);
    return this.organizations.createRole(userId, organizationId, roleDefinition(body));
  }

  @Put(':organizationId/roles/:roleId')
  @Header('Cache-Control', 'no-store')
  async editRole(
    @Req() request: IncomingMessage,
    @Param('organizationId', ParseUUIDPipe) organizationId: string,
    @Param('roleId', ParseUUIDPipe) roleId: string,
    @Body() body: unknown,
  ) {
    const { userId } = await this.auth.requireMutation(request);
    return this.organizations.editRole(userId, organizationId, roleId, roleDefinition(body));
  }

  @Delete(':organizationId/roles/:roleId')
  @HttpCode(204)
  @Header('Cache-Control', 'no-store')
  async deleteRole(
    @Req() request: IncomingMessage,
    @Param('organizationId', ParseUUIDPipe) organizationId: string,
    @Param('roleId', ParseUUIDPipe) roleId: string,
  ): Promise<void> {
    const { userId } = await this.auth.requireMutation(request);
    await this.organizations.deleteRole(userId, organizationId, roleId);
  }

  @Put(':organizationId/members/:userId/role')
  @Header('Cache-Control', 'no-store')
  async assignRole(
    @Req() request: IncomingMessage,
    @Param('organizationId', ParseUUIDPipe) organizationId: string,
    @Param('userId', ParseUUIDPipe) subjectUserId: string,
    @Body() body: unknown,
  ) {
    const { userId } = await this.auth.requireMutation(request);
    return this.organizations.assignRole(userId, organizationId, subjectUserId, assignedRoleId(body));
  }
}
