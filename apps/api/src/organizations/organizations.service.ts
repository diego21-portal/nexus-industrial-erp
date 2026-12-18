import { ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { DatabaseService } from '../database/database.service.js';
import { Prisma, type MembershipRole, type OrganizationPermission } from '../generated/prisma/client.js';
import { effectiveOrganizationPermissions } from './organization-permissions.js';

const organizationFields = { id: true, name: true } as const;
const memberFields = { id: true, email: true, displayName: true } as const;
const roleFields = { id: true, name: true, permissions: true } as const;
const membershipAccess = { role: true, customRole: { select: roleFields } } as const;
const organizationMembership = { ...membershipAccess, organization: { select: organizationFields } } as const;
const memberMembership = { ...membershipAccess, user: { select: memberFields } } as const;

interface MemberAccount {
  id: string;
  email: string;
  displayName: string;
}

interface RoleDefinition {
  name: string;
  permissions: OrganizationPermission[];
}

interface MembershipAccess {
  role: MembershipRole;
  customRole: (RoleDefinition & { id: string }) | null;
}

function roleSummary(role: MembershipAccess['customRole']) {
  return role ? { id: role.id, name: role.name } : null;
}

function organizationResponse(organization: { id: string; name: string }, access: MembershipAccess) {
  return {
    ...organization,
    role: access.role,
    permissions: effectiveOrganizationPermissions(access),
    customRole: roleSummary(access.customRole),
  };
}

function memberResponse({ id, email, displayName }: MemberAccount, access: MembershipAccess) {
  return { userId: id, email, displayName, role: access.role, customRole: roleSummary(access.customRole) };
}

function isPrismaError(error: unknown, code: string): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === code;
}

@Injectable()
export class OrganizationsService {
  constructor(private readonly database: DatabaseService) {}

  async list(userId: string) {
    return this.readSnapshot(async (transaction) => {
      const memberships = await transaction.membership.findMany({
        where: { userId, revokedAt: null },
        orderBy: [{ organization: { name: 'asc' } }, { organizationId: 'asc' }],
        select: organizationMembership,
      });
      return memberships.map((membership) => organizationResponse(membership.organization, membership));
    });
  }

  async create(userId: string, name: string) {
    return this.database.getClient().$transaction(async (transaction) => {
      const organization = await transaction.organization.create({
        data: { name },
        select: organizationFields,
      });
      await transaction.membership.createMany({
        data: { userId, organizationId: organization.id, role: 'OWNER' },
      });
      await transaction.auditEvent.createMany({
        data: { kind: 'ORGANIZATION_CREATED', userId, organizationId: organization.id },
      });
      return organizationResponse(organization, { role: 'OWNER', customRole: null });
    });
  }

  async detail(userId: string, organizationId: string) {
    return this.readSnapshot(async (transaction) => {
      const membership = await transaction.membership.findFirst({
        where: { userId, organizationId, revokedAt: null },
        select: organizationMembership,
      });
      if (!membership) throw new NotFoundException('Organización no encontrada.');
      return organizationResponse(membership.organization, membership);
    });
  }

  async listMembers(userId: string, organizationId: string) {
    return this.readSnapshot(async (transaction) => {
      await this.requirePermission(transaction, userId, organizationId, 'MEMBERS_READ');
      const memberships = await transaction.membership.findMany({
        where: { organizationId, revokedAt: null },
        orderBy: [{ user: { displayName: 'asc' } }, { userId: 'asc' }],
        select: memberMembership,
      });
      return memberships.map((membership) => memberResponse(membership.user, membership));
    });
  }

