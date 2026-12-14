import { hasStatus, IdentityRequestError } from './identity-api.ts';
import type { createIdentityApi, CustomRole, Member, Organization } from './identity-api.ts';

type ReadClient = Pick<ReturnType<typeof createIdentityApi>, 'getOrganization' | 'getMembers' | 'getRoles'>;

export type OrganizationAccess = {
  organization: Organization;
  members: Member[];
  roles: CustomRole[];
};

export function canReadMembers(organization: Organization): boolean {
  return organization.permissions.includes('MEMBERS_READ');
}

export function canManageMembers(organization: Organization): boolean {
  return organization.permissions.includes('MEMBERS_MANAGE');
}

export function canRevokeMember(organization: Organization, member: Member): boolean {
  return canManageMembers(organization) && member.role === 'MEMBER' &&
    (organization.role === 'OWNER' || member.customRole === null);
}

export function membershipLabel(membership: Pick<Organization, 'role' | 'customRole'>): string {
  return membership.role === 'OWNER' ? 'Propietario' : membership.customRole?.name ?? 'Miembro';
}

export async function loadOrganizationAccess(
  client: ReadClient,
  organizationId: string,
  signal: AbortSignal,
): Promise<OrganizationAccess> {
  for (const attempt of [0, 1]) {
    const organization = await client.getOrganization(organizationId, signal);
    if (organization.id !== organizationId) throw new IdentityRequestError('protocol');
    signal.throwIfAborted();

    try {
      const [members, roles] = await Promise.all([
        canReadMembers(organization) ? client.getMembers(organizationId, signal) : [],
        organization.role === 'OWNER' ? client.getRoles(organizationId, signal) : [],
      ]);
      signal.throwIfAborted();
      return { organization, members, roles };
    } catch (error) {
      if (attempt === 1 || signal.aborted || (!hasStatus(error, 403) && !hasStatus(error, 404))) throw error;
      // El permiso pudo cambiar entre la lectura de la empresa y sus recursos.
      // Volver al detalle evita reutilizar un permiso anterior.
    }
  }
  throw new IdentityRequestError('protocol');
}
