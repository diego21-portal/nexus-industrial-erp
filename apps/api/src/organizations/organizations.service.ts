import { ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { DatabaseService } from '../database/database.service.js';
import { Prisma, type MembershipRole } from '../generated/prisma/client.js';

const organizationFields = { id: true, name: true } as const;
const memberFields = { id: true, email: true, displayName: true } as const;

interface MemberAccount {
  id: string;
  email: string;
  displayName: string;
}

function memberResponse({ id, email, displayName }: MemberAccount, role: MembershipRole) {
  return { userId: id, email, displayName, role };
}

@Injectable()
export class OrganizationsService {
  constructor(private readonly database: DatabaseService) {}

  async list(userId: string) {
    const memberships = await this.database.getClient().membership.findMany({
      where: { userId, revokedAt: null },
      orderBy: [{ organization: { name: 'asc' } }, { organizationId: 'asc' }],
      select: { role: true, organization: { select: organizationFields } },
    });
    return memberships.map(({ organization, role }) => ({ ...organization, role }));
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
      return { ...organization, role: 'OWNER' as const };
    });
  }

  async detail(userId: string, organizationId: string) {
    const membership = await this.database.getClient().membership.findFirst({
      where: { userId, organizationId, revokedAt: null },
      select: { role: true, organization: { select: organizationFields } },
    });
    if (!membership) {
      throw new NotFoundException('Organización no encontrada.');
    }
    return { ...membership.organization, role: membership.role };
  }

  async listMembers(userId: string, organizationId: string) {
    const client = this.database.getClient();
    await this.requireOwner(client, userId, organizationId);
    const memberships = await client.membership.findMany({
      where: { organizationId, revokedAt: null },
      orderBy: [{ user: { displayName: 'asc' } }, { userId: 'asc' }],
      select: { role: true, user: { select: memberFields } },
    });
    return memberships.map(({ user, role }) => memberResponse(user, role));
  }

  async grantMember(userId: string, organizationId: string, email: string) {
    return this.serializable(async (transaction) => {
      await this.requireOwner(transaction, userId, organizationId);
      const account = await transaction.user.findUnique({ where: { email }, select: memberFields });
      if (!account) {
        throw new NotFoundException('Usuario no encontrado.');
      }

      const key = { userId: account.id, organizationId };
      const existing = await transaction.membership.findUnique({
        where: { userId_organizationId: key },
        select: { role: true, revokedAt: true },
      });
      if (existing?.revokedAt === null) {
        return memberResponse(account, existing.role);
      }

      const changed = existing
        ? await transaction.membership.updateMany({
          where: { ...key, role: 'MEMBER', revokedAt: { not: null } },
          data: { revokedAt: null },
        })
        : await transaction.membership.createMany({
          data: { ...key, role: 'MEMBER' },
          skipDuplicates: true,
        });
      if (changed.count === 1) {
        await transaction.auditEvent.createMany({
          data: { kind: 'MEMBERSHIP_GRANTED', userId, organizationId, subjectUserId: account.id },
        });
      }
      return memberResponse(account, 'MEMBER');
    });
  }

  async revokeMember(userId: string, organizationId: string, subjectUserId: string): Promise<void> {
    await this.serializable(async (transaction) => {
      await this.requireOwner(transaction, userId, organizationId);
      const key = { userId: subjectUserId, organizationId };
      const existing = await transaction.membership.findFirst({
        where: { ...key, revokedAt: null },
        select: { role: true },
      });
      if (!existing) {
        throw new NotFoundException('Membresía activa no encontrada.');
      }
      if (existing.role === 'OWNER') {
        throw new ForbiddenException('La membresía propietaria no se puede revocar.');
      }
      const changed = await transaction.membership.updateMany({
        where: { ...key, role: 'MEMBER', revokedAt: null },
        data: { revokedAt: new Date() },
      });
      if (changed.count !== 1) {
        throw new ConflictException('La membresía cambió. Volvé a intentar.');
      }
      await transaction.auditEvent.createMany({
        data: { kind: 'MEMBERSHIP_REVOKED', userId, organizationId, subjectUserId },
      });
    });
  }

  private async requireOwner(
    client: Prisma.TransactionClient,
    userId: string,
    organizationId: string,
  ): Promise<void> {
    const membership = await client.membership.findFirst({
      where: { userId, organizationId, revokedAt: null },
      select: { role: true },
    });
    if (!membership) {
      throw new NotFoundException('Organización no encontrada.');
    }
    if (membership.role !== 'OWNER') {
      throw new ForbiddenException('Solo el propietario administra las membresías.');
    }
  }

  private async serializable<T>(operation: (transaction: Prisma.TransactionClient) => Promise<T>) {
    const client = this.database.getClient();
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        return await client.$transaction(operation, { isolationLevel: 'Serializable' });
      } catch (error) {
        if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== 'P2034') {
          throw error;
        }
      }
    }
    throw new ConflictException('La membresía cambió. Volvé a intentar.');
  }
}