  async grantMember(userId: string, organizationId: string, email: string) {
    return this.serializable(async (transaction) => {
      await this.requirePermission(transaction, userId, organizationId, 'MEMBERS_MANAGE');
      const account = await transaction.user.findUnique({ where: { email }, select: memberFields });
      if (!account) {
        throw new NotFoundException('Usuario no encontrado.');
      }

      const key = { userId: account.id, organizationId };
      const existing = await transaction.membership.findUnique({
        where: { userId_organizationId: key },
        select: { ...membershipAccess, revokedAt: true },
      });
      if (existing?.revokedAt === null) {
        return memberResponse(account, existing);
      }

      const changed = existing
        ? await transaction.membership.updateMany({
          where: { ...key, role: 'MEMBER', revokedAt: { not: null } },
          data: { revokedAt: null, customRoleId: null },
        })
        : await transaction.membership.createMany({
          data: { ...key, role: 'MEMBER' },
          skipDuplicates: true,
        });
      if (changed.count !== 1) throw new ConflictException('La membresía cambió. Volvé a intentar.');
      if (existing) await transaction.purchaseApprovalLimit.deleteMany({ where: key });
      await transaction.auditEvent.createMany({
        data: { kind: 'MEMBERSHIP_GRANTED', userId, organizationId, subjectUserId: account.id },
      });
      return memberResponse(account, { role: 'MEMBER', customRole: null });
    });
  }

  async revokeMember(userId: string, organizationId: string, subjectUserId: string): Promise<void> {
    await this.serializable(async (transaction) => {
      const actor = await this.requirePermission(transaction, userId, organizationId, 'MEMBERS_MANAGE');
      const key = { userId: subjectUserId, organizationId };
      const existing = await transaction.membership.findFirst({
        where: { ...key, revokedAt: null },
        select: { role: true, customRoleId: true },
      });
      if (!existing) {
        throw new NotFoundException('Membresía activa no encontrada.');
      }
      if (existing.role === 'OWNER') {
        throw new ForbiddenException('La membresía propietaria no se puede revocar.');
      }
      if (actor.role !== 'OWNER' && existing.customRoleId !== null) {
        throw new ForbiddenException('Solo el propietario puede revocar una membresía con rol personalizado.');
      }
      const changed = await transaction.membership.updateMany({
        where: { ...key, role: 'MEMBER', revokedAt: null, customRoleId: existing.customRoleId },
        data: { revokedAt: new Date(), customRoleId: null },
      });
      if (changed.count !== 1) {
        throw new ConflictException('La membresía cambió. Volvé a intentar.');
      }
      await transaction.purchaseApprovalLimit.deleteMany({ where: key });
      await transaction.auditEvent.createMany({
        data: { kind: 'MEMBERSHIP_REVOKED', userId, organizationId, subjectUserId, targetRoleId: existing.customRoleId },
      });
    });
  }

  async listRoles(userId: string, organizationId: string) {
    return this.readSnapshot(async (transaction) => {
      await this.requireOwner(transaction, userId, organizationId);
      return transaction.organizationRole.findMany({
        where: { organizationId },
        orderBy: [{ nameKey: 'asc' }, { id: 'asc' }],
        select: roleFields,
      });
    });
  }

  async createRole(userId: string, organizationId: string, input: RoleDefinition) {
    return this.writeRole(async (transaction) => {
      await this.requireOwner(transaction, userId, organizationId);
      const role = await transaction.organizationRole.create({
        data: { organizationId, name: input.name, nameKey: input.name.toLowerCase(), permissions: input.permissions },
        select: roleFields,
      });
      await transaction.auditEvent.createMany({
        data: { kind: 'ROLE_CREATED', userId, organizationId, targetRoleId: role.id },
      });
      return role;
    });
  }

  async editRole(userId: string, organizationId: string, roleId: string, input: RoleDefinition) {
    return this.writeRole(async (transaction) => {
      await this.requireOwner(transaction, userId, organizationId);
      const existing = await this.findRole(transaction, organizationId, roleId);
      if (existing.name === input.name && existing.permissions.length === input.permissions.length
        && existing.permissions.every((permission, index) => permission === input.permissions[index])) {
        return existing;
      }
      const role = await transaction.organizationRole.update({
        where: { id: existing.id, organizationId },
        data: { name: input.name, nameKey: input.name.toLowerCase(), permissions: input.permissions },
        select: roleFields,
      });
      await transaction.auditEvent.createMany({
        data: { kind: 'ROLE_UPDATED', userId, organizationId, targetRoleId: role.id },
      });
      return role;
    });
  }

  async deleteRole(userId: string, organizationId: string, roleId: string): Promise<void> {
    try {
      await this.serializable(async (transaction) => {
        await this.requireOwner(transaction, userId, organizationId);
        const role = await this.findRole(transaction, organizationId, roleId);
        const assigned = await transaction.membership.findFirst({
          where: { organizationId, customRoleId: role.id },
          select: { userId: true },
        });
        if (assigned) throw new ConflictException('Desasigná el rol antes de eliminarlo.');
        await transaction.organizationRole.delete({
          where: { id: role.id, organizationId },
          select: { id: true },
        });
        await transaction.auditEvent.createMany({
          data: { kind: 'ROLE_DELETED', userId, organizationId, targetRoleId: role.id },
        });
      });
    } catch (error) {
      if (isPrismaError(error, 'P2003')) throw new ConflictException('Desasigná el rol antes de eliminarlo.');
      throw error;
    }
  }

  async assignRole(userId: string, organizationId: string, subjectUserId: string, roleId: string | null) {
    return this.serializable(async (transaction) => {
      await this.requireOwner(transaction, userId, organizationId);
      const key = { userId: subjectUserId, organizationId };
      const existing = await transaction.membership.findFirst({
        where: { ...key, revokedAt: null },
        select: memberMembership,
      });
      if (!existing) throw new NotFoundException('Membresía activa no encontrada.');
      if (existing.role === 'OWNER') {
        throw new ForbiddenException('La membresía propietaria conserva su rol.');
      }
      const customRole = roleId === null ? null : await this.findRole(transaction, organizationId, roleId);
      if ((existing.customRole?.id ?? null) === roleId) return memberResponse(existing.user, existing);

      const changed = await transaction.membership.updateMany({
        where: { ...key, role: 'MEMBER', revokedAt: null },
        data: { customRoleId: roleId },
      });
      if (changed.count !== 1) throw new ConflictException('La membresía cambió. Volvé a intentar.');
      await transaction.auditEvent.createMany({
        data: { kind: 'MEMBERSHIP_ROLE_SET', userId, organizationId, subjectUserId, targetRoleId: roleId },
      });
      return memberResponse(existing.user, { role: 'MEMBER', customRole });
    });
  }

  private async findRole(client: Prisma.TransactionClient, organizationId: string, roleId: string) {
    const role = await client.organizationRole.findFirst({
      where: { id: roleId, organizationId },
      select: roleFields,
    });
    if (!role) throw new NotFoundException('Rol no encontrado.');
    return role;
  }

  private async requireMembership(
    client: Prisma.TransactionClient,
    userId: string,
    organizationId: string,
  ) {
    const membership = await client.membership.findFirst({
      where: { userId, organizationId, revokedAt: null },
      select: membershipAccess,
    });
    if (!membership) {
      throw new NotFoundException('Organización no encontrada.');
    }
    return membership;
  }

  private async requireOwner(client: Prisma.TransactionClient, userId: string, organizationId: string) {
    const membership = await this.requireMembership(client, userId, organizationId);
    if (membership.role !== 'OWNER') {
      throw new ForbiddenException('Solo el propietario administra los roles.');
    }
  }

  private async requirePermission(
    client: Prisma.TransactionClient,
    userId: string,
    organizationId: string,
    permission: OrganizationPermission,
  ) {
    const membership = await this.requireMembership(client, userId, organizationId);
    if (!effectiveOrganizationPermissions(membership).includes(permission)) {
      throw new ForbiddenException('Tu membresía no tiene permiso para esta operación.');
    }
    return membership;
  }

  private readSnapshot<T>(operation: (transaction: Prisma.TransactionClient) => Promise<T>) {
    return this.database.getClient().$transaction(operation, { isolationLevel: 'RepeatableRead' });
  }

  private async writeRole<T>(operation: (transaction: Prisma.TransactionClient) => Promise<T>) {
    try {
      return await this.serializable(operation);
    } catch (error) {
      if (isPrismaError(error, 'P2002')) throw new ConflictException('Ya existe un rol con ese nombre.');
      throw error;
    }
  }

  private async serializable<T>(operation: (transaction: Prisma.TransactionClient) => Promise<T>) {
    const client = this.database.getClient();
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        return await client.$transaction(operation, { isolationLevel: 'Serializable' });
      } catch (error) {
        if (!isPrismaError(error, 'P2034')) {
          throw error;
        }
      }
    }
    throw new ConflictException('Los permisos o las membresías cambiaron. Volvé a intentar.');
  }
}
